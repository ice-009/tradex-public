// Flow board context tags (docs/flow-board.md, "Tags"). Pure.
//
// Facts shown next to a row, none of which feed the pick checks: daily trend,
// whether NIFTY and the stock's sector point the same way, relative volume,
// futures OI build-up, and where the price sits against session VWAP. They are
// recorded with every pick so the research can later ask whether any of them
// mattered, without the board having assumed so up front.

import { type OiBuildup as MarketOiBuildup, oiBuildup } from "../market/openInterest";
import { istParts } from "../market/session";
import type { Bar } from "../types";
import type { FlowParams, FlowQuote, FlowReference, FlowSide, FlowStrength, FlowTags, IntradaySetup, OiBuildup, SectorFlow } from "./types";
import { FLOW_DEFAULTS } from "./types";

/** Sessions behind the same-time volume baseline (the spec's "over 20 sessions"). */
export const VOLUME_BASELINE_SESSIONS = 20;

/** The near-month future's change today: price and open interest (previous day's when live OI is unavailable). */
export interface FlowOiChange {
  priceChange: number;
  oiChange: number;
}

export interface FlowTagInputs {
  quote: FlowQuote;
  reference: FlowReference;
  side: FlowSide;
  /** NIFTY's own strength (null when unknown). */
  nifty: FlowStrength | null;
  /** Every sector's flow (any order). */
  sectors: readonly SectorFlow[];
  setup: IntradaySetup | null;
  /** Usual cumulative volume by this time of day (see `sameTimeVolume`); null without history. */
  sameTimeVolume: number | null;
  oi: FlowOiChange | null;
}

export function flowTags(input: FlowTagInputs, params: Pick<FlowParams, "sectorTopN"> = FLOW_DEFAULTS): FlowTags {
  const { quote, reference, side, setup } = input;
  return {
    dailyTrend: dailyTrend(quote.last, reference),
    niftyAgrees: input.nifty ? input.nifty.side === side : null,
    sectorAgrees: sectorAgrees(reference.sector, side, input.sectors, params.sectorTopN),
    relVolume: relVolume(quote.volume, input.sameTimeVolume),
    oi: input.oi ? flowOiBuildup(input.oi.priceChange, input.oi.oiChange) : null,
    ...vwapTags(quote.last, setup),
  };
}

/** Last price above each daily average; null when that average is unknown. */
export function dailyTrend(last: number, reference: Pick<FlowReference, "ma20" | "ma50" | "ma200">): FlowTags["dailyTrend"] {
  const above = (ma: number | null) => (ma === null ? null : last > ma);
  return { above20: above(reference.ma20), above50: above(reference.ma50), above200: above(reference.ma200) };
}

/**
 * Sectors ordered for the bull side: strongest mean signed strength first,
 * ties by name so the order is stable. The bear side reads it from the end.
 */
export function rankSectors(sectors: readonly SectorFlow[]): SectorFlow[] {
  return [...sectors].sort((a, b) => b.strength - a.strength || a.sector.localeCompare(b.sector));
}

/**
 * The sector leans the row's way: its mean strength has the right sign AND it
 * is among the `topN` strongest (bull) or weakest (bear) sectors. Null when the
 * sector isn't in the list (no peers quoted).
 */
export function sectorAgrees(sector: string, side: FlowSide, sectors: readonly SectorFlow[], topN: number): boolean | null {
  const ordered = rankSectors(sectors);
  if (side === "bear") ordered.reverse();
  const index = ordered.findIndex((item) => item.sector === sector);
  if (index < 0) return null;
  const strength = ordered[index].strength;
  const rightSign = side === "bull" ? strength > 0 : strength < 0;
  return rightSign && index < topN;
}

/** Volume so far ÷ the usual volume by this time; null when there is no usable baseline. */
export function relVolume(volume: number, baseline: number | null): number | null {
  if (baseline === null || !(baseline > 0) || !Number.isFinite(volume)) return null;
  return volume / baseline;
}

const FLOW_OI: Record<MarketOiBuildup, OiBuildup> = {
  "long-buildup": "long_buildup",
  "short-buildup": "short_buildup",
  "short-covering": "short_covering",
  "long-unwinding": "long_unwinding",
};

/** The screener's OI classes (src/core/market/openInterest) in the Flow contract's spelling. */
export function flowOiBuildup(priceChange: number, oiChange: number): OiBuildup | null {
  const buildup = oiBuildup(priceChange, oiChange);
  return buildup ? FLOW_OI[buildup] : null;
}

/** Side of session VWAP (a price exactly on it counts as above) and the distance in 5-minute ATRs. */
export function vwapTags(last: number, setup: Pick<IntradaySetup, "vwap" | "atr"> | null): Pick<FlowTags, "vwapSide" | "vwapDistAtr"> {
  const vwap = setup?.vwap?.value;
  if (vwap === undefined || !Number.isFinite(vwap)) return { vwapSide: null, vwapDistAtr: null };
  const atr = setup?.atr ?? 0;
  return { vwapSide: last >= vwap ? "above" : "below", vwapDistAtr: atr > 0 ? Math.abs(last - vwap) / atr : null };
}

/**
 * The usual cumulative volume by IST minute `minute` (minutes after midnight):
 * the median, over the last `sessions` sessions before `sessionStart`, of each
 * session's volume in bars that started before that minute. The bar in progress
 * at `minute` counts pro rata, because today's quote volume includes the part of
 * the current bar traded so far. Null when there is no earlier session.
 */
export function sameTimeVolume(bars: readonly Bar[], sessionStart: number, minute: number, barMinutes = 5, sessions = VOLUME_BASELINE_SESSIONS): number | null {
  const byDay = new Map<number, number>();
  for (const bar of bars) {
    if (bar.time >= sessionStart) continue;
    const { day, minutes } = istParts(bar.time);
    const elapsed = Math.min(Math.max(minute - minutes, 0), barMinutes) / barMinutes;
    byDay.set(day, (byDay.get(day) ?? 0) + bar.volume * elapsed);
  }
  const recent = [...byDay.entries()]
    .sort((a, b) => a[0] - b[0])
    .slice(-sessions)
    .map(([, volume]) => volume);
  return recent.length ? median(recent) : null;
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}
