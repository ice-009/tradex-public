import "server-only";

import { briefPushBody, briefTelegramText, briefDate } from "@/core/alerts/brief";
import { evaluateAlerts, ideaKey, priceRuleKey, moveRuleKey, tradeStopKey, tradeTargetKey, watchedSymbols, type AlertQuote, type FiredAlert, type WatchedIdea, type WatchedTrade } from "@/core/alerts/evaluate";
import { alertPhase } from "@/core/alerts/schedule";
import { istParts } from "@/core/market/session";
import { prisma } from "@/server/db/prisma";
import { dataEngine } from "@/server/data";
import { log } from "@/server/log";
import { ruleFromRow } from "./alerts";
import { ALERTS_TICK_MS as TICK_MS, alertsJobState as job, alertsDisabledReason as disabledReason } from "./alertsStatus";
import { deliverAlerts, deliverBrief, hasChannel } from "./alertDelivery";
import { buildBrief, calendarSet, watchedIdeas } from "./brief";

// The server-side alerts job (issue #35), in the Next.js server process like
// the sealed plan's (started by src/instrumentationNode.ts), so alerts fire
// with every browser closed. Every ALERTS_TICK_MS (30 s):
//
//   1. When (src/core/alerts/schedule.ts): market hours on a trading day by the
//      hub's holiday calendar, and 08:45–09:15 IST for the brief.
//   2. Alerts: every user's rules, open trades (their stop and target) and
//      today's sealed buy-stop ideas → one quote request to the Market Data
//      Hub for the symbols they need (through the data engine, so the
//      watchlist's cached quotes are shared) → evaluateAlerts (pure) → each new
//      trigger stored once (AlertEvent is unique per user and key) → the
//      browser's toasts and history, the user's Telegram and web push.
//   3. Brief: once a trading day per user with a delivery channel on, built by
//      services/brief.ts and sent to Telegram and push; the in-app page builds
//      it on demand.
//
// ALERTS=off stops the job. ALERTS_ANY_TIME=1 (tests only) checks alerts
// outside market hours; the brief keeps its window.

/** Quotes older than this aren't used (the data engine re-asks the hub). */
const QUOTE_AGE_MS = Math.min(TICK_MS, 20_000);
const QUOTE_BATCH = 300;

const anyTime = () => process.env.ALERTS_ANY_TIME === "1";

/** Start the job (once per process). Called from instrumentation when the server starts. */
export function startAlertsJob() {
  if (job.timer) return;
  const reason = disabledReason();
  if (reason) {
    job.startReason = reason;
    log.info("Alerts: job not started", { reason });
    return;
  }
  job.timer = setInterval(() => void runAlertsTick().catch((error) => log.error("Alerts: tick failed", { error })), TICK_MS);
  job.timer.unref?.();
  log.info("Alerts: job started", { everyMs: TICK_MS, anyTime: anyTime() });
  void runAlertsTick().catch((error) => log.error("Alerts: tick failed", { error }));
}

/** Stop the job (tests). */
export function stopAlertsJob() {
  if (job.timer) clearInterval(job.timer);
  job.timer = null;
}

/** One tick (a tick that comes while one runs joins it). Returns the alerts that fired. */
export function runAlertsTick(now = Date.now()): Promise<FiredAlert[]> {
  job.running ??= tick(now).finally(() => {
    job.running = null;
  });
  return job.running;
}

async function tick(now: number): Promise<FiredAlert[]> {
  const calendar = await calendarSet();
  const phase = alertPhase(now, calendar, { anyTime: anyTime() });
  if (phase.reason !== job.reason) log.info("Alerts: " + (phase.alerts ? "checking" : "not checking"), { reason: phase.reason ?? "market hours" });
  job.reason = phase.reason;
  job.checking = phase.alerts;
  if (phase.brief) await sendBriefs(now, phase.day).catch((error) => log.error("Alerts: brief failed", { error }));
  if (!phase.alerts) return [];
  const fired = await checkAlerts(now);
  job.lastCheckAt = now;
  return fired;
}

// ------------------------------------------------------------------ alerts

/** Every key a user's inputs could fire, to look up which fired before. */
function candidateKeys(input: { rules: ReturnType<typeof ruleFromRow>[]; ideas: WatchedIdea[]; trades: WatchedTrade[]; day: number }): string[] {
  return [
    ...input.rules.map((rule) => (rule.kind === "price" ? priceRuleKey(rule) : moveRuleKey(rule, input.day))),
    ...input.ideas.map(ideaKey),
    ...input.trades.flatMap((trade) => [tradeStopKey(trade), ...(trade.target ? [tradeTargetKey(trade, trade.target)] : [])]),
  ];
}

async function quotesFor(symbols: string[]): Promise<AlertQuote[]> {
  const quotes: AlertQuote[] = [];
  for (let i = 0; i < symbols.length; i += QUOTE_BATCH) {
    const batch = await dataEngine().quotes(symbols.slice(i, i + QUOTE_BATCH), { maxAgeMs: QUOTE_AGE_MS, kinds: ["broker"] });
    for (const quote of batch) quotes.push({ symbol: quote.symbol, ltp: quote.ltp, prevClose: quote.prevClose, delayed: Boolean(quote.delayed) });
  }
  return quotes;
}

