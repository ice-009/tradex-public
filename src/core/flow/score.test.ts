import { describe, expect, it } from "vitest";
import { scoreFlowPick, flowStats } from "./score";
import type { FlowPickRecord } from "./types";
import type { Bar } from "../types";
const day=Date.UTC(2026,11,8), start=day+4.5*3600000;
const pick={id:"test",day,symbol:"TEST",side:"bull",pickedAt:start,z:100,s1:99,t1:102,instrument:"cash"} as FlowPickRecord;
const bars=():Bar[]=>Array.from({length:64},(_,i)=>({time:start+i*300000,open:100,high:100.5,low:99.5,close:100,volume:100}));
describe("Flow execution ambiguity",()=>{
 it("uses stop first if entry, stop and target share a candle",()=>{
   const path=bars(); path[0]={...path[0],high:103,low:98};
   const result=scoreFlowPick(pick,path);
   expect(result?.result).toBe("stop"); expect(result?.r).toBe(-1);
 });
 it("requires tick penetration and exits at the deadline",()=>{
   const path=bars().map(b=>({...b,low:100}));
   expect(scoreFlowPick(pick,path)?.result).toBe("no_fill");
   path[1].low=99.5;
   expect(scoreFlowPick(pick,path)?.result).toBe("time");
 });
 it("leaves incomplete paths unscored",()=>{
   const path=bars();path.splice(4,1);
   expect(scoreFlowPick(pick,path)).toBeNull();
 });
 it("does not claim significance from a single day",()=>{
   expect(flowStats([{...pick,outcome:{filled:true,filledAt:start,result:"t1",exitPrice:102,exitAt:start+300000,r:1,twinR:null}}]).t).toBeNull();
 });
});
