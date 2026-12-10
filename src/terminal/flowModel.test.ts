import { describe, expect, it } from "vitest";
import type { FlowBoard, FlowLadder, FlowRow } from "@/core/flow/types";
import { evidenceSegment } from "@/core/flow/evidence";
import { forwardVerdict, ladderLayout, lastPrice, lastSessionDay, nextOpenText, outcomePill, setupChecks, signedStrength, spreadLabels, strengthMax } from "./flowModel";

// The Flow tab's helpers added with the UI kit rebuild (#145).

const ist = (iso: string) => Date.parse(iso + "+05:30");

const row: FlowRow = {
  symbol: "TESTBANK",
  side: "bull",
  sector: "Banks",
  strength: { symbol: "TESTBANK", side: "bull", strength: 1.1, movePct: 0.02, upPct: 0.025, downPct: 0.002, rank: 1, of: 1, percentile: 100 } as FlowRow["strength"],
  status: { kind: "watch", reasons: [{ code: "event", text: "event · results tomorrow" }] },
  setup: null,
  tags: { dailyTrend: { above20: true, above50: null, above200: null }, niftyAgrees: true, sectorAgrees: null, relVolume: null, oi: null, vwapSide: null, vwapDistAtr: null },
  spark: [100, 101, 102],
  distToZAtr: null,
  distToZPct: null,
};
const ladder: FlowLadder = { side: "bull", z: 100, s1: 98, targets: [{ price: 104, kind: "prev_high", label: "PDH" } as FlowLadder["targets"][number]], rr1: 1.9, rr2: null, costPct: 0 };

describe("lastSessionDay", () => {
  it("is today once the session has opened on a weekday", () => {
    expect(lastSessionDay(ist("2026-11-13T09:20:00"))).toBe("2026-11-13");
  });
  it("is the weekday before before the open, and Friday at the weekend", () => {
    expect(lastSessionDay(ist("2026-11-13T08:00:00"))).toBe("2026-11-12");
    expect(lastSessionDay(ist("2026-11-14T12:00:00"))).toBe("2026-11-13");
    expect(lastSessionDay(ist("2026-11-16T09:00:00"))).toBe("2026-11-13");
  });
});

describe("nextOpenText", () => {
  it("names the day unless it is today", () => {
    expect(nextOpenText(ist("2026-11-16T09:15:00"), ist("2026-11-14T12:00:00"))).toBe("Mon 16 Nov, 09:15");
    expect(nextOpenText(ist("2026-11-16T09:15:00"), ist("2026-11-16T08:00:00"))).toBe("09:15");
    expect(nextOpenText(null)).toBe("09:15");
  });
});

describe("rows", () => {
  it("recovers the last price from the distance to Z, else the last close", () => {
    const withLadder = { ...row, setup: { ladder } as FlowRow["setup"], distToZPct: 0.02 };
    expect(lastPrice(withLadder)).toBeCloseTo(102.04, 2);
    expect(lastPrice({ ...withLadder, side: "bear", distToZPct: 0.02 })).toBeCloseTo(98.04, 2);
    expect(lastPrice(row)).toBe(102);
    expect(lastPrice({ ...row, spark: [] })).toBeNull();
  });
  it("scales strength bars by the strongest row on either side, bear rows to the left", () => {
    const bear = { ...row, side: "bear" as const, strength: { ...row.strength, strength: 2.5 } };
    const board = { bull: [row], bear: [bear] } as FlowBoard;
    expect(strengthMax(board)).toBe(2.5);
    expect(strengthMax({ bull: [], bear: [] } as unknown as FlowBoard)).toBe(0.5);
    expect(signedStrength(bear)).toBe(-2.5);
    expect(signedStrength(row)).toBe(1.1);
  });
  it("turns the reasons a row is held into pass / hold checks", () => {
    const checks = setupChecks(row, { active: { state: "fresh" }, ladder } as FlowRow["setup"]);
    expect(checks.map((c) => [c.label, c.state])).toEqual([
      ["Opening range", "pass"],
      ["Daily history", "pass"],
      ["Event risk", "hold"],
      ["Opening gap", "pass"],
      ["Active zone", "pass"],
      ["Net R:R ≥ 1.5", "pass"],
      ["Rank and sector cap", "pass"],
    ]);
    expect(checks[2].detail).toBe("event · results tomorrow");
    const bare = setupChecks({ ...row, status: { kind: "pick", rank: 1, pickedAt: 0 } }, null);
    expect(bare.find((c) => c.label === "Active zone")?.state).toBe("hold");
    expect(bare.find((c) => c.label.startsWith("Net R:R"))?.state).toBe("unknown");
  });
});

describe("price ladder", () => {
  it("spreads labels that would overlap, inside the scale", () => {
    expect(spreadLabels([0.1, 0.12, 0.5], 0.1)).toEqual([0.1, 0.2, 0.5]);
    expect(spreadLabels([0.85, 0.95, 0.98], 0.1)).toEqual([0.8, 0.9, 1]);
    expect(spreadLabels([], 0.1)).toEqual([]);
  });
  it("puts the highest price on top, with each target's net R:R and the last price", () => {
    const { marks, lastY } = ladderLayout(ladder, 101);
    expect(marks.map((m) => m.name)).toEqual(["T1", "Z", "S1"]);
    expect(marks[0].rr).toBe(2);
    expect(marks[0].y).toBeLessThan(marks[1].y);
    expect(lastY).toBeGreaterThan(marks[0].y);
    expect(lastY).toBeLessThan(marks[1].y);
    expect(ladderLayout(ladder, null).lastY).toBeNull();
  });
});

describe("evidence", () => {
  it("labels a pick's scored result", () => {
    expect(outcomePill(null).label).toBe("Awaiting 15:35 score");
    expect(outcomePill({ filled: true, filledAt: 0, result: "stop", exitPrice: 1, exitAt: 0, r: -1, twinR: null })).toEqual({ label: "Stopped · −1.00R", tone: "neg" });
    expect(outcomePill({ filled: true, filledAt: 0, result: "t1", exitPrice: 1, exitAt: 0, r: 2, twinR: null }).tone).toBe("pos");
  });
  it("says a small forward record proves nothing", () => {
    expect(forwardVerdict(evidenceSegment("all", [])).label).toBe("Nothing to judge yet");
    const filled = { outcome: { filled: true, r: -1, twinR: 0, result: "stop" }, day: 1 } as never;
    expect(forwardVerdict(evidenceSegment("all", [filled])).label).toBe("Too few to judge");
  });
});
