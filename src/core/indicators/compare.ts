import type { Bar } from "@/core/types";

// Compare overlay (issue #164): another symbol drawn over the chart as a %
// line. Its closes are lined up with the chart's bars by time, then rebased so
// both start at the same point on the first bar in view: from there the gap
// between the two lines is the difference in % return. The legend reads both
// returns since that bar.

/**
 * The other symbol's close at each of the chart's bars: the last other bar
 * opening at or before the chart bar, and no more than `maxGapMs` before it
 * (a missing session stays a gap, NaN, rather than a flat copy).
 */
export function alignCloses(main: readonly Bar[], other: readonly Bar[], maxGapMs: number): Float64Array {
  const out = new Float64Array(main.length).fill(NaN);
  let j = 0;
  for (let i = 0; i < main.length; i += 1) {
    const time = main[i].time;
    while (j + 1 < other.length && other[j + 1].time <= time) j += 1;
    const candidate = other[j];
    if (candidate && candidate.time <= time && time - candidate.time <= maxGapMs) out[i] = candidate.close;
  }
  return out;
}

/** The first bar in from..to where both closes exist (the rebase point), or -1. */
export function rebaseIndex(main: readonly Bar[], aligned: Float64Array, from: number, to: number): number {
  for (let i = Math.max(0, from); i <= Math.min(to, main.length - 1); i += 1) {
    if (Number.isFinite(aligned[i]) && aligned[i] > 0 && main[i].close > 0) return i;
  }
  return -1;
}

/** % change from bar `base` to bar `index` of a series (NaN when either is missing). */
export function pctChange(series: ArrayLike<number>, base: number, index: number): number {
  const a = series[base];
  const b = series[index];
  return Number.isFinite(a) && Number.isFinite(b) && a > 0 ? ((b - a) / a) * 100 : NaN;
}

/** The other symbol's line in the chart's price units: the chart's close at `base` × its own growth since. */
export function rebased(aligned: Float64Array, base: number, baseClose: number, index: number): number {
  const anchor = aligned[base];
  const value = aligned[index];
  return Number.isFinite(anchor) && Number.isFinite(value) && anchor > 0 ? (baseClose * value) / anchor : NaN;
}
