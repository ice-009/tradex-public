import "server-only";

import { composeBrief, type Brief, type BriefPlanInput, type BriefTradeInput } from "@/core/alerts/brief";
import { flowDaySummary } from "@/core/flow/evidence";
import { FLOW_GATE } from "@/core/flow/gate";
import type { WatchedIdea } from "@/core/alerts/evaluate";
import { DAY_MS, istDayKey, istParts } from "@/core/market/session";
import type { LedgerRecord } from "@/core/plan/seal";
import { isTradingDay } from "@/core/plan/sealSchedule";
import { trackTrade } from "@/core/plan/tracker";
import { SCREEN_MAP } from "@/core/screener/screens";
import { prisma } from "@/server/db/prisma";
import { tradingDays } from "@/server/providers/asOf";
import { screenerStore } from "@/server/providers/dailyStore";
import { readLedger } from "@/server/providers/planLedger";
import { getFnoBan, getResultsCalendar } from "@/server/providers/reference";
import { banHistory } from "@/server/providers/referenceHistory";
import { userIdFor } from "./alerts";
import { storedPicks } from "./flowRecord";
import { healthReport } from "./health";

// The pre-market brief (issue #35): gathers today's pieces for one user and
// hands them to composeBrief (src/core/alerts/brief.ts). Everything comes from
// what the server already has: the sealed plan (.cache/market.db), the trade
// journal (Prisma), the screener's stored daily bars, and the Market Data
// Hub's calendar, ban list, results calendar and status. Built on demand for
// the in-app page, and at 08:45 IST by the alerts job for Telegram and push.
//
// Today's reference data (ban list, results dates) is read as it is now, not
// through asOf: the brief is only ever about today, never a Time Machine day.

const MAX_GAP_DAYS = 15;
const screenName = (id: string) => SCREEN_MAP[id]?.name ?? id;

/** NSE's calendar as a set (null when the hub can't say). */
export async function calendarSet(): Promise<ReadonlySet<number> | null> {
  const list = await tradingDays().catch(() => null);
  return list?.length ? new Set(list) : null;
}

/** The trading day before `day`, or null when none is found. */
export function previousTradingDay(day: number, calendar: ReadonlySet<number> | null): number | null {
  for (let i = 1; i <= MAX_GAP_DAYS; i += 1) if (isTradingDay(day - i * DAY_MS, calendar)) return day - i * DAY_MS;
  return null;
}

/**
 * The plan for `today`: the newest seal of an earlier session (the evening's
 * final seal before its close seal), or null when the ledger has none.
 */
export function planForToday(today: number, records: readonly LedgerRecord[] = readLedger({ from: today - MAX_GAP_DAYS * DAY_MS, to: today - DAY_MS })): LedgerRecord | null {
  const earlier = records.filter((record) => record.day < today && record.plan);
  earlier.sort((a, b) => b.day - a.day || (a.kind === "final" ? -1 : 1) - (b.kind === "final" ? -1 : 1));
  return earlier[0] ?? null;
}

/** Today's buy-stop ideas from the sealed plan, for the entry alerts. */
export function watchedIdeas(today: number): WatchedIdea[] {
  const record = planForToday(today);
  if (!record) return [];
  return record.plan.ideas
    .filter((idea) => idea.entry.kind === "buy-stop")
    .map((idea) => ({ day: today, symbol: idea.symbol, screenId: idea.screenId, screenName: screenName(idea.screenId), entry: idea.entry.price, stop: idea.stop }));
}

const NO_PLAN = "No sealed plan yet: the server seals the plan at 3:15 PM and after the evening's NSE files (needs a Market Data Hub; PLAN_LEDGER not off).";

function planInput(record: LedgerRecord | null): BriefPlanInput | { missing: string } {
  if (!record) return { missing: NO_PLAN };
  return {
    day: record.day,
    kind: record.kind,
    sealedAt: record.sealedAt,
    hash: record.hash,
    state: record.plan.state,
    ideas: record.plan.ideas.map((idea) => ({
      rank: idea.rank,
      symbol: idea.symbol,
      screenName: screenName(idea.screenId),
      entryKind: idea.entry.kind,
      entry: idea.entry.price,
      stop: idea.stop,
      target: idea.target,
      expectedR: idea.expectedR,
    })),
  };
}

async function openTrades(userId: string, now: number): Promise<BriefTradeInput[]> {
  const rows = await prisma.trade.findMany({ where: { userId, status: "open" }, orderBy: { entryAt: "asc" } });
  if (!rows.length) return [];
  await screenerStore.hasData([...new Set(rows.map((row) => row.symbol))]).catch(() => false);
  return rows.map((row) => {
    const bars = screenerStore.getBars(row.symbol);
    const trade = { ...row, entryDay: istDayKey(row.entryAt.getTime()) };
    const track = trackTrade(trade, bars, now);
    return { symbol: row.symbol, entryPrice: row.entryPrice, stop: row.stop, target: row.target, lastClose: bars.at(-1)?.c ?? null, action: track.text, urgent: track.urgent, r: track.r };
  });
}

function watchlistOf(text: string | undefined): string[] {
  try {
    const list = JSON.parse(text ?? "[]") as unknown;
    return Array.isArray(list) ? list.filter((symbol): symbol is string => typeof symbol === "string") : [];
  } catch {
    return [];
  }
}

/** Today's brief for one user, built now. */
export async function buildBrief(userId: string, now = Date.now()): Promise<Brief> {
  const day = istParts(now).day;
  const calendar = await calendarSet();
  const previous = previousTradingDay(day, calendar);
  const [settings, trades, ban, results, health, flowPicks] = await Promise.all([
    prisma.alertSettings.findUnique({ where: { userId } }),
    openTrades(userId, now),
    getFnoBan().catch(() => null),
    getResultsCalendar().catch(() => null),
    healthReport(now).catch(() => null),
    previous === null ? null : storedPicks("cash", previous, previous).catch(() => null),
  ]);
  const banToday = ban?.available ? ban.symbols : null;
  // The previous session's list, from the hub's history (the one before today's list's trade date).
  const history = banToday ? await banHistory().catch(() => null) : null;
  const banDay = ban?.tradeDate ?? day;
  const before = history ? previousTradingDay(banDay, calendar) : null;
  const banPrevious = history && before !== null ? (history.byDay.get(before) ?? null) : null;
  return composeBrief({
    now,
    day,
    tradingDay: isTradingDay(day, calendar),
    calendarKnown: calendar !== null,
    previousTradingDay: previous,
    plan: planInput(planForToday(day)),
    trades,
    results: results?.available ? results.events : null,
    watchlist: watchlistOf(settings?.watchlist),
    ban: { today: banToday, previous: banPrevious },
    health: health ? { verdict: health.verdict, issues: health.issues } : null,
    flow: previous !== null && flowPicks ? flowDaySummary(previous, flowPicks, FLOW_GATE) : null,
  });
}

/** Today's brief for a signed-in user (the in-app page). */
export async function todaysBrief(email: string, now = Date.now()): Promise<Brief> {
  return buildBrief(await userIdFor(email), now);
}
