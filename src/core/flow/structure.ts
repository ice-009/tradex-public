import { istParts } from "../market/session";
import type { Bar } from "../types";
import { flowLadder } from "./ladder";
import { confirmPivots, FIVE_MIN, liquidityLevels, openingRange, untakenLevels, type Pivot, type PriorLevels } from "./liquidity";
import { FLOW_DEFAULTS as rules, type FlowBars, type FlowInstrument, type FlowSide, type IntradaySetup, type LiquidityLevel, type OrderBlockZone, type SweepEvent } from "./types";
import { flowVwap } from "./vwap";

function atrHistory(bars: readonly Bar[]) {
  let sum = 0, value = 0;
  return bars.map((bar,i) => {
    const previous = bars[i-1]?.close ?? bar.open;
    const tr = Math.max(bar.high-bar.low, Math.abs(bar.high-previous), Math.abs(bar.low-previous));
    if (i < rules.atrPeriod) {
      sum += tr;
      if (i+1 === rules.atrPeriod) value = sum/rules.atrPeriod;
    } else value += (tr-value)/rules.atrPeriod;
    return value;
  });
}

function volumeRatio(history: readonly Bar[], leg: readonly Bar[]) {
  const first = istParts(leg[0].time).minutes, end = istParts(leg[leg.length-1].time).minutes;
  const days = new Map<number, { count: number; volume: number }>();
  for (const b of history) {
    const { day, minutes } = istParts(b.time);
    const bucket = days.get(day) ?? { count: 0, volume: 0 };
    if (minutes >= first && minutes <= end) { bucket.volume += b.volume; bucket.count++; }
    days.set(day,bucket);
  }
  const baseline = [...days.values()].slice(-20);
  if (baseline.length !== 20 || baseline.some(b => b.count !== leg.length)) return null;
  const volumes = baseline.map(b=>b.volume).sort((a,b)=>a-b);
  const median = (volumes[9]+volumes[10])/2;
  return median > 0 ? leg.reduce((sum,b)=>sum+b.volume,0)/median : null;
}

function createBlock(symbol: string, side: FlowSide, level: LiquidityLevel, bars: Bar[], atr: number[], history: Bar[], pivots: Pivot[], end: number): OrderBlockZone | null {
  const bull = side === "bull";
  const pivot = pivots.filter(p=>p.high !== bull).at(-1);
  const start = pivot?.index ?? 0;
  const leg = bars.slice(start,end+1);
  if (leg.length < 2 || bars[end].time-bars[start].time !== (end-start)*FIVE_MIN) return null;
  let displacement: OrderBlockZone["displacement"] | null = null;
  for (let i=start;i<=end;i++) {
    if (i >= start+2 && (bull ? bars[i].low > bars[i-2].high : bars[i].high < bars[i-2].low)) {
      displacement = "fvg"; break;
    }
    const body = (bars[i].close-bars[i].open)*(bull?1:-1);
    if (atr[i]>0 && body >= rules.displacementAtr*atr[i]) displacement = "body";
  }
  if (!displacement) return null;
  // Search backward from the start of the impulse. A fallback candle is drawn
  // from the impulse itself when no opposing candle preceded it.
  let candle;
  for (let i=start; i>=0; i--) {
    if (bull ? bars[i].close < bars[i].open : bars[i].close > bars[i].open) { candle = bars[i]; break; }
  }
  candle ??= leg.reduce((best,b)=> (bull ? b.low<best.low : b.high>best.high) ? b : best);
  const formedAt = bars[end].time;
  return { id: [symbol,side,formedAt].join(":"), side, top:candle.high,bottom:candle.low,candleTime:candle.time,formedAt,
    broke:{kind:level.kind,price:level.price},displacement,legVolumeRatio:volumeRatio(history,leg),state:"fresh",testedAt:null,brokenAt:null };
}

function nearestBlock(blocks: readonly OrderBlockZone[], side: FlowSide, last: number) {
  const edge = (b: OrderBlockZone) => side === "bull" ? b.top : b.bottom;
  return blocks.filter(b=>b.side===side && b.state!=="broken").sort((a,b)=>Math.abs(last-edge(a))-Math.abs(last-edge(b)) || b.formedAt-a.formedAt)[0] ?? null;
}

