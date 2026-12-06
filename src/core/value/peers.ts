import type { Close } from "./inputs";
import { peerGroups, peerPercentile, type Candidate } from "./scoring";
import { mean } from "./stats";

// A company against its peers, and how its shares trade (issue #105, round 2).
//
//  - Peer cheapness: the percentile (0–1, higher = cheaper) of EBIT/EV within
//    the company's industry, or its sector when the industry has fewer than
//    5 scored companies — the same peer group the Value score's
//    within-industry term uses. Financials have no EBIT/EV: their earnings
//    yield (TTM profit ÷ market cap) is ranked among financial peers instead.
//  - Peers: up to 6 other scored companies of the same industry, biggest
//    first; the sector's when the industry has no other.
//  - Delivery: the mean NSE delivery % of the last 60 sessions' bars (as a
//    fraction), when at least 20 of them carry one; else the liquidity list's
//    last-session figure (the caller says so in a note).

export const PEER_COUNT = 6;
const DELIVERY_SESSIONS = 60;
const DELIVERY_MIN = 20;

/** Each candidate's peer cheapness (NaN: no value or no peer group). */
export function peerCheapness(candidates: readonly Candidate[]): number[] {
  const out = candidates.map(() => NaN);
  for (const financial of [false, true]) {
    const at = candidates.flatMap((c, i) => (c.financial === financial ? [i] : []));
    const group = at.map((i) => candidates[i]);
    const values = group.map((c) => (financial ? (c.metrics.netIncomeTtm > 0 ? c.metrics.netIncomeTtm / c.metrics.marketCap : NaN) : c.metrics.ebitEv));
    peerPercentile(group, values).forEach((p, j) => (out[at[j]] = p));
  }
  return out;
}

/** Whether each candidate's peer group (for cheapness) is its industry or its sector. */
export function peerScope(candidates: readonly Candidate[]): Array<"industry" | "sector" | null> {
  const scope = candidates.map((): "industry" | "sector" | null => null);
  for (const financial of [false, true]) {
    const at = candidates.flatMap((c, i) => (c.financial === financial ? [i] : []));
    peerGroups(at.map((i) => candidates[i])).forEach((key, j) => (scope[at[j]] = key === null ? null : key.startsWith("i:") ? "industry" : "sector"));
  }
  return scope;
}

/** Up to 6 peers of each candidate, biggest market cap first (see the file comment). */
export function peerLists(candidates: readonly Candidate[]): string[][] {
  const bySize = [...candidates].sort((a, b) => b.metrics.marketCap - a.metrics.marketCap || a.symbol.localeCompare(b.symbol));
  const members = (key: (c: Candidate) => string) => {
    const map = new Map<string, Candidate[]>();
    for (const c of bySize) if (key(c)) map.set(key(c), [...(map.get(key(c)) ?? []), c]);
    return map;
  };
  const industries = members((c) => c.industry);
  const sectors = members((c) => c.sector);
  return candidates.map((c) => {
    const others = (list: Candidate[] | undefined) => (list ?? []).filter((peer) => peer.symbol !== c.symbol);
    const industry = c.industry ? others(industries.get(c.industry)) : [];
    const pool = industry.length ? industry : c.sector ? others(sectors.get(c.sector)) : [];
    return pool.slice(0, PEER_COUNT).map((peer) => peer.symbol);
  });
}

/** Mean delivery (fraction) over the last 60 closes that carry one; NaN with fewer than 20. */
export function meanDelivery(closes: readonly Close[]): number {
  const recent = closes.slice(-DELIVERY_SESSIONS).flatMap((close) => (typeof close.dp === "number" && Number.isFinite(close.dp) ? [close.dp / 100] : []));
  return recent.length >= DELIVERY_MIN ? mean(recent) : NaN;
}
