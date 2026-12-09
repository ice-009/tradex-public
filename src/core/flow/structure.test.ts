import { describe, expect, it } from "vitest";
import type { Bar } from "../types";
import { flowLadder } from "./ladder";
import { confirmPivots, FIVE_MIN, liquidityLevels, openingRange } from "./liquidity";
import { buildFlowSetup } from "./structure";
import { flowVwap } from "./vwap";

const start = Date.parse("2026-12-08T09:15:00+05:30");
const prior = { prevHigh:105,prevLow:90,prevClose:100 };
const bar = (i:number,open:number,high:number,low:number,close:number,volume=100):Bar =>
  ({time:start+i*FIVE_MIN,open,high,low,close,volume});
const history = Array.from({length:20},(_,i)=>({...bar(i,100,101,99,100),time:start-86400000+i*FIVE_MIN}));
const bars = [bar(0,101,102,99,100),bar(1,100,103,100,102),bar(2,103,108,103,107),bar(3,106,108,101,104),bar(4,103,104,97,98)];
function setup(n:number, source=bars) {
  return buildFlowSetup({symbol:"A",sessionStart:start,bars:[...history,...source]},"bull",prior,"cash",start+n*FIVE_MIN);
}

describe("5-minute structure",()=>{
  it("uses only completed bars and advances a block through its lifetime",()=>{
    expect(setup(0)).toBeNull();
    expect(setup(2)?.blocks).toEqual([]);
    const fresh=setup(3)!;
    expect(fresh.blocks).toHaveLength(1);
    expect(fresh.active).toMatchObject({side:"bull",formedAt:bars[2].time,state:"fresh",top:102,bottom:99,displacement:"fvg",legVolumeRatio:null});
    expect(fresh.openingRange).toEqual({high:108,low:99});
    // The break closed through PDH (105) and the OR high: spent liquidity, never a target.
    expect(fresh.ladder!.targets.map(t=>t.price).every(p=>p>=108)).toBe(true);
    expect(fresh.ladder!.targets.some(t=>t.kind==="prev_high")).toBe(false);
    expect(setup(4)?.active?.state).toBe("tested");
    expect(setup(5)?.blocks[0]).toMatchObject({state:"broken",testedAt:bars[3].time,brokenAt:bars[4].time});
    expect(setup(5)?.active).toBeNull();
  });
  it("rejects a wick-only break and an incomplete opening range",()=>{
    expect(setup(3,[...bars.slice(0,2),{...bars[2],close:104}])?.blocks).toEqual([]);
    expect(openingRange([bars[0],bars[2],bars[3]],start)).toBeNull();
  });
  it("confirms strict pivots only after the second right-hand bar",()=>{
    const peaks=[1,2,4,2,1].map((v,i)=>bar(i,1,v,1,1));
    expect(confirmPivots(peaks,3)).toEqual([]);
    expect(confirmPivots(peaks,4)).toEqual([{index:2,high:true,price:4}]);
  });
  it("mirrors setup and cost-aware ladder for shorts",()=>{
    const mirror=(b:Bar):Bar=>({...b,open:200-b.open,high:200-b.low,low:200-b.high,close:200-b.close});
    const bear=buildFlowSetup({symbol:"B",sessionStart:start,bars:[...history,...bars].map(mirror)},"bear",{prevHigh:110,prevLow:95,prevClose:100},"futures",start+3*FIVE_MIN)!;
    expect(bear.active).toMatchObject({top:101,bottom:98,side:"bear"});
    const ladder=bear.ladder!;
    expect(ladder.z).toBe(98);
    expect(ladder.s1).toBeCloseTo(101+bear.atr*.1);
    expect(ladder.rr1).toBeCloseTo((98-ladder.targets[0].price-98*.0008)/(ladder.s1-98+98*.0008));
    expect(new Set(ladder.targets.map(t=>t.price)).size).toBe(ladder.targets.length);
    expect(flowLadder(bear.active!,0,bear.liquidity,"cash")).toBeNull();
  });
  it("derives weighted session VWAP and only keeps unfilled FVG edges",()=>{
    const vwap=flowVwap([bar(0,1,1,1,1,100),bar(1,3,3,3,3,300)])!;
    expect(vwap.value).toBe(2.5);
    expect(vwap.upper-vwap.value).toBeCloseTo(Math.sqrt(.75));
    expect(flowVwap([])).toBeNull();
    expect(liquidityLevels(bars.slice(0,3),[],start,prior,2,[110,130]).filter(l=>l.kind==="fvg").map(l=>l.price)).toEqual([103,102]);
    expect(liquidityLevels(bars,[],start,prior,2,[]).filter(l=>l.kind==="fvg")).toEqual([]);
  });
  it("counts a fair value gap once in the ladder (its near edge)",()=>{
    const block={id:"b",side:"bull" as const,top:100,bottom:99,candleTime:0,formedAt:0,broke:{kind:"swing_high" as const,price:99.5},displacement:"fvg" as const,legVolumeRatio:null,state:"fresh" as const,testedAt:null,brokenAt:null};
    const levels=[{kind:"fvg" as const,price:104,label:"FVG",since:7,touches:1},{kind:"fvg" as const,price:105,label:"FVG",since:7,touches:1},{kind:"swing_high" as const,price:106,label:"SH",since:3,touches:1}];
    expect(flowLadder(block,1,levels,"cash")!.targets.map(t=>t.price)).toEqual([104,106]);
  });
});
