import { formatPrice } from "@/core/format";
import { DAY_MS } from "@/core/market/session";
import type { ResultsEvent } from "@/core/market/results";
import type { EntryKind } from "@/core/plan/instructions";
import type { MarketState } from "@/core/plan/evidence";
import { flowDayLine, type FlowDaySummary } from "@/core/flow/evidence";
import { escapeMarkdownV2 } from "./delivery";

// The 08:45 IST pre-market brief (issue #35). Pure: the server gathers the
// pieces (services/brief.ts) and this puts them together, for the in-app
// "Today's brief" page and as one Telegram message.
//
//   Plan          the newest sealed plan (issue #33: the "final" seal made on
//                 the evening's final bars is the plan of record before the
//                 open), its top ideas with entry, stop and target.
//   Open trades   each open trade's action for today (src/core/plan/tracker.ts)
//                 and its stop and target against the last close.
//   Results       results dated today for stocks on your watchlist, in the plan
//                 or held.
//   Ban list      today's F&O ban list against the previous session's: who came
//                 in, who left, and whether any of your stocks are in it.
//   Flow          one line: the previous session's logged Flow setups and their
//                 scored result (only when there were any; "unproven" until the
//                 research gate passes).
//   Data health   the /health page's verdict and its worst issues.
//
// It never carries secrets: no keys, tokens, account ids or settings — only
// market data and your own plan and trades.

export interface BriefPlanIdea {
  rank: number;
  symbol: string;
  screenName: string;
  entryKind: EntryKind;
  entry: number;
  stop: number;
  target: number | null;
  expectedR: number;
}

export interface BriefPlanInput {
  /** The trading day the seal is for (its session; the plan trades the next one). */
  day: number;
  kind: "close" | "final";
  sealedAt: number;
  hash: string;
  state: MarketState | null;
  ideas: BriefPlanIdea[];
}

export interface BriefTradeInput {
  symbol: string;
  entryPrice: number;
  stop: number;
  target: number | null;
  /** Last stored close (null when the store has none). */
  lastClose: number | null;
  /** Today's instruction (tracker.ts) and whether it is something to do. */
  action: string;
  urgent: boolean;
  /** R at the last close. */
  r: number;
}

export interface BriefInput {
  now: number;
  /** Today (IST day key). */
  day: number;
  tradingDay: boolean;
  /** The hub's holiday calendar was available. */
  calendarKnown: boolean;
  /** The trading day before today (day key), to tell a current plan from an old one; null when unknown. */
  previousTradingDay: number | null;
  /** The newest sealed plan, or why there is none. */
  plan: BriefPlanInput | { missing: string };
  trades: BriefTradeInput[];
  /** Results events (any dates; today's are picked). Null when the hub's calendar isn't available. */
  results: readonly ResultsEvent[] | null;
  watchlist: readonly string[];
  /** Today's ban list and the previous session's (null when unknown). */
  ban: { today: readonly string[] | null; previous: readonly string[] | null };
  health: { verdict: "ok" | "degraded" | "down"; issues: ReadonlyArray<{ severity: "problem" | "warning" | "info"; text: string }> } | null;
  /** The previous session's Flow setups (cash), or null/omitted when none were logged. */
  flow?: FlowDaySummary | null;
  /** Ideas listed (the rest are counted). Default 5. */
  maxIdeas?: number;
}

export type BriefPlan =
  | { status: "ok"; day: number; kind: "close" | "final"; sealedAt: number; hash: string; state: MarketState | null; current: boolean; ideas: BriefPlanIdea[]; more: number }
  | { status: "missing"; reason: string };

export interface BriefTrade extends BriefTradeInput {
  /** % from the last close down to the stop (negative = below) and up to the target. */
  toStopPct: number | null;
  toTargetPct: number | null;
}

export type BriefReason = "watchlist" | "plan" | "trade";

export interface BriefResult {
  symbol: string;
  company: string;
  purpose: string;
  why: BriefReason[];
}

