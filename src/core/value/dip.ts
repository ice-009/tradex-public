import type { Close } from "./inputs";
import type { SupportLevel, ValueDip } from "./types";

// The Dip finder (issue #113): where a stock stands in a pullback, and the
// support levels under it. Pure: one stock's adjusted daily bars in, a
// ValueDip (or null) out. docs/value-screen.md "Dip finder" has the rules;
// docs/research/dips.md has the evidence (price-only dips don't beat random
// picks, which is why the dip *list* also asks for good fundamentals).
//
// Support levels, from the last ~3.3 years of bars (split-adjusted to today):
//  - ma200, ma50: the 200- and 50-session averages of the close, now.
//  - swing_low: pivot lows (a low that is the lowest within ±5 sessions) of
//    the last ~2 years, clustered when within 2% of each other (greedy from
//    the lowest); a cluster with ≥ 2 pivots is a level at their mean.
//  - breakout: the most recent close above the prior 52-week high in the
//    last year, where that high had stood for ≥ 20 sessions (a base, not a
//    run of new highs): the old high is the level. Its touches count the
//    pivot highs of the closes within 2% of it in the year before.
// Kept: the nearest 4 within −10% … +15% (distance = close ÷ level − 1),
// nearest first.
//
// State (first that holds):
//  - knife: ≥ 30% under the 52-week high with a falling 200-session average;
//  - broken: the nearest support is more than 3% above the price, and the
//    price closed at or above it within the last 10 sessions;
//  - turning: a support 0 … +5% under the price, and the last session rose
//    ≥ 2% on ≥ 1.5× the median volume of the 20 before, closing in the top
//    30% of its range;
//  - at_support: a support 0 … +3% under the price;
//  - pullback: anything else.
// No dip (null) within 10% of the high, or with under 260 bars (the 200-day
// average and its slope over 60 sessions).

export const DIP_MIN_BARS = 260;
const YEAR = 252;
const MA_LONG = 200;
const MA_SHORT = 50;
const SLOPE_SESSIONS = 60;
const PIVOT_SPAN = 5;
const SWING_LOOKBACK = 504;
const CLUSTER_WIDTH = 0.02;
const MIN_TOUCHES = 2;
const BREAKOUT_BASE = 20;
const MAX_SUPPORTS = 4;
/** Supports kept: distance (close ÷ level − 1) in this range. */
export const SUPPORT_RANGE = { below: -0.1, above: 0.15 } as const;
/** The state thresholds (see the file comment). */
export const DIP_RULES = {
  nearHigh: -0.1,
  dipStart: -0.05,
  atSupport: 0.03,
  turnNear: 0.05,
  turnUp: 0.02,
  turnVolume: 1.5,
  turnVolumeSessions: 20,
  turnClose: 0.7,
  broken: 0.03,
  brokenLookback: 10,
  knife: -0.3,
} as const;

const KIND_ORDER: Record<SupportLevel["kind"], number> = { ma200: 0, breakout: 1, swing_low: 2, ma50: 3 };

