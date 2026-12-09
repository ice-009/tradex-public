import { FLOW_DEFAULTS, type FlowInstrument, type FlowLadder, type LiquidityLevel, type OrderBlockZone } from "./types";

export function flowLadder(block: OrderBlockZone, atr: number, levels: readonly LiquidityLevel[], instrument: FlowInstrument): FlowLadder | null {
  if (!(atr > 0) || block.state === "broken") return null;
  const bull = block.side === "bull";
  const sign = bull ? 1 : -1;
  const z = bull ? block.top : block.bottom;
  const s1 = (bull ? block.bottom : block.top) - sign * FLOW_DEFAULTS.stopAtr * atr;
  const costPct = FLOW_DEFAULTS.costs[instrument];
  const cost = z * costPct;
  const seen = new Set<number>();
  const targets = levels.filter(l => sign * (l.price - z) > 0)
    .sort((a,b) => sign * (a.price - b.price))
    .filter(l => !seen.has(l.price) && seen.add(l.price))
    .slice(0,3).map(({ price, kind, label }) => ({ price, kind, label }));
  const rr = (n: number) => targets[n] ? (sign * (targets[n].price - z) - cost) / (Math.abs(z - s1) + cost) : null;
  return { side: block.side, z, s1, targets, rr1: rr(0), rr2: rr(1), costPct };
}
