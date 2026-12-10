import { describe, expect, it } from "vitest";
import { gradeTone, pctFrom, planBar, regimeTone, scanPill, scoreFill, stackDots, stackHeight, sweepLabel, verdictMark } from "./exploreModel";

describe("planBar", () => {
  it("splits one bar into risk and reward", () => {
    const bar = planBar({ entry: 100, stop: 95, target: 115 })!;
    expect(bar.risk).toBeCloseTo(0.25);
    expect(bar.reward).toBeCloseTo(0.75);
    expect(bar.rr).toBeCloseTo(3);
  });
  it("draws risk only for a trailing exit", () => {
    expect(planBar({ entry: 100, stop: 95, target: null })).toEqual({ risk: 1, reward: 0, rr: null });
  });
  it("refuses a stop at or above the entry", () => {
    expect(planBar({ entry: 100, stop: 100, target: 110 })).toBeNull();
    expect(planBar({ entry: 100, stop: Number.NaN, target: 110 })).toBeNull();
  });
});

describe("tones and labels", () => {
  it("maps grades, regimes, verdicts and scan states", () => {
    expect(gradeTone("good")).toBe("pos");
    expect(gradeTone("flat")).toBe("warn");
    expect(gradeTone("bad")).toBe("neg");
    expect(regimeTone("healthy")).toBe("pos");
    expect(regimeTone("caution")).toBe("warn");
    expect(regimeTone("risk-off")).toBe("neg");
    expect(verdictMark("any").tone).toBe("pos");
    expect(verdictMark("none").mark).toBe("✕");
    expect(verdictMark("few").tone).toBe("neutral");
    expect(scanPill("live")).toEqual({ label: "Live", tone: "pos" });
    expect(scanPill("closed").tone).toBe("info");
    expect(scanPill("error").tone).toBe("neg");
  });
  it("clamps the score fill", () => {
    expect(scoreFill(85)).toBeCloseTo(0.85);
    expect(scoreFill(140)).toBe(1);
    expect(scoreFill(-3)).toBe(0);
    expect(scoreFill(Number.NaN)).toBe(0);
  });
  it("formats sweeps and percentages", () => {
    expect(sweepLabel(48_000)).toBe("48 s");
    expect(sweepLabel(125_000)).toBe("2 m 5 s");
    expect(pctFrom(95, 100)).toBe("−5.0%");
    expect(pctFrom(114.3, 100)).toBe("+14.3%");
    expect(pctFrom(1, 0)).toBe("");
  });
});

describe("stackDots", () => {
  it("places dots on a shared scale and stacks equal values in rank order", () => {
    const dots = stackDots(
      [
        { key: "A", value: 15 },
        { key: "B", value: 10 },
        { key: "C", value: 15 },
        { key: "D", value: 99 },
      ],
      15,
    );
    expect(dots.map((dot) => [dot.key, dot.x, dot.level])).toEqual([
      ["A", 1, 0],
      ["B", 10 / 15, 0],
      ["C", 1, 1],
      ["D", 1, 2],
    ]);
    expect(stackHeight(dots)).toBe(3);
    expect(stackHeight([])).toBe(0);
  });
  it("puts everything at zero on an empty scale", () => {
    expect(stackDots([{ key: "A", value: 3 }], 0)).toEqual([{ key: "A", x: 0, level: 0 }]);
  });
});
