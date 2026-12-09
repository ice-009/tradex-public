import type { Bar } from "../types";
import { FLOW_DEFAULTS, type FlowReference, type LiquidityKind, type LiquidityLevel } from "./types";

export type PriorLevels = Pick<FlowReference, "prevHigh" | "prevLow" | "prevClose">;
export interface Pivot { index: number; high: boolean; price: number }
export const FIVE_MIN = 300_000;

/** Only confirm on receipt of the last right-hand candle. */
export function confirmPivots(bars: readonly Bar[], end: number): Pivot[] {
  const n = FLOW_DEFAULTS.swingBars;
  if (end < 2*n || bars[end].time - bars[end-2*n].time !== 2*n*FIVE_MIN) return [];
  const index = end-n;
  const others = bars.slice(index-n,end+1).filter((_,i) => i !== n);
  const result: Pivot[] = [];
  if (others.every(b => b.high < bars[index].high)) result.push({index,high:true,price:bars[index].high});
  if (others.every(b => b.low > bars[index].low)) result.push({index,high:false,price:bars[index].low});
  return result;
}

export function openingRange(bars: readonly Bar[], start: number) {
  const first = bars.slice(0,3);
  if (first.length < 3 || first.some((b,i) => b.time !== start + i*FIVE_MIN)) return null;
  return { high: Math.max(...first.map(b => b.high)), low: Math.min(...first.map(b => b.low)) };
}

export function liquidityLevels(bars: readonly Bar[], pivots: readonly Pivot[], start: number, prior: PriorLevels, atr: number, dailyEdges: readonly number[]): LiquidityLevel[] {
  const levels: LiquidityLevel[] = [];
  function add(kind: LiquidityKind, price: number, label: string, since = start, touches = 1) {
    if (Number.isFinite(price) && price > 0) levels.push({kind, price, label, since, touches});
  }
  add("prev_high",prior.prevHigh,"PDH"); add("prev_low",prior.prevLow,"PDL"); add("prev_close",prior.prevClose,"PDC");
  if (!bars.length) return levels;
  const first = bars[0], last = bars[bars.length-1];
  const high = bars.reduce((a,b) => a.high >= b.high ? a : b);
  const low = bars.reduce((a,b) => a.low <= b.low ? a : b);
  add("day_high",high.high,"HOD",high.time); add("day_low",low.low,"LOD",low.time);
  if (first.time === start) {
    add("open",first.open,"Open");
    if ((first.open > prior.prevClose && low.low > prior.prevClose) || (first.open < prior.prevClose && high.high < prior.prevClose)) {
      add("gap",prior.prevClose,"Gap");
    }
  }
  const opening = openingRange(bars,start);
  if (opening) { add("or_high",opening.high,"ORH",start+3*FIVE_MIN); add("or_low",opening.low,"ORL",start+3*FIVE_MIN); }
  for (const highSide of [true,false]) {
    const remaining = pivots.filter(p => p.high === highSide && bars.slice(p.index+1).every(b => highSide ? b.high <= p.price : b.low >= p.price));
    const seen = new Set<number>();
    for (const p of remaining) {
      add(highSide ? "swing_high":"swing_low",p.price,highSide?"SH":"SL",bars[p.index].time);
      if (seen.has(p.index)) continue;
      const group = remaining.filter(q => !seen.has(q.index) && Math.abs(q.price-p.price) <= FLOW_DEFAULTS.equalTolAtr*atr);
      if (group.length < 2) continue;
      group.forEach(q => seen.add(q.index));
      const outer = highSide ? Math.max(...group.map(q=>q.price)) : Math.min(...group.map(q=>q.price));
      add(highSide ? "equal_highs":"equal_lows",outer,highSide?"EQH":"EQL",bars[group[group.length-1].index].time,group.length);
    }
  }
  for (let i=2;i<bars.length;i++) {
    if (bars[i].time-bars[i-2].time !== 2*FIVE_MIN) continue;
    const up = bars[i].low > bars[i-2].high, down = bars[i].high < bars[i-2].low;
    if (!up && !down) continue;
    const far = up ? bars[i-2].high : bars[i-2].low;
    let near = up ? bars[i].low : bars[i].high;
    for (let j=i+1;j<bars.length;j++) near = up ? Math.min(near,bars[j].low) : Math.max(near,bars[j].high);
    if (up ? near > far : near < far) {
      add("fvg",near,"FVG",bars[i].time); add("fvg",far,"FVG",bars[i].time);
    }
  }
  const nearest = dailyEdges.filter(e=>e>0).sort((a,b)=>Math.abs(last.close-a)-Math.abs(last.close-b))[0];
  if (nearest !== undefined) add("daily_block",nearest,"Daily OB");
  return levels;
}

/**
 * Levels that still hold resting orders on the trade's side: for a bull ladder, levels no
 * bar has traded ABOVE since the level formed (bear: below). A previous-day high that the
 * break itself closed through is spent liquidity, not a target, so it must not become T1.
 * The forming bar itself may touch the level (a swing high's own bar, the day high).
 */
export function untakenLevels(levels: readonly LiquidityLevel[], bars: readonly Bar[], side: "bull" | "bear"): LiquidityLevel[] {
  return levels.filter((level) => !bars.some((b) => b.time >= level.since && (side === "bull" ? b.high > level.price : b.low < level.price)));
}
