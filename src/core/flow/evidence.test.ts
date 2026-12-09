import { describe, expect, it } from "vitest";
import { evidenceSegment, flowDayLine, flowDaySummary, forwardEvidence, forwardMeaning, FORWARD_MIN_FILLS } from "./evidence";
import type { FlowGateVerdict, FlowOutcome, FlowPickRecord } from "./types";

const DAY = 86_400_000;
const d0 = Date.UTC(2026, 11, 1);
let n = 0;
function pick(day: number, side: "bull" | "bear", outcome: Partial<FlowOutcome> | null, tags: Partial<FlowPickRecord["tags"]> = {}): FlowPickRecord {
  n += 1;
  return {
    id: `p${n}`, day, symbol: `S${n}`, side, pickedAt: day + 4 * 3_600_000, rank: 1, strength: 1, percentile: 100,
    z: 100, s1: 99, t1: 103, t2: null, t3: null, blockId: "b",
    tags: { dailyTrend: { above20: null, above50: null, above200: null }, niftyAgrees: null, sectorAgrees: null, relVolume: null, oi: null, vwapSide: null, vwapDistAtr: null, ...tags },
    engineVersion: 1, instrument: "cash",
    outcome: outcome && { filled: outcome.r != null, filledAt: null, result: outcome.r == null ? "no_fill" : "stop", exitPrice: null, exitAt: null, r: null, twinR: null, ...outcome },
  };
}
const gate = (verdict: FlowGateVerdict["verdict"]): FlowGateVerdict => ({ engineVersion: 1, verdict, summary: "", decidedOn: "2026-12-09", report: "", hypotheses: [] });

describe("forward evidence", () => {
  it("counts fills among scored picks, the twin advantage and a day-clustered t", () => {
    const picks = [
      pick(d0, "bull", { r: 1, twinR: 0 }),
      pick(d0, "bear", { r: -1, twinR: -1 }),
      pick(d0 + DAY, "bull", { r: 2, twinR: 1 }),
      pick(d0 + DAY, "bull", { r: null }),
      pick(d0 + 2 * DAY, "bear", null),
    ];
    const s = evidenceSegment("all", picks);
    expect(s).toMatchObject({ picks: 5, scored: 4, filled: 3, fillRate: 0.75, avgR: 2 / 3, avgTwinR: 0, advantage: 2 / 3 });
    expect(s.t).toBeCloseTo(0.75, 9); // day sums of (r − 2/3): −4/3, +4/3 → se = √(2 · 32/9) ÷ 3 = 8/9
    const all = forwardEvidence(picks);
    expect(all.bySide.map((x) => [x.name, x.picks, x.filled])).toEqual([["Bullish", 3, 2], ["Bearish", 2, 1]]);
    expect(all.byMonth.map((x) => x.name)).toEqual(["2026-12"]);
    expect(evidenceSegment("none", []).fillRate).toBeNull();
  });

  it("splits by tag", () => {
    const picks = [pick(d0, "bull", { r: 1 }, { niftyAgrees: true, relVolume: 2 }), pick(d0, "bull", { r: -1 }, { sectorAgrees: true, relVolume: 1 })];
    expect(forwardEvidence(picks).byTag.map((x) => [x.name, x.picks])).toEqual([["NIFTY agrees", 1], ["Sector agrees", 1], ["Relative volume ≥ 1.5", 1]]);
  });

  it("says a small record can't conclude anything, and a large one what it shows", () => {
    expect(forwardMeaning(evidenceSegment("x", []), gate("inconclusive"))).toMatch(/says nothing/);
    const few = evidenceSegment("x", [pick(d0, "bull", { r: -0.4, twinR: -0.3 })]);
    expect(forwardMeaning(few, gate("inconclusive"))).toMatch(/1 filled pick so far, averaging −0\.40R against −0\.30R .*too few to conclude anything/);
    const losing = Array.from({ length: FORWARD_MIN_FILLS }, (_, i) => pick(d0 + (i % 30) * DAY, "bull", { r: i % 3 ? -1 : 0.5, twinR: -0.5 }));
    expect(forwardMeaning(evidenceSegment("x", losing), gate("inconclusive"))).toMatch(/losing money, clearly beyond luck, as the research gate found/);
    const flat = Array.from({ length: FORWARD_MIN_FILLS }, (_, i) => pick(d0 + (i % 30) * DAY, "bull", { r: i % 2 ? 1 : -1, twinR: 0 }));
    expect(forwardMeaning(evidenceSegment("x", flat), gate("inconclusive"))).toMatch(/Not distinguishable from zero/);
  });
});

describe("the morning brief's Flow line", () => {
  it("summarises one day's setups and their scored result", () => {
    const picks = [pick(d0, "bull", { r: -1 }), pick(d0, "bull", { r: 0.2 }), pick(d0, "bear", { r: null }), pick(d0, "bear", null), pick(d0 + DAY, "bull", null)];
    const summary = flowDaySummary(d0, picks, gate("inconclusive"))!;
    expect(flowDayLine(summary)).toBe("Flow (unproven): 4 setups, 2 filled, −0.40R avg, 1 not scored yet");
    expect(flowDayLine(flowDaySummary(d0, picks.slice(2, 3), gate("pass"))!)).toBe("Flow: 1 setup, none filled");
    expect(flowDaySummary(d0 - DAY, picks, null)).toBeNull();
  });
});
