import { describe, expect, it } from "vitest";
import { buildFlowBoard, type FlowBoardInput } from "./board";
import { avgMoveFromDaily, flowStrength, rankStrengths } from "./strength";
import { flowTags, sameTimeVolume } from "./tags";
import { FLOW_ENGINE_VERSION, type FlowGateVerdict, type FlowQuote, type FlowReference, type IntradaySetup } from "./types";

const asOf = Date.parse("2026-12-08T10:00:00+05:30");
const gate: FlowGateVerdict = { engineVersion: FLOW_ENGINE_VERSION, verdict:"pass", summary:"fixture",decidedOn:"",report:"",hypotheses:[] };
const quote: FlowQuote = { symbol:"A",t:asOf,open:100,high:106,low:99,last:105,prevClose:100,volume:200 };
const reference: FlowReference = { symbol:"A",avgMove:.02,sessions:50,sector:"Banks",prevClose:100,prevHigh:102,prevLow:98,ma20:99,ma50:null,ma200:110,lotSize:null,turnoverCr:5,events:[] };
const setup: IntradaySetup = { symbol:"A",asOf:asOf-300000,atr:2,openingRange:null,vwap:{value:104,upper:106,lower:102},blocks:[],sweeps:[],liquidity:[],
  active:{id:"zone",side:"bull",top:104,bottom:103,candleTime:0,formedAt:0,broke:{kind:"prev_high",price:102},displacement:"body",legVolumeRatio:null,state:"fresh",testedAt:null,brokenAt:null},
  ladder:{side:"bull",z:104,s1:102.8,targets:[{price:108,kind:"swing_high",label:"SH"}],rr1:2.9,rr2:null,costPct:.001} };
const base: FlowBoardInput = { asOf, instrument:"cash",quotes:[quote],references:{A:reference},setups:{A:setup},freshness:{quotesAt:asOf,stale:false,missingMinutes:0} };

describe("Flow board",()=>{
  it("records the rule's picks in watch mode too: the gate changes the label, not the record",()=>{
    const board = buildFlowBoard(base);
    expect(board.mode).toBe("watch");
    expect(board.bull[0]).toMatchObject({status:{kind:"pick",rank:1},distToZAtr:.5,tags:{dailyTrend:{above20:true,above50:null,above200:false},vwapDistAtr:.5}});
    expect(board.picksToday.map(p=>p.symbol)).toEqual(["A"]);
    expect(buildFlowBoard({...base,gate:{...gate,engineVersion:999}}).mode).toBe("watch");
    expect(buildFlowBoard({...base,gate}).mode).toBe("picks");
  });
  it("keeps the first logged pick when a stock leaves the board; suppresses new stale entries",()=>{
    const picked = buildFlowBoard({...base,gate});
    expect(picked.picksToday).toHaveLength(1);
    expect(picked.dots[0].pick).toBe(true);
    const next = buildFlowBoard({...base,gate,quotes:[],previous:picked.picksToday,asOf:asOf+60000});
    expect(next.picksToday).toEqual(picked.picksToday);
    expect(buildFlowBoard({...base,gate,asOf:asOf+120000}).picksToday).toEqual([]);
  });
  it("ranks within side, zeroes two-sided moves and skips absent daily baselines",()=>{
    const s=flowStrength(quote,.02);
    expect(rankStrengths([s,s,{...s,side:"bear"},{...s,side:null,strength:0}]).map(r=>[r.percentile,r.rank])).toEqual([[75,1],[75,1],[100,1],[null,null]]);
    expect(flowStrength({...quote,low:97},.02).side).toBeNull();
    expect(avgMoveFromDaily([{t:0,o:99,h:101,l:98,c:100,v:1},{t:1,o:100,h:104,l:99,c:102,v:1}])).toEqual({avgMove:.05,sessions:1});
  });
  it("enforces the sector and side caps after row exclusions",()=>{
    const symbols=["A","B","C","D","E"];
    const board=buildFlowBoard({...base,gate,quotes:symbols.map(symbol=>({...quote,symbol})),references:Object.fromEntries(symbols.map((symbol,i)=>[symbol,{...reference,symbol,sector:i<3?"Banks":"Metals"}])),
      setups:Object.fromEntries(symbols.map(symbol=>[symbol,{...setup,symbol}]))});
    expect(board.picksToday.map(p=>p.symbol)).toEqual(["A","B","D"]);
    expect(board.bull[2].status).toMatchObject({reasons:[{code:"sector_cap"}]});
    expect(board.bull[4].status).toMatchObject({reasons:[{code:"outside_top"}]});
  });
  it("retains simultaneous row failures in their published order",()=>{
    const time=asOf-35*60000;
    const board=buildFlowBoard({...base,asOf:time,quotes:[{...quote,t:time,prevClose:50}],references:{A:{...reference,sessions:4,events:[{kind:"results_today",note:"results today"}]}}});
    expect(board.bull[0].status).toMatchObject({reasons:["before_start","thin_history","event","news_gap","no_zone"].map(code=>({code}))});
  });
  it("computes relative volume with partial historical bars and OI context",()=>{
    const bar={time:asOf-86400000,open:1,high:1,low:1,close:1,volume:100};
    expect(sameTimeVolume([bar],asOf,602)).toBe(40);
    expect(flowTags({quote,reference,side:"bull",nifty:null,sectors:[],setup,sameTimeVolume:100,oi:{priceChange:1,oiChange:2}})).toMatchObject({oi:"long_buildup",relVolume:2,niftyAgrees:null});
  });
});
