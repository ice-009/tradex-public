import { roundTripCosts, slipped, type CostModel } from "@/core/backtest/costs";
import { walkPlan } from "@/core/screener/backtest";
import { tradeQty } from "@/core/screener/liveRecord";
import type { DailyBar } from "@/core/types";
import { netRMultiple, type MarketState } from "./evidence";
import type { EntryKind } from "./instructions";
import type { LedgerRecord, SealKind, SealedIdea } from "./seal";

// Grading the sealed plan (issue #34): every idea in the ledger (#33) is
// settled on the stored daily bars with the rules its setup was tested on —
// the evidence's own walk (walkPlan / simulatePlan in
// src/core/screener/backtest.ts) — so a live result and the backtest's
// distribution measure the same thing. Pure.
//
//   close     bought at the signal day's close (the plan's 3:15–3:25 PM buy)
//   buy-stop  an order for the next session: filled at the level, or at the
//             open when it opens above it; not reached → "unfilled", no trade
//   btst      bought at the signal close, sold at the next session's open
//   exits     stop, target, else the close after the holding period (a session
//             touching both counts as the stop; a gap fills at the open). The
//             Turtle screen's trailing exit isn't in the 5-year test, so it
//             isn't graded either: its ideas settle like the test did.
//
// R is on the PLANNED risk (the sealed entry − stop, what a position is sized
// on), net of slippage and charges (src/core/backtest/costs.ts, one lot), as
// in the evidence. "Slippage vs plan" is the gap between the rule's fill and
// the price the seal recorded, in R: a close seal records the 3:15 PM price,
// so for a buy at the close it is how far the last 15 minutes moved; for a
// buy-stop, how far the next session opened above the level. It is already in
// the net R (the fill is what was paid); it is shown so it can be watched.
// Your own fills (the journal) are a separate record and aren't read here.
//
// No look-ahead: grading as of a day reads only the bars up to it (the rest
// are dropped first), and a trade counts as closed only once its exit is
// inside those bars. A stop or target hit is final the day it happens; a time
// exit or a BTST's next open needs its whole holding period.

export type GradeStatus = "pending" | "open" | "unfilled" | "closed" | "no-data";
/** How a closed trade ended: "time" = the close after the holding period, "next-open" = a BTST sold at the open, "same-day" = closed below its stop on the signal day. */
export type GradeExit = "target" | "stop" | "time" | "next-open" | "same-day";

export interface IdeaGrade {
  status: GradeStatus;
  /** Fill before slippage, and its session (null until filled). */
  entryPrice: number | null;
  entryDay: number | null;
  exitPrice: number | null;
  exitDay: number | null;
  exit: GradeExit | null;
  /** Sessions after the signal day, to the exit or to the day graded. */
  sessions: number;
  /** Price move ÷ planned risk (closed). */
  grossR: number | null;
  /** After slippage on both legs and the round trip's charges, one lot (closed). */
  netR: number | null;
  /** Slippage + charges, R (closed). */
  costR: number | null;
  /** (fill − the sealed price) ÷ planned risk: > 0 paid more than the plan said (filled trades). */
  slippageR: number | null;
  /** Open trades: the last close and its move in R (before costs). */
  mark: number | null;
  markR: number | null;
  /** What happened, in a line. */
  text: string;
}

const fmt = (value: number) => value.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const blank = (status: GradeStatus, text: string, sessions = 0): IdeaGrade => ({ status, entryPrice: null, entryDay: null, exitPrice: null, exitDay: null, exit: null, sessions, grossR: null, netR: null, costR: null, slippageR: null, mark: null, markR: null, text });

/** Bars up to and including `day`, oldest first: all that grading as of `day` may read. */
export function barsThrough(bars: readonly DailyBar[], day: number): DailyBar[] {
  return bars.filter((bar) => bar.t <= day).sort((a, b) => a.t - b.t);
}

