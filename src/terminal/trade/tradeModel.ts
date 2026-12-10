import { formatPrice } from "@/core/format";
import { trailSessions } from "@/core/plan/instructions";
import type { Tone } from "../kit";

// The TradeCard's pure helpers (#162): one vocabulary for a trade wherever it
// appears (a plan idea, an open position, a paper trade, a Flow setup, a
// journal entry): its status as a word and a tone, the side and instrument as
// one pill, the size, the R (planned, so far or final) and the sentence the
// price bar reads out. Tested in tradeModel.test.ts; TradeCard.tsx only draws.

export type TradeSide = "long" | "short";
export type TradeInstrument = "cash" | "futures";

/**
 * Where a trade is in its life: an idea not taken, an order working (a
 * buy-stop), open, or closed (at the target, at the stop, or otherwise).
 * A paper trade can also be "later" (taken after the day shown) or "unfilled".
 */
export type TradeStatus = "idea" | "working" | "open" | "target" | "stopped" | "closed" | "unfilled" | "later";

export const STATUS: Record<TradeStatus, { label: string; tone: Tone }> = {
  idea: { label: "Idea", tone: "neutral" },
  working: { label: "Working", tone: "info" },
  open: { label: "Open", tone: "accent" },
  target: { label: "Hit target", tone: "pos" },
  stopped: { label: "Stopped", tone: "neg" },
  closed: { label: "Closed", tone: "neutral" },
  unfilled: { label: "Not filled", tone: "neutral" },
  later: { label: "Later", tone: "neutral" },
};

/** A closed trade's status from why it closed: the target, the stop, or anything else (time, trail, by hand). */
export function closedStatus(reason: string | null | undefined): TradeStatus {
  if (reason === "target" || reason === "t1") return "target";
  if (reason === "stop") return "stopped";
  return "closed";
}

/** A paper trade's grade as a card status. */
export function paperStatus(grade: { status: "later" | "pending" | "unfilled" | "open" | "closed"; exitReason: string | null }): TradeStatus {
  switch (grade.status) {
    case "pending":
      return "working";
    case "closed":
      return closedStatus(grade.exitReason);
    default:
      return grade.status;
  }
}

/** A Flow pick's scored outcome as a card status: not scored yet is still an idea. */
export function flowOutcomeStatus(outcome: { result: string } | null): TradeStatus {
  if (!outcome) return "idea";
  if (outcome.result === "no_fill") return "unfilled";
  return closedStatus(outcome.result);
}

/** "Long · Futures", "Short · Cash". */
export const sideText = (side: TradeSide, instrument: TradeInstrument) => `${side === "long" ? "Long" : "Short"} · ${instrument === "cash" ? "Cash" : "Futures"}`;
export const sideTone = (side: TradeSide): Tone => (side === "long" ? "pos" : "neg");

/** "2 lots" for futures, "40 sh" for cash; the title spells it out. */
export function sizeText(trade: { instrument: TradeInstrument; lots: number; lotSize: number; quantity?: number }): { value: string; title: string } {
  const quantity = trade.quantity ?? trade.lots * trade.lotSize;
  if (trade.instrument === "cash") return { value: `${quantity} sh`, title: `${quantity} share${quantity === 1 ? "" : "s"}` };
  return { value: `${trade.lots} lot${trade.lots === 1 ? "" : "s"}`, title: `${trade.lots} × ${trade.lotSize} = ${quantity} shares` };
}

const MINUS = "−";
/** "+1.2R", "−0.4R", "—" for none. */
export function rText(value: number | null | undefined, digits = 1): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  const fixed = Math.abs(value).toFixed(digits);
  return `${value > 0 && Number(fixed) !== 0 ? "+" : value < 0 && Number(fixed) !== 0 ? MINUS : ""}${fixed}R`;
}

export type RKind = "planned" | "now" | "final";
const R_LABEL: Record<RKind, string> = { planned: "R:R", now: "R now", final: "Result" };

/** The card's R column: reward ÷ risk planned (no sign), R so far, or the final R, with a tone for the signed ones. */
export function rCell(kind: RKind, value: number | null | undefined, digits = 1): { label: string; value: string; tone: Tone } {
  if (kind === "planned") return { label: R_LABEL.planned, value: value === null || value === undefined || !Number.isFinite(value) ? "—" : value.toFixed(digits), tone: "neutral" };
  const tone: Tone = value === null || value === undefined || !Number.isFinite(value) || Math.abs(value) < 10 ** -digits / 2 ? "neutral" : value > 0 ? "pos" : "neg";
  return { label: R_LABEL[kind], value: rText(value, digits), tone };
}

/** Reward ÷ risk from the levels (either side); null without a target or a risk. */
export function plannedRR(entry: number, stop: number, target: number | null): number | null {
  const risk = Math.abs(entry - stop);
  if (target === null || !(risk > 0)) return null;
  return Math.abs(target - entry) / risk;
}

/** The exit in a word or two when there's no target price: "Next open", "3:15 PM", "Trail 10d", "25 sessions". */
export function exitLabel(rule: string, holdSessions: number): string {
  if (rule === "next-open") return "Next open";
  if (rule === "intraday") return "3:15 PM";
  const trail = trailSessions(rule);
  if (trail) return `Trail ${trail}d`;
  return `${holdSessions} sessions`;
}

/**
 * An open trade's urgent exit in two or three words for its line-1 pill
 * ("Exit at open", "Stop hit"); the tracker's full sentence goes in the pill's
 * title and the expand area. Keyed by the tracker's action (core/plan/tracker.ts).
 */
export function urgentLabel(action: string, exitRule: string): string {
  switch (action) {
    case "sell-open":
      return "Exit at open";
    case "stop":
      return "Stop hit";
    case "target":
      return "Target hit";
    case "trail":
      return "Trail exit";
    case "time":
      return exitRule === "intraday" ? "Exit intraday" : "Time exit";
    default:
      return "Act today";
  }
}

export interface LadderLevels {
  stop: number;
  entry: number;
  target: number | null;
  /** The price now (live or last close), or the exit of a closed trade. */
  last?: number | null;
  /** "Entry" by default; "Buy-stop", "Fill", "Z"… */
  entryName?: string;
  /** What "last" is: "now" by default, "exit" for a closed trade. */
  lastName?: string;
  /** The exit when there's no target price ("Trail 10d", "3:15 PM"). */
  exitText?: string;
}

/** What the price bar says: "Stop 923.30, entry 958.05, target 1,020.00, now 940.10". */
export function ladderLabel(levels: LadderLevels): string {
  const parts = [`Stop ${formatPrice(levels.stop)}`, `${(levels.entryName ?? "Entry").toLowerCase()} ${formatPrice(levels.entry)}`];
  if (levels.target !== null) parts.push(`target ${formatPrice(levels.target)}`);
  else if (levels.exitText) parts.push(`exit: ${levels.exitText}`);
  if (levels.last !== null && levels.last !== undefined && Number.isFinite(levels.last)) parts.push(`${levels.lastName ?? "now"} ${formatPrice(levels.last)}`);
  return parts.join(", ");
}
