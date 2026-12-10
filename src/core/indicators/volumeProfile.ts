import type { Bar } from "@/core/types";
import type { AnnBox, Annotations } from "@/core/indicators/smc";
import { formatCompact, formatPrice } from "@/core/format";

// Volume profile of the visible range (TradingView's "VPVR", issue #164): the
// volume traded at each price over the bars on screen, as horizontal rows on
// the right of the chart. The point of control (POC) is the row with the most
// volume; the value area is the band around it holding `valueAreaPct` of the
// volume, grown one row at a time towards the bigger neighbour (the classic
// CBOT market-profile rule).
//
// We have bars, not ticks: a bar's volume is spread evenly over the price rows
// its high–low range covers (TradingView does the same with lower-timeframe
// bars when it has them). Up bars (close ≥ open) count as buying volume.
// Source: tradingview.com/support/solutions/43000703076-visible-range-volume-profile/.

export interface ProfileRow {
  low: number;
  high: number;
  volume: number;
  /** Volume of bars that closed at or above their open. */
  up: number;
}

export interface VolumeProfile {
  rows: ProfileRow[];
  /** Index of the row with the most volume. */
  poc: number;
  /** Value area: rows vaLow..vaHigh (inclusive). */
  vaLow: number;
  vaHigh: number;
  total: number;
}

/** The profile of bars from..to (inclusive), or null when they carry no volume. */
export function volumeProfile(bars: readonly Bar[], from: number, to: number, rowCount: number, valueAreaPct = 70): VolumeProfile | null {
  const start = Math.max(0, Math.floor(from));
  const end = Math.min(bars.length - 1, Math.ceil(to));
  const count = Math.max(1, Math.round(rowCount));
  if (end < start) return null;
  let lo = Infinity;
  let hi = -Infinity;
  let total = 0;
  for (let i = start; i <= end; i += 1) {
    lo = Math.min(lo, bars[i].low);
    hi = Math.max(hi, bars[i].high);
    total += Math.max(0, bars[i].volume);
  }
  if (!(total > 0) || !Number.isFinite(lo) || !Number.isFinite(hi)) return null;
  if (hi - lo < 1e-9) {
    hi = lo + Math.abs(lo) * 1e-4 + 1e-6;
  }
  const step = (hi - lo) / count;
  const rows: ProfileRow[] = Array.from({ length: count }, (_, k) => ({ low: lo + k * step, high: lo + (k + 1) * step, volume: 0, up: 0 }));

  for (let i = start; i <= end; i += 1) {
    const bar = bars[i];
    const volume = Math.max(0, bar.volume);
    if (!volume) continue;
    const up = bar.close >= bar.open;
    const range = bar.high - bar.low;
    if (range <= 0) {
      const k = Math.min(count - 1, Math.max(0, Math.floor((bar.close - lo) / step)));
      rows[k].volume += volume;
      if (up) rows[k].up += volume;
      continue;
    }
    const first = Math.min(count - 1, Math.max(0, Math.floor((bar.low - lo) / step)));
    const last = Math.min(count - 1, Math.max(0, Math.floor((bar.high - lo) / step)));
    for (let k = first; k <= last; k += 1) {
      const overlap = Math.min(bar.high, rows[k].high) - Math.max(bar.low, rows[k].low);
      if (overlap <= 0) continue;
      const share = (volume * overlap) / range;
      rows[k].volume += share;
      if (up) rows[k].up += share;
    }
  }

  let poc = 0;
  for (let k = 1; k < count; k += 1) if (rows[k].volume > rows[poc].volume) poc = k;

  // Value area: from the POC, add the bigger neighbouring row until the share is reached.
  const target = (total * Math.min(100, Math.max(1, valueAreaPct))) / 100;
  let vaLow = poc;
  let vaHigh = poc;
  let inside = rows[poc].volume;
  while (inside < target - 1e-9 && (vaLow > 0 || vaHigh < count - 1)) {
    const below = vaLow > 0 ? rows[vaLow - 1].volume : -1;
    const above = vaHigh < count - 1 ? rows[vaHigh + 1].volume : -1;
    if (above >= below) {
      vaHigh += 1;
      inside += above;
    } else {
      vaLow -= 1;
      inside += below;
    }
  }
  return { rows, poc, vaLow, vaHigh, total };
}

const ROW_COLOR = "#2962ff";
const POC_COLOR = "#f5b544";

/**
 * The profile as annotation boxes against the plot's right edge: `left` and
 * `right` are the fractional bar indices at the plot's left and right edges,
 * and the longest row takes `widthPct` % of the plot's width.
 */
export function volumeProfileAnnotations(profile: VolumeProfile, left: number, right: number, widthPct: number): Annotations {
  const boxes: AnnBox[] = [];
  const max = Math.max(...profile.rows.map((row) => row.volume));
  const span = Math.max(0, right - left) * (Math.min(100, Math.max(1, widthPct)) / 100);
  profile.rows.forEach((row, k) => {
    if (!(row.volume > 0) || !(max > 0)) return;
    const poc = k === profile.poc;
    const inValue = k >= profile.vaLow && k <= profile.vaHigh;
    const share = (row.volume / profile.total) * 100;
    const range = `${formatPrice(row.low)} – ${formatPrice(row.high)}`;
    boxes.push({
      x1: right - (span * row.volume) / max,
      x2: null,
      // A hairline gap between rows keeps them readable as separate bars.
      top: row.high - (row.high - row.low) * 0.06,
      bottom: row.low + (row.high - row.low) * 0.06,
      color: poc ? POC_COLOR : ROW_COLOR,
      alpha: poc ? 0.45 : inValue ? 0.22 : 0.1,
      tooltip: `${poc ? "Point of control · " : inValue ? "Value area · " : ""}${range} · ${formatCompact(row.volume)} (${share.toFixed(1)}%)`,
    });
  });
  return { boxes, lines: [], segments: [], labels: [] };
}