/**
 * Grade one sealed idea as of `through` (a day key) from its stock's daily bars
 * in the seal day's price units (any span: bars after `through` are dropped
 * before anything is read). `signalDay` is the seal's trading day.
 */
export function gradeIdea(idea: Pick<SealedIdea, "symbol" | "entry" | "stop" | "target" | "exitRule" | "holdSessions" | "lot">, allBars: readonly DailyBar[], signalDay: number, through: number, costs: CostModel): IdeaGrade {
  if (through < signalDay) return blank("pending", "Sealed after the day graded");
  const bars = barsThrough(allBars, through);
  const sig = bars.findIndex((bar) => bar.t === signalDay);
  if (sig < 0) {
    return bars.length && bars.at(-1)!.t > signalDay ? blank("no-data", `No daily bar stored for ${idea.symbol} on the signal day`) : blank("pending", "Waiting for the signal day's final bar");
  }
  const planned = idea.entry.price;
  const risk = planned - idea.stop;
  if (!(risk > 0)) return blank("no-data", "The stop isn't below the entry");
  const last = bars.length - 1;
  const hold = Math.max(1, idea.holdSessions);
  const fullHold = sig + hold <= last;
  const btst = idea.exitRule === "next-open" || idea.entry.kind === "btst";
  const trailNote = idea.exitRule.startsWith("trail-") ? " (graded like its test: stop and time exit)" : "";

  const settle = (entry: number, entryDay: number, exit: number, exitIndex: number, how: GradeExit, text: string): IdeaGrade => {
    const grossR = (exit - entry) / risk;
    const netR = netRMultiple({ entry, exit, risk, qty: tradeQty(entry, idea.lot), costs });
    return { status: "closed", entryPrice: entry, entryDay, exitPrice: exit, exitDay: bars[exitIndex].t, exit: how, sessions: exitIndex - sig, grossR, netR, costR: grossR - netR, slippageR: (entry - planned) / risk, mark: null, markR: null, text };
  };

  if (idea.entry.kind === "buy-stop" && !btst) {
    if (sig + 1 > last) return blank("pending", `Buy-stop at ${fmt(planned)} for the next session`);
  } else if (bars[sig].c <= idea.stop) {
    // Bought at the plan's price in the buy window, and the stock closed below the stop that day.
    return settle(planned, signalDay, idea.stop, sig, "same-day", `Closed at ${fmt(bars[sig].c)}, below the stop, on the signal day: counted as stopped at ${fmt(idea.stop)}`);
  }

  const entryPlan = idea.entry.kind === "buy-stop" && !btst ? planned : bars[sig].c;
  const walk = walkPlan(bars, sig, { entry: entryPlan, stop: idea.stop, target: idea.target }, hold, btst ? "next-open" : undefined, { entry: idea.entry.kind === "buy-stop" && !btst ? "buy-stop" : "close" });
  if (!walk) return { ...blank("unfilled", `Not filled: the next session's high ${fmt(bars[sig + 1].h)} stayed below the buy-stop ${fmt(planned)}`, 1), exitDay: bars[sig + 1].t };
  // A BTST's last open, or a time exit, is final only once the whole holding period is in; a stop or target is final when hit.
  const settled = fullHold || (btst ? walk.exitIndex < last : walk.kind !== "open");
  if (!settled) {
    const mark = bars[last].c;
    const filled = bars[walk.entryIndex].t;
    return { ...blank("open", btst ? "Holding overnight: sold at the next open" : `Holding: session ${last - sig} of ${hold}${trailNote}`, last - sig), entryPrice: walk.entry, entryDay: filled, slippageR: (walk.entry - planned) / risk, mark, markR: (mark - walk.entry) / risk };
  }
  const entryDay = bars[walk.entryIndex].t;
  const gap = (level: number | null) => level !== null && walk.exitIndex !== walk.entryIndex && Math.abs(walk.exit - level) > 1e-9;
  if (walk.kind === "stop") return settle(walk.entry, entryDay, walk.exit, walk.exitIndex, "stop", gap(idea.stop) ? `Opened below the stop at ${fmt(walk.exit)}` : `Stopped at ${fmt(walk.exit)}`);
  if (walk.kind === "target") return settle(walk.entry, entryDay, walk.exit, walk.exitIndex, "target", gap(idea.target) ? `Opened above the target at ${fmt(walk.exit)}` : `Target ${fmt(walk.exit)} hit`);
  if (btst) return settle(walk.entry, entryDay, walk.exit, walk.exitIndex, "next-open", `Sold at the open, ${fmt(walk.exit)}`);
  return settle(walk.entry, entryDay, walk.exit, walk.exitIndex, "time", `Time exit at the close after ${hold} sessions, ${fmt(walk.exit)}${trailNote}`);
}

