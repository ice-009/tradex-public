import { describe, expect, it } from "vitest";
import type { DailyBar } from "@/core/types";
import { simulatePlan, walkPlan } from "./backtest";
import { rsPercentile, rsScore } from "./run";

const bar = (o: number, h: number, l: number, c: number, t = 0): DailyBar => ({ t, o, h, l, c, v: 1 });

describe("walkPlan", () => {
  const bar = (o: number, h: number, l: number, c: number, t = 0) => ({ t, o, h, l, c, v: 1000 });
  it("says where the trade filled and ended, and can be told a buy-stop is one", () => {
    const bars = [bar(100, 101, 99, 100, 0), bar(103, 104, 102, 103.5, 1), bar(103, 112, 102, 111, 2)];
    expect(walkPlan(bars, 0, { entry: 102, stop: 98, target: 110 }, 10)).toMatchObject({ kind: "target", entry: 103, entryIndex: 1, exit: 110, exitIndex: 2 });
    // The close (103.5) is above the level: "auto" would buy at the signal close; "buy-stop" waits for the next session.
    const closedAbove = [bar(100, 104, 99, 103.5, 0), bar(104, 105, 103, 104.5, 1)];
    expect(walkPlan(closedAbove, 0, { entry: 102, stop: 98, target: null }, 1)).toMatchObject({ entry: 102, entryIndex: 0 });
    expect(walkPlan(closedAbove, 0, { entry: 102, stop: 98, target: null }, 1, undefined, { entry: "buy-stop" })).toMatchObject({ entry: 104, entryIndex: 1, exit: 104.5 });
  });
});

describe("simulatePlan", () => {
  const signal = bar(100, 101, 99, 100);
  const plan = { entry: 100, stop: 95, target: 110 };

  it("hits the target", () => {
    expect(simulatePlan([signal, bar(100, 104, 99, 103), bar(103, 111, 102, 109)], 0, plan, 10)).toEqual({ kind: "target", r: 2 });
  });

  it("fills a gap-down stop at the open, not the stop", () => {
    expect(simulatePlan([signal, bar(92, 93, 90, 91)], 0, plan, 10)).toEqual({ kind: "stop", r: -1.6 });
  });

  it("marks the position open at the end of the hold", () => {
    expect(simulatePlan([signal, bar(100, 102, 99, 101), bar(101, 103, 100, 102.5)], 0, plan, 2)).toEqual({ kind: "open", r: 0.5 });
  });

  it("skips a buy-stop that never triggers", () => {
    expect(simulatePlan([signal, bar(100, 101.5, 99, 101)], 0, { entry: 102, stop: 97, target: 112 }, 10)).toBeNull();
  });

  it("sells an overnight trade at the next open, ignoring that session's range", () => {
    const overnight = { entry: 100, stop: 95, target: null };
    expect(simulatePlan([signal, bar(102, 103, 90, 91)], 0, overnight, 1, "next-open")).toEqual({ kind: "open", r: 0.4 });
  });

  it("books an overnight gap below the stop at the open", () => {
    expect(simulatePlan([signal, bar(93, 96, 92, 95)], 0, { entry: 100, stop: 95, target: null }, 1, "next-open")).toEqual({ kind: "stop", r: -1.4 });
  });
});

describe("relative strength", () => {
  it("needs ~6 months of bars", () => {
    expect(rsScore(Array.from({ length: 126 }, () => bar(1, 1, 1, 1)))).toBeNaN();
  });

  it("ranks a steady rise above a choppy one with the same return (volatility-adjusted)", () => {
    const path = (wiggle: number) =>
      Array.from({ length: 260 }, (_, i) => {
        const c = 100 * (1 + (0.3 * i) / 259) * (1 + (i % 2 ? wiggle : -wiggle));
        return bar(c, c, c, c, i);
      });
    expect(rsScore(path(0.002))).toBeGreaterThan(rsScore(path(0.02)));
  });

  it("ranks a score as a 1–99 percentile", () => {
    const peers = [1, 2, 3, 4, 5];
    expect(rsPercentile(0, peers)).toBe(1);
    expect(rsPercentile(10, peers)).toBe(99);
    expect(rsPercentile(3.5, peers)).toBe(75);
    expect(rsPercentile(NaN, peers)).toBe(50);
  });
});