type PendingSweep = { event: SweepEvent; block: OrderBlockZone };
const breakHigh = new Set(["swing_high","or_high","prev_high"]);
const breakLow = new Set(["swing_low","or_low","prev_low"]);
const levelId = (l: LiquidityLevel) => [l.kind,l.since,l.price].join(":");

/** Bars are ordered by bar start. asOf is the observation timestamp, including in replay. */
export function buildFlowSetup(input: FlowBars, side: FlowSide, prior: PriorLevels, instrument: FlowInstrument, asOf: number, dailyBlockEdges: readonly number[] = []): IntradaySetup | null {
  const start = input.sessionStart;
  const closed = input.bars.filter(b=>b.time+FIVE_MIN <= asOf && b.time < start+375*60_000);
  const atr = atrHistory(closed);
  const history = closed.filter(b=>b.time<start);
  const bars = closed.slice(history.length), values = atr.slice(history.length);
  if (!bars.length) return null;
  const blocks: OrderBlockZone[] = [], pivots: Pivot[] = [], sweeps: SweepEvent[] = [], pending: PendingSweep[] = [];
  const consumed = new Set<string>();
  const structural = new Map<string,LiquidityLevel>();
  let levels = liquidityLevels([],pivots,start,prior,0,dailyBlockEdges);
  function register(l: LiquidityLevel) {
    if ((breakHigh.has(l.kind)||breakLow.has(l.kind)) && !consumed.has(levelId(l))) structural.set(levelId(l),l);
  }
  levels.forEach(register);
  for (let i=0; i<bars.length; i++) {
    const b = bars[i], previous = bars[i-1]?.close ?? b.open;
    for (const block of blocks) {
      if (block.state==="broken") continue;
      const bull = block.side==="bull";
      if (bull ? b.close<block.bottom : b.close>block.top) { block.state="broken"; block.brokenAt=b.time; }
      else if (block.state==="fresh" && b.high>=block.bottom && b.low<=block.top && (bull?b.close>block.top:b.close<block.bottom)) {
        block.state="tested"; block.testedAt=b.time;
      }
    }
    for (let k=pending.length-1;k>=0;k--) {
      const { event, block } = pending[k];
      if (block.state!=="broken" && (event.side==="bull" ? b.close>block.top : b.close<block.bottom)) {
        event.reclaimed=true; event.reclaimedAt=b.time;
      }
      if (event.reclaimed || block.state==="broken") pending.splice(k,1);
    }
    for (const level of levels) {
      const p = level.price;
      const above = previous <= p && b.high >= p*(1+rules.sweepMinPct) && b.close < p;
      const below = previous >= p && b.low <= p*(1-rules.sweepMinPct) && b.close > p;
      if (!above && !below) continue;
      const event: SweepEvent = { level, side: below?"bull":"bear", t:b.time, reclaimed:false, reclaimedAt:null };
      sweeps.push(event);
      const block = nearestBlock(blocks,event.side,b.close);
      if (block) pending.push({event,block});
    }
    for (const direction of ["bull","bear"] as const) {
      const bull = direction==="bull";
      const broken = [...structural.values()].filter(l=>bull ? breakHigh.has(l.kind) && b.close>l.price : breakLow.has(l.kind) && b.close<l.price);
      for (const l of broken) { structural.delete(levelId(l)); consumed.add(levelId(l)); }
      const level = broken.filter(l=>bull ? previous <= l.price : previous >= l.price).sort((a,c)=>Math.abs(previous-a.price)-Math.abs(previous-c.price))[0];
      if (level) {
        const block = createBlock(input.symbol,direction,level,bars,values,history,pivots,i);
        if (block) blocks.push(block);
      }
    }
    pivots.push(...confirmPivots(bars,i));
    levels = liquidityLevels(bars.slice(0,i+1),pivots,start,prior,values[i],dailyBlockEdges);
    levels.forEach(register);
  }
  const last = bars[bars.length-1], lastAtr = values[values.length-1];
  const active = nearestBlock(blocks,side,last.close);
  return {symbol:input.symbol, asOf:last.time, atr:lastAtr, vwap:flowVwap(bars),openingRange:openingRange(bars,start),
    blocks,active,liquidity:levels,sweeps,ladder:active?flowLadder(active,lastAtr,untakenLevels(levels,bars,active.side),instrument):null};
}