/** ₹ of a closed round trip with this quantity, after slippage and charges. */
export function roundTripPnl(entry: number, exit: number, qty: number, costs: CostModel): number {
  const entryFill = slipped("buy", entry, costs);
  const exitFill = slipped("sell", exit, costs);
  return (exitFill - entryFill) * qty - roundTripCosts(entryFill, exitFill, qty, costs).total;
}

// ------------------------------------------------------------------ the whole ledger

export interface GradedIdea {
  /** The seal it came from. */
  seq: number;
  day: number;
  kind: SealKind;
  /** In the plan, or held back because its setup was demoted (graded all the same: that's how a setup earns its way back). */
  role: "plan" | "held-back";
  /** Part of the live record: one seal per day (the close seal, else the final one), so a stock isn't counted twice. */
  counted: boolean;
  rank: number;
  symbol: string;
  screenId: string;
  state: MarketState | null;
  entryKind: EntryKind;
  plannedEntry: number;
  stop: number;
  target: number | null;
  exitRule: string;
  hold: number;
  /** What the evidence expected per trade when it was sealed. */
  expectedR: number;
  lot: number;
  /** In the sealed default book: its quantity, and its ₹ result once closed (after costs). */
  book: { qty: number; pnl: number | null } | null;
  grade: IdeaGrade;
}

export interface GradeOptions {
  /** Last session that may be read (day key): bars after it don't exist for this grading. */
  through: number;
  costs: CostModel;
  /** A stock's daily bars in the seal day's price units (adjusted only for splits and bonuses by then). */
  barsFor: (symbol: string, sealDay: number) => readonly DailyBar[];
}

/** The seal each day's live record comes from: the close seal (the plan when the entry could be taken), else the final one. */
export function countedSeals(records: readonly LedgerRecord[]): Set<number> {
  const byDay = new Map<number, LedgerRecord>();
  for (const record of records) {
    const current = byDay.get(record.day);
    if (!current || (current.kind === "final" && record.kind === "close")) byDay.set(record.day, record);
  }
  return new Set([...byDay.values()].map((record) => record.seq));
}

/** Every idea of every seal (and the ideas held back from it), graded as of `options.through`. */
export function gradeLedger(records: readonly LedgerRecord[], options: GradeOptions): GradedIdea[] {
  const counted = countedSeals(records);
  const out: GradedIdea[] = [];
  for (const record of records) {
    const plan = record.plan;
    if (!plan?.ideas) continue;
    const book = new Map(plan.reference?.take.map((take) => [take.symbol, take.qty]) ?? []);
    const add = (idea: SealedIdea, role: GradedIdea["role"]) => {
      const grade = gradeIdea(idea, options.barsFor(idea.symbol, record.day), record.day, options.through, options.costs);
      const qty = role === "plan" ? book.get(idea.symbol) : undefined;
      out.push({
        seq: record.seq,
        day: record.day,
        kind: record.kind,
        role,
        counted: counted.has(record.seq),
        rank: idea.rank,
        symbol: idea.symbol,
        screenId: idea.screenId,
        state: plan.state,
        entryKind: idea.entry.kind,
        plannedEntry: idea.entry.price,
        stop: idea.stop,
        target: idea.target,
        exitRule: idea.exitRule,
        hold: idea.holdSessions,
        expectedR: idea.expectedR,
        lot: idea.lot,
        book: qty ? { qty, pnl: grade.status === "closed" ? roundTripPnl(grade.entryPrice!, grade.exitPrice!, qty, options.costs) : null } : null,
        grade,
      });
    };
    for (const idea of plan.ideas) add(idea, "plan");
    for (const idea of plan.heldBack ?? []) add(idea, "held-back");
  }
  return out;
}

