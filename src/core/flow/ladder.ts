import { FLOW_DEFAULTS, type FlowInstrument, type FlowLadder, type LiquidityLevel, type OrderBlockZone } from "./types";

export function flowLadder(block: OrderBlockZone, atr: number, levels: readonly LiquidityLevel[], instrument: FlowInstrument): FlowLadder | null {
  if (!(atr > 0) || block.state === "broken") return null;
  const bull = block.side === "bull";
  const sign = bull ? 1 : -1;
  const z = bull ? block.top : block.bottom;
  const s1 = (bull ? block.bottom : block.top) - sign * FLOW_DEFAULTS.stopAtr * atr;
  const costPct = FLOW_DEFAULTS.costs[instrument];
  const cost = z * costPct;
  // One target per price, and one per fair value gap: a gap's two edges are one pool of
  // liquidity, so only the edge price reaches first counts (the far edge was a fake T2).
  const seen = new Set<number>();
  const gaps = new Set<number>();
  const targets = levels.filter(l => sign * (l.price - z) > 0)
    .sort((a,b) => sign * (a.price - b.price))
    .filter(l => {
      if (seen.has(l.price) || (l.kind === "fvg" && gaps.has(l.since))) return false;
      seen.add(l.price);
      if (l.kind === "fvg") gaps.add(l.since);
      return true;
    })
    .slice(0,3).map(({ price, kind, label }) => ({ price, kind, label }));
  const rr = (n: number) => targets[n] ? (sign * (targets[n].price - z) - cost) / (Math.abs(z - s1) + cost) : null;
  return { side: block.side, z, s1, targets, rr1: rr(0), rr2: rr(1), costPct };
}