export interface Brief {
  day: number;
  generatedAt: number;
  tradingDay: boolean;
  calendarKnown: boolean;
  plan: BriefPlan;
  trades: BriefTrade[];
  /** Null when the results calendar isn't available. */
  results: BriefResult[] | null;
  ban: { known: boolean; current: string[]; added: string[]; removed: string[]; /** Your plan's and open trades' stocks in today's list. */ yours: string[] };
  health: { verdict: "ok" | "degraded" | "down"; issues: string[] } | null;
  /** The previous session's Flow setups and result as one line; null when none were logged. */
  flow: string | null;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
/** "Mon 7 Dec 2026" for a day key. */
export function briefDate(day: number): string {
  const date = new Date(day);
  return `${WEEKDAYS[date.getUTCDay()]} ${date.getUTCDate()} ${MONTHS[date.getUTCMonth()]} ${date.getUTCFullYear()}`;
}

const pctFrom = (from: number | null, to: number | null) => (from && to ? ((to - from) / from) * 100 : null);
const sorted = (list: Iterable<string>) => [...new Set(list)].sort();

/** Put the brief together. */
export function composeBrief(input: BriefInput): Brief {
  const maxIdeas = input.maxIdeas ?? 5;
  const plan: BriefPlan =
    "missing" in input.plan
      ? { status: "missing", reason: input.plan.missing }
      : {
          status: "ok",
          day: input.plan.day,
          kind: input.plan.kind,
          sealedAt: input.plan.sealedAt,
          hash: input.plan.hash,
          state: input.plan.state,
          // Current: sealed on the previous session (or today's own close seal).
          current: input.plan.day >= (input.previousTradingDay ?? input.day - 4 * DAY_MS),
          ideas: [...input.plan.ideas].sort((a, b) => a.rank - b.rank).slice(0, maxIdeas),
          more: Math.max(0, input.plan.ideas.length - maxIdeas),
        };

  const trades: BriefTrade[] = input.trades
    .map((trade) => ({ ...trade, toStopPct: pctFrom(trade.lastClose, trade.stop), toTargetPct: pctFrom(trade.lastClose, trade.target) }))
    .sort((a, b) => Number(b.urgent) - Number(a.urgent) || a.symbol.localeCompare(b.symbol));

  const planSymbols = new Set(plan.status === "ok" ? plan.ideas.map((idea) => idea.symbol) : []);
  const allPlanSymbols = new Set("missing" in input.plan ? [] : input.plan.ideas.map((idea) => idea.symbol));
  const tradeSymbols = new Set(input.trades.map((trade) => trade.symbol));
  const watch = new Set(input.watchlist.map((symbol) => symbol.toUpperCase()));

  const results =
    input.results === null
      ? null
      : input.results
          .filter((event) => event.date === input.day)
          .flatMap((event): BriefResult[] => {
            const why: BriefReason[] = [];
            if (watch.has(event.symbol)) why.push("watchlist");
            if (allPlanSymbols.has(event.symbol)) why.push("plan");
            if (tradeSymbols.has(event.symbol)) why.push("trade");
            return why.length ? [{ symbol: event.symbol, company: event.company, purpose: event.purpose, why }] : [];
          })
          .sort((a, b) => a.symbol.localeCompare(b.symbol));

  const today = input.ban.today;
  const previous = input.ban.previous;
  const ban = {
    known: today !== null,
    current: sorted(today ?? []),
    added: today && previous ? sorted(today.filter((symbol) => !previous.includes(symbol))) : [],
    removed: today && previous ? sorted(previous.filter((symbol) => !today.includes(symbol))) : [],
    yours: sorted((today ?? []).filter((symbol) => planSymbols.has(symbol) || allPlanSymbols.has(symbol) || tradeSymbols.has(symbol))),
  };

  const health = input.health
    ? { verdict: input.health.verdict, issues: input.health.issues.filter((issue) => issue.severity !== "info").slice(0, 3).map((issue) => issue.text) }
    : null;

  return { day: input.day, generatedAt: input.now, tradingDay: input.tradingDay, calendarKnown: input.calendarKnown, plan, trades, results, ban, health, flow: input.flow ? flowDayLine(input.flow) : null };
}

// ------------------------------------------------------------------ Telegram text

const ENTRY_WORDS: Record<EntryKind, string> = { close: "buy near the close", "buy-stop": "buy-stop", btst: "BTST at the close" };
const signed = (value: number, digits = 1) => `${value >= 0 ? "+" : ""}${value.toFixed(digits)}`;
const e = escapeMarkdownV2;
const REASON_WORDS: Record<BriefReason, string> = { watchlist: "watchlist", plan: "in the plan", trade: "held" };
const VERDICT_WORDS = { ok: "✅ Data is current", degraded: "⚠️ Something is stale or failing", down: "⛔ No market data" } as const;

/** The brief as one Telegram message (MarkdownV2, concise). */
export function briefTelegramText(brief: Brief): string {
  const lines: string[] = [`☀️ *${e(`Tradex brief · ${briefDate(brief.day)}`)}*`];
  if (!brief.tradingDay) lines.push(e("Not a trading day."));

  lines.push("", `*${e("Plan")}*`);
  if (brief.plan.status === "missing") lines.push(e(brief.plan.reason));
  else {
    const plan = brief.plan;
    const state = plan.state ? ` · NIFTY ${plan.state === "up" ? "above" : "below"} its 200-day` : "";
    lines.push(e(`Sealed ${plan.kind} plan of ${briefDate(plan.day)}${state}${plan.current ? "" : " (not the latest session: check the server)"}`));
    if (!plan.ideas.length) lines.push(e("No ideas today."));
    for (const idea of plan.ideas) {
      const target = idea.target === null ? "" : ` · T ${formatPrice(idea.target)}`;
      lines.push(`${e(`${idea.rank}.`)} *${e(idea.symbol)}* ${e(`${ENTRY_WORDS[idea.entryKind]} ${formatPrice(idea.entry)} · SL ${formatPrice(idea.stop)}${target} · ${signed(idea.expectedR, 2)}R · ${idea.screenName}`)}`);
    }
    if (plan.more) lines.push(e(`+${plan.more} more in Tradex.`));
  }

  lines.push("", `*${e("Open trades")}*`);
  if (!brief.trades.length) lines.push(e("None."));
  for (const trade of brief.trades) {
    const close = trade.lastClose === null ? "" : ` · last ${formatPrice(trade.lastClose)}`;
    const stop = trade.toStopPct === null ? "" : ` (${signed(trade.toStopPct)}%)`;
    const target = trade.target === null ? "" : ` · T ${formatPrice(trade.target)}${trade.toTargetPct === null ? "" : ` (${signed(trade.toTargetPct)}%)`}`;
    lines.push(`${trade.urgent ? "❗ " : "• "}*${e(trade.symbol)}* ${e(`${signed(trade.r, 2)}R${close} · SL ${formatPrice(trade.stop)}${stop}${target}`)}`, `  ${e(trade.action)}`);
  }

  lines.push("", `*${e("Results today")}*`);
  if (brief.results === null) lines.push(e("Results calendar unavailable."));
  else if (!brief.results.length) lines.push(e("None of your stocks."));
  else for (const result of brief.results) lines.push(`• *${e(result.symbol)}* ${e(`(${result.why.map((why) => REASON_WORDS[why]).join(", ")}) ${result.purpose}`)}`);

  lines.push("", `*${e("F&O ban")}*`);
  if (!brief.ban.known) lines.push(e("Ban list unavailable."));
  else {
    const changes = [brief.ban.added.length ? `in: ${brief.ban.added.join(", ")}` : "", brief.ban.removed.length ? `out: ${brief.ban.removed.join(", ")}` : ""].filter(Boolean).join(" · ");
    lines.push(e(`${brief.ban.current.length ? brief.ban.current.join(", ") : "Empty"}${changes ? ` (${changes})` : " (no change)"}`));
    if (brief.ban.yours.length) lines.push(`❗ ${e(`Yours in the ban: ${brief.ban.yours.join(", ")}`)}`);
  }

  if (brief.flow) lines.push("", e(brief.flow));

  lines.push("", `*${e("Data health")}*`);
  if (!brief.health) lines.push(e("Unknown."));
  else {
    lines.push(e(VERDICT_WORDS[brief.health.verdict]));
    for (const issue of brief.health.issues) lines.push(e(`• ${issue}`));
  }
  return lines.join("\n");
}

/** A one-line summary for a web push notification. */
export function briefPushBody(brief: Brief): string {
  const ideas = brief.plan.status === "ok" ? `${brief.plan.ideas.length + brief.plan.more} plan ideas` : "no sealed plan";
  const urgent = brief.trades.filter((trade) => trade.urgent).length;
  const trades = `${brief.trades.length} open trade${brief.trades.length === 1 ? "" : "s"}${urgent ? ` (${urgent} to act on)` : ""}`;
  const results = brief.results?.length ? ` · results: ${brief.results.map((result) => result.symbol).join(", ")}` : "";
  return `${ideas} · ${trades}${results}`;
}