async function checkAlerts(now: number): Promise<FiredAlert[]> {
  const [rules, settings, trades] = await Promise.all([
    prisma.alertRule.findMany(),
    prisma.alertSettings.findMany({ select: { userId: true, planAlerts: true, tradeAlerts: true } }),
    prisma.trade.findMany({ where: { status: "open" }, select: { id: true, userId: true, symbol: true, entryPrice: true, stop: true, target: true, side: true } }),
  ]);
  const prefs = new Map(settings.map((row) => [row.userId, row]));
  // Users with no settings row get the defaults (plan and trade alerts on).
  const wantsPlan = (userId: string) => prefs.get(userId)?.planAlerts ?? true;
  const wantsTrades = (userId: string) => prefs.get(userId)?.tradeAlerts ?? true;
  const userIds = new Set([...rules.map((rule) => rule.userId), ...trades.filter((trade) => wantsTrades(trade.userId)).map((trade) => trade.userId), ...settings.filter((row) => row.planAlerts).map((row) => row.userId)]);
  if (!userIds.size) return [];

  const today = istParts(now).day;
  const ideas = [...userIds].some(wantsPlan) ? watchedIdeasSafe(today) : [];
  const perUser = [...userIds].map((userId) => ({
    userId,
    rules: rules.filter((rule) => rule.userId === userId).map(ruleFromRow),
    ideas: wantsPlan(userId) ? ideas : [],
    trades: wantsTrades(userId) ? trades.filter((trade) => trade.userId === userId) : [],
  }));
  const symbols = [...new Set(perUser.flatMap((user) => watchedSymbols({ ...user, now })))];
  if (!symbols.length) return [];
  const quotes = await quotesFor(symbols);

  const all: FiredAlert[] = [];
  for (const user of perUser) {
    const keys = candidateKeys({ ...user, day: today });
    const before = await prisma.alertEvent.findMany({ where: { userId: user.userId, key: { in: keys } }, select: { key: true } });
    const fired = evaluateAlerts({ ...user, quotes, now, fired: new Set(before.map((row) => row.key)) });
    const stored: FiredAlert[] = [];
    for (const alert of fired) {
      try {
        await prisma.alertEvent.create({ data: { userId: user.userId, key: alert.key, kind: alert.kind, ruleId: alert.ruleId, symbol: alert.symbol, price: alert.price, title: alert.title, detail: alert.detail, tone: alert.tone, firedAt: new Date(now) } });
      } catch (error) {
        // Unique (userId, key): another tick or server stored it first.
        if ((error as { code?: string }).code === "P2002") continue;
        throw error;
      }
      if (alert.ruleId) await prisma.alertRule.updateMany({ where: { id: alert.ruleId }, data: { triggeredAt: new Date(now) } });
      stored.push(alert);
    }
    if (!stored.length) continue;
    log.info("Alerts: fired", { userId: user.userId, count: stored.length, kinds: [...new Set(stored.map((alert) => alert.kind))].join(",") });
    const statuses = await deliverAlerts(user.userId, stored, now).catch((error) => {
      log.error("Alerts: delivery failed", { userId: user.userId, error });
      return new Map<string, Record<string, string>>();
    });
    for (const alert of stored) {
      const status = statuses.get(alert.key);
      if (status) await prisma.alertEvent.updateMany({ where: { userId: user.userId, key: alert.key }, data: { delivery: JSON.stringify(status) } });
    }
    all.push(...stored);
  }
  return all;
}

function watchedIdeasSafe(today: number): WatchedIdea[] {
  try {
    return watchedIdeas(today);
  } catch (error) {
    log.warn("Alerts: the sealed plan couldn't be read", { error });
    return [];
  }
}

// ------------------------------------------------------------------ the morning brief

const briefKey = (day: number) => `brief:${day}`;

async function sendBriefs(now: number, day: number) {
  const users = await prisma.alertSettings.findMany({ where: { brief: true, OR: [{ telegramEnabled: true }, { pushEnabled: true }] }, select: { userId: true } });
  for (const { userId } of users) {
    if (await prisma.alertEvent.findUnique({ where: { userId_key: { userId, key: briefKey(day) } } })) continue;
    if (!(await hasChannel(userId))) continue;
    const brief = await buildBrief(userId, now);
    const title = `Today's brief · ${briefDate(day)}`;
    const body = briefPushBody(brief);
    try {
      await prisma.alertEvent.create({ data: { userId, key: briefKey(day), kind: "brief", symbol: "", title, detail: body, tone: "setup", firedAt: new Date(now) } });
    } catch (error) {
      if ((error as { code?: string }).code === "P2002") continue;
      throw error;
    }
    const status = await deliverBrief(userId, briefTelegramText(brief), { title, body });
    await prisma.alertEvent.updateMany({ where: { userId, key: briefKey(day) }, data: { delivery: JSON.stringify(status) } });
    log.info("Alerts: brief sent", { userId, telegram: status.telegram, push: status.push });
  }
}