// ------------------------------------------------------------------ summaries

export interface GradeSummary {
  ideas: number;
  closed: number;
  open: number;
  pending: number;
  unfilled: number;
  noData: number;
  wins: number;
  /** Mean net R of closed trades, and of what the evidence expected of them. */
  meanNetR: number | null;
  meanExpectedR: number | null;
  sumNetR: number;
  /** Mean slippage vs the sealed price, R (filled trades: closed and open). */
  meanSlippageR: number | null;
  slippageN: number;
  meanCostR: number | null;
}

const avg = (values: number[]) => (values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null);

export function summarizeGrades(ideas: readonly GradedIdea[]): GradeSummary {
  const closed = ideas.filter((idea) => idea.grade.status === "closed");
  const slipped = ideas.filter((idea) => idea.grade.slippageR !== null && idea.grade.exit !== "same-day");
  const count = (status: GradeStatus) => ideas.filter((idea) => idea.grade.status === status).length;
  return {
    ideas: ideas.length,
    closed: closed.length,
    open: count("open"),
    pending: count("pending"),
    unfilled: count("unfilled"),
    noData: count("no-data"),
    wins: closed.filter((idea) => idea.grade.netR! > 0).length,
    meanNetR: avg(closed.map((idea) => idea.grade.netR!)),
    meanExpectedR: avg(closed.map((idea) => idea.expectedR)),
    sumNetR: closed.reduce((sum, idea) => sum + idea.grade.netR!, 0),
    meanSlippageR: avg(slipped.map((idea) => idea.grade.slippageR!)),
    slippageN: slipped.length,
    meanCostR: avg(closed.map((idea) => idea.grade.costR!)),
  };
}

export interface BookSummary {
  /** Book trades sealed, closed, still open (or waiting). */
  trades: number;
  closed: number;
  open: number;
  /** Net ₹ of the closed ones (after slippage and charges), and in units of the book's risk per trade. */
  pnl: number;
  pnlR: number | null;
  /** Largest fall of the cumulative closed ₹, in exit order. */
  maxDrawdown: number;
}

/** The sealed default book (₹5 lakh, 1% risk, 5 slots, no trades open), followed trade by trade on the counted seals. */
export function summarizeBook(ideas: readonly GradedIdea[], riskPerTrade: number): BookSummary {
  const book = ideas.filter((idea) => idea.counted && idea.book);
  const closed = book.filter((idea) => idea.book!.pnl !== null).sort((a, b) => a.grade.exitDay! - b.grade.exitDay! || a.day - b.day || a.symbol.localeCompare(b.symbol));
  let equity = 0;
  let peak = 0;
  let maxDrawdown = 0;
  for (const idea of closed) {
    equity += idea.book!.pnl!;
    peak = Math.max(peak, equity);
    maxDrawdown = Math.max(maxDrawdown, peak - equity);
  }
  return {
    trades: book.length,
    closed: closed.length,
    open: book.filter((idea) => idea.grade.status === "open" || idea.grade.status === "pending").length,
    pnl: equity,
    pnlR: riskPerTrade > 0 && closed.length ? equity / riskPerTrade : null,
    maxDrawdown,
  };
}
