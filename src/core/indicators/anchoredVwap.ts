import type { Bar } from "@/core/types";

// Anchored VWAP (Brian Shannon): the volume-weighted average price of every
// bar from a chosen anchor bar onward, Σ(hlc3·volume)/Σ(volume), never reset.
// The anchor is picked on the chart (a drawing tool, issue #164), so the line
// answers "where is the average buyer since that event (a gap, a low, results)?".
// Like the session VWAP, a symbol without volume (an NSE index) falls back to
// the equal-weighted average of hlc3 (a TWAP) instead of a jagged hlc3.
// Source: tradingview.com/support/solutions/43000652199-anchored-vwap/.

/** VWAP from bar `from` (inclusive) to the end; NaN before it. */
export function anchoredVwap(bars: readonly Bar[], from = 0): Float64Array {
  const out = new Float64Array(bars.length).fill(NaN);
  let pv = 0;
  let volume = 0;
  let typicalSum = 0;
  let count = 0;
  for (let i = Math.max(0, from); i < bars.length; i += 1) {
    const bar = bars[i];
    const typical = (bar.high + bar.low + bar.close) / 3;
    pv += typical * bar.volume;
    volume += bar.volume;
    typicalSum += typical;
    count += 1;
    out[i] = volume > 0 ? pv / volume : typicalSum / count;
  }
  return out;
}
