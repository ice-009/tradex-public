// Flow board strength (docs/flow-board.md, "Strength"). Pure.
//
// A stock is "strong" when it has moved a long way in ONE direction from the
// open, measured in its own average daily move:
//
//  - avgMove: mean of (high − low) ÷ previous close over the last 50 completed
//    sessions of adjusted daily bars. Dividing by it puts a 2% move in a sleepy
//    utility and a 2% move in a metals stock on their own scales.
//  - One-sided: the far side of the open (high for bulls, low for bears) is more
//    than `oneSidedRatio` × the near side AND the last price is on the far side.
//    A stock that spiked up and then fell back below the open is not "up".
//  - strength = |last − open| ÷ open ÷ avgMove, 0 when not one-sided.
//
// Percentile and rank are taken within each side among the non-zero stocks, so
// "top bull" and "top bear" are ranked independently.

import type { DailyBar } from "../types";
import type { FlowParams, FlowQuote, FlowSide, FlowStrength } from "./types";
import { FLOW_DEFAULTS } from "./types";

export interface AvgMove {
  /** Null when there is not a single usable session. */
  avgMove: number | null;
  /** Sessions actually averaged (fewer than `minSessions` = thin history). */
  sessions: number;
}

/**
 * avgMove from adjusted daily bars, oldest first, completed sessions only (the
 * caller leaves today out). Each session needs the one before it for its
 * previous close, so N sessions use N + 1 bars. Bars with a non-positive
 * previous close or an inverted range are skipped rather than averaged as 0.
 */
export function avgMoveFromDaily(bars: readonly DailyBar[], params: Pick<FlowParams, "avgMoveSessions"> = FLOW_DEFAULTS): AvgMove {
  let sum = 0;
  let sessions = 0;
  for (let i = bars.length - 1; i >= 1 && sessions < params.avgMoveSessions; i -= 1) {
    const prevClose = bars[i - 1].c;
    const range = bars[i].h - bars[i].l;
    if (!(prevClose > 0) || !(range >= 0)) continue;
    sum += range / prevClose;
    sessions += 1;
  }
  return { avgMove: sessions ? sum / sessions : null, sessions };
}

/** Too few sessions behind avgMove to trust it (the `thin_history` check). */
export function isThinHistory(sessions: number, params: Pick<FlowParams, "minSessions"> = FLOW_DEFAULTS): boolean {
  return sessions < params.minSessions;
}

/** Which way the day is one-sided, or null. Strict ">" so an exact 2:1 day is not one-sided. */
export function oneSidedSide(quote: Pick<FlowQuote, "open" | "high" | "low" | "last">, ratio: number): FlowSide | null {
  const { open, high, low, last } = quote;
  if (!(open > 0)) return null;
  const up = (high - open) / open;
  const down = (open - low) / open;
  if (up > ratio * down && last > open) return "bull";
  if (down > ratio * up && last < open) return "bear";
  return null;
}

/**
 * One stock's strength, without percentile/rank (see `rankStrengths`). A stock
 * with no usable avgMove gets side null and strength 0: it can't be put on the
 * common scale, so it can't be ranked against the others.
 */
export function flowStrength(quote: FlowQuote, avgMove: number | null, params: Pick<FlowParams, "oneSidedRatio"> = FLOW_DEFAULTS): FlowStrength {
  const { open, high, low, last } = quote;
  const valid = open > 0;
  const movePct = valid ? (last - open) / open : 0;
  const upPct = valid ? (high - open) / open : 0;
  const downPct = valid ? (open - low) / open : 0;
  const usable = avgMove !== null && avgMove > 0 && Number.isFinite(avgMove);
  const side = usable ? oneSidedSide(quote, params.oneSidedRatio) : null;
  const strength = side && usable ? Math.abs(movePct) / avgMove : 0;
  return { symbol: quote.symbol, side, strength, movePct, upPct, downPct, percentile: null, rank: null, of: null };
}

/** Bull +, bear −, 0 when not one-sided: the X-ray and sector views plot one axis. */
export function signedStrength(strength: Pick<FlowStrength, "side" | "strength">): number {
  if (strength.side === "bull") return strength.strength;
  if (strength.side === "bear") return -strength.strength;
  return 0;
}

/** Strongest first; equal strengths by symbol so the order never flickers between minutes. */
export function byStrength(a: Pick<FlowStrength, "strength" | "symbol">, b: Pick<FlowStrength, "strength" | "symbol">): number {
  return b.strength - a.strength || (a.symbol < b.symbol ? -1 : a.symbol > b.symbol ? 1 : 0);
}

/**
 * Fills percentile, rank and of within each side (returns new objects, same order).
 *
 *  - rank: 1 + the number strictly stronger on that side, so ties share a rank
 *    ("1, 2, 2, 4"). The board breaks ties by symbol only for display order.
 *  - percentile: 100 × (ties-averaged ascending rank) ÷ of, as pandas'
 *    rank(pct=True): the strongest is 100, a lone stock is 100, the weakest of
 *    four is 25.
 *  - Zero-strength stocks keep null for all three.
 */
export function rankStrengths(list: readonly FlowStrength[]): FlowStrength[] {
  const bySide: Record<FlowSide, number[]> = { bull: [], bear: [] };
  for (const item of list) if (item.side && item.strength > 0) bySide[item.side].push(item.strength);
  for (const side of ["bull", "bear"] as const) bySide[side].sort((a, b) => a - b);

  return list.map((item) => {
    if (!item.side || !(item.strength > 0)) return { ...item, percentile: null, rank: null, of: null };
    const sorted = bySide[item.side];
    const below = countWhere(sorted, (value) => value < item.strength);
    const atMost = countWhere(sorted, (value) => value <= item.strength);
    const of = sorted.length;
    return { ...item, percentile: (100 * (below + (atMost - below + 1) / 2)) / of, rank: of - atMost + 1, of };
  });
}

/** How many leading values of an ascending list pass `test` (binary search; `test` must be monotone). */
function countWhere(sorted: readonly number[], test: (value: number) => boolean): number {
  let lo = 0;
  let hi = sorted.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (test(sorted[mid])) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}