const meanOf = (values: readonly number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;
const lowOf = (bar: Close) => (typeof bar.l === "number" && bar.l > 0 ? bar.l : bar.c);
const highOf = (bar: Close) => (typeof bar.h === "number" && bar.h > 0 ? bar.h : bar.c);

/** Indices of pivot lows: the lowest of `values` within ±span (the first of equal lows), confirmed by span later values. */
export function pivotLows(values: readonly number[], span = PIVOT_SPAN): number[] {
  const out: number[] = [];
  for (let i = span; i + span < values.length; i += 1) {
    let pivot = true;
    for (let k = i - span; k <= i + span && pivot; k += 1) if (k !== i && (values[k] < values[i] || (k < i && values[k] === values[i]))) pivot = false;
    if (pivot) out.push(i);
  }
  return out;
}

/** Indices of pivot highs (the mirror of pivotLows). */
export function pivotHighs(values: readonly number[], span = PIVOT_SPAN): number[] {
  return pivotLows(
    values.map((value) => -value),
    span,
  );
}

/** Groups prices whose cluster spans ≤ width (max ÷ min − 1), greedily from the lowest; each cluster's mean and size. */
export function clusterLevels(prices: readonly number[], width = CLUSTER_WIDTH): Array<{ price: number; touches: number }> {
  const sorted = [...prices].filter((price) => price > 0).sort((a, b) => a - b);
  const out: Array<{ price: number; touches: number }> = [];
  let group: number[] = [];
  for (const price of sorted) {
    if (group.length && price > group[0] * (1 + width)) {
      out.push({ price: meanOf(group), touches: group.length });
      group = [];
    }
    group.push(price);
  }
  if (group.length) out.push({ price: meanOf(group), touches: group.length });
  return out;
}

/** Rolling maximum of the last `window` values at each index (including it). */
function rollingMax(values: readonly number[], window: number): number[] {
  const out: number[] = [];
  const deque: number[] = [];
  for (let i = 0; i < values.length; i += 1) {
    while (deque.length && values[deque.at(-1)!] <= values[i]) deque.pop();
    deque.push(i);
    if (deque[0] <= i - window) deque.shift();
    out.push(values[deque[0]]);
  }
  return out;
}

/** The latest breakout of the last year: the prior 52-week high (stood ≥ 20 sessions) that a close rose above. */
export function breakoutLevel(closes: readonly number[]): { price: number; touches: number; at: number } | null {
  const n = closes.length;
  for (let i = n - 1; i >= Math.max(YEAR, n - YEAR); i -= 1) {
    let high = -Infinity;
    let at = -1;
    for (let k = i - YEAR; k < i; k += 1)
      if (closes[k] >= high) {
        high = closes[k];
        at = k;
      }
    if (closes[i] > high && at <= i - BREAKOUT_BASE) {
      const before = closes.slice(i - YEAR, i);
      const touches = pivotHighs(before).filter((k) => Math.abs(before[k] / high - 1) <= CLUSTER_WIDTH).length;
      return { price: high, touches: Math.max(1, touches), at: i };
    }
  }
  return null;
}

/** Every support level near the price (see the file comment): the nearest 4 in range, nearest first. */
export function supportLevels(bars: readonly Close[]): SupportLevel[] {
  const n = bars.length;
  if (n < MA_SHORT) return [];
  const closes = bars.map((bar) => bar.c);
  const last = closes[n - 1];
  const levels: Array<Omit<SupportLevel, "distance">> = [];
  if (n >= MA_LONG) levels.push({ kind: "ma200", price: meanOf(closes.slice(n - MA_LONG)), touches: 1 });
  levels.push({ kind: "ma50", price: meanOf(closes.slice(n - MA_SHORT)), touches: 1 });

  const start = Math.max(0, n - SWING_LOOKBACK);
  const lows = bars.slice(start).map(lowOf);
  for (const cluster of clusterLevels(pivotLows(lows).map((i) => lows[i]))) if (cluster.touches >= MIN_TOUCHES) levels.push({ kind: "swing_low", ...cluster });

  const breakout = breakoutLevel(closes);
  if (breakout) levels.push({ kind: "breakout", price: breakout.price, touches: breakout.touches });

  return levels
    .map((level) => ({ ...level, distance: last / level.price - 1 }))
    .filter((level) => level.distance >= SUPPORT_RANGE.below && level.distance <= SUPPORT_RANGE.above)
    .sort((a, b) => Math.abs(a.distance) - Math.abs(b.distance) || KIND_ORDER[a.kind] - KIND_ORDER[b.kind])
    .slice(0, MAX_SUPPORTS);
}

/** The last session's turn: its rise, volume ÷ the median of the 20 before, and where it closed in its range (0 = low, 1 = high). */
export function lastSession(bars: readonly Close[]): { change: number; volumeRatio: number; closeInRange: number } | null {
  const n = bars.length;
  if (n < DIP_RULES.turnVolumeSessions + 2) return null;
  const bar = bars[n - 1];
  const before = bars.slice(n - 1 - DIP_RULES.turnVolumeSessions, n - 1).map((b) => b.v);
  if (typeof bar.v !== "number" || before.some((v) => typeof v !== "number")) return null;
  const sorted = (before as number[]).slice().sort((a, b) => a - b);
  const median = (sorted[(sorted.length - 1) >> 1] + sorted[sorted.length >> 1]) / 2;
  const range = highOf(bar) - lowOf(bar);
  return {
    change: bar.c / bars[n - 2].c - 1,
    volumeRatio: median > 0 ? bar.v / median : NaN,
    closeInRange: range > 0 ? (bar.c - lowOf(bar)) / range : 0.5,
  };
}

/** Mean volume of the last 10 sessions ÷ of the 50 before (null without volumes). */
export function volumeDryUp(bars: readonly Close[]): number | null {
  const n = bars.length;
  if (n < 60) return null;
  const volumes = bars.slice(n - 60).map((bar) => bar.v);
  if (volumes.some((v) => typeof v !== "number")) return null;
  const v = volumes as number[];
  const base = meanOf(v.slice(0, 50));
  return base > 0 ? meanOf(v.slice(50)) / base : null;
}

// ------------------------------------------------------------------ the note

/** ₹ with Indian digit grouping: whole rupees from ₹100, paise under it. */
export function rupees(value: number): string {
  if (value < 100) return `₹${value.toFixed(2)}`;
  const whole = String(Math.round(value));
  const head = whole.slice(0, -3);
  const grouped = head ? `${head.replace(/\B(?=(\d{2})+(?!\d))/g, ",")},${whole.slice(-3)}` : whole;
  return `₹${grouped}`;
}

const pct = (x: number, digits = 1) => `${(Math.abs(x) * 100).toFixed(digits)}%`;

function supportName(level: SupportLevel, trendUp: boolean): string {
  switch (level.kind) {
    case "ma200":
      return `its ${trendUp ? "rising" : "falling"} 200-day average`;
    case "ma50":
      return "its 50-day average";
    case "swing_low":
      return `a support it bounced off ${level.touches} times before`;
    case "breakout":
      return "the old high it broke out of";
  }
}

// ------------------------------------------------------------------ the state

/** One stock's dip (see the file comment), or null near its high or with too little history. Bars ascending, through the screen's day. */
export function buildDip(bars: readonly Close[]): ValueDip | null {
  const n = bars.length;
  if (n < DIP_MIN_BARS) return null;
  const closes = bars.map((bar) => bar.c);
  const last = closes[n - 1];
  const highs = rollingMax(closes, YEAR);
  const offHigh = last / highs[n - 1] - 1;
  if (!(offHigh <= DIP_RULES.nearHigh)) return null;

  const ma200 = meanOf(closes.slice(n - MA_LONG));
  const ma200Before = meanOf(closes.slice(n - MA_LONG - SLOPE_SESSIONS, n - SLOPE_SESSIONS));
  const trendUp = ma200 > ma200Before;
  let lastNearHigh = -1;
  for (let i = n - 1; i >= 0 && lastNearHigh < 0; i -= 1) if (closes[i] >= highs[i] * (1 + DIP_RULES.dipStart)) lastNearHigh = i;
  const daysInDip = lastNearHigh < 0 ? n : n - 1 - lastNearHigh;
  const supports = supportLevels(bars);
  const turn = lastSession(bars);
  const dryUp = volumeDryUp(bars);
  const pullback = pct(offHigh, 0);

  let state: ValueDip["state"] = "pullback";
  let note = "";
  const nearest = supports[0];
  const heldSince = (level: SupportLevel) => {
    for (let k = 1; k <= DIP_RULES.brokenLookback && n - 1 - k >= 0; k += 1) if (closes[n - 1 - k] >= level.price) return k;
    return -1;
  };
  const under = (low: number, high: number) => supports.filter((level) => level.distance >= low && level.distance <= high).sort((a, b) => a.distance - b.distance)[0];
  const turnSupport = under(0, DIP_RULES.turnNear);
  const atSupport = under(0, DIP_RULES.atSupport);
  const turned = turn !== null && turn.change >= DIP_RULES.turnUp && turn.volumeRatio >= DIP_RULES.turnVolume && turn.closeInRange >= DIP_RULES.turnClose;

  if (offHigh <= DIP_RULES.knife && !trendUp) {
    state = "knife";
    note = `${pullback} under its high with a falling 200-day average: no support has held. Avoid until the trend turns up.`;
  } else if (nearest && nearest.distance < -DIP_RULES.broken && heldSince(nearest) > 0) {
    state = "broken";
    const k = heldSince(nearest);
    note = `Closed ${pct(nearest.distance)} under ${supportName(nearest, trendUp)} (${rupees(nearest.price)}), which it held ${k} session${k === 1 ? "" : "s"} ago; wait for a close back above ${rupees(nearest.price)}.`;
  } else if (turnSupport && turned) {
    state = "turning";
    note = `Turned up ${pct(turn!.change)} on ${turn!.volumeRatio.toFixed(1)}× volume, ${pct(turnSupport.distance)} above ${supportName(turnSupport, trendUp)} (${rupees(turnSupport.price)}), after a ${pullback} pullback; a close under ${rupees(turnSupport.price * (1 - DIP_RULES.broken))} undoes it.`;
  } else if (atSupport) {
    state = "at_support";
    note = `At ${supportName(atSupport, trendUp)} (${rupees(atSupport.price)}, ${pct(atSupport.distance)} below the price) after a ${pullback} pullback; a close under ${rupees(atSupport.price * (1 - DIP_RULES.broken))} breaks it.`;
  } else {
    const below = supports.filter((level) => level.distance > 0).sort((a, b) => a.distance - b.distance)[0];
    note = below
      ? `${pullback} under its high and not at support yet: ${supportName(below, trendUp)} is at ${rupees(below.price)}, ${pct(below.distance)} below the price.`
      : `${pullback} under its high with no support level close below the price.`;
    if (!trendUp) note += " Its 200-day average is falling.";
  }

  const r = (value: number, digits: number) => Math.round(value * 10 ** digits) / 10 ** digits;
  return {
    state,
    offHigh: r(offHigh, 4),
    trendUp,
    daysInDip,
    supports: supports.map((level) => ({ kind: level.kind, price: r(level.price, 2), distance: r(level.distance, 4), touches: level.touches })),
    turnedOn: state === "turning" ? bars[n - 1].t : null,
    volumeDryUp: dryUp === null ? null : r(dryUp, 3),
    note,
  };
}
