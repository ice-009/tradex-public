import { describe, expect, it } from "vitest";
import { clusteredMean, deflatedSharpes, expectedMaxSharpe, moments, normalCdf, normalQuantile, probabilisticSharpe } from "./gateStats";

describe("Flow gate statistics", () => {
  it("clusters the standard error by day", () => {
    // Two days: day 1 has +1, +1; day 2 has −1, +3. Mean 1; cluster sums of deviations 0 and 0 → se 0.
    expect(clusteredMean([{ cluster: 1, x: 1 }, { cluster: 1, x: 1 }, { cluster: 2, x: -1 }, { cluster: 2, x: 3 }])).toMatchObject({ n: 4, clusters: 2, mean: 1, se: 0, t: null });
    // Days 1: {2, 2}, 2: {0, 0}, 3: {1}: mean 1, sums 2, −2, 0 → se = √(3/2 · 8) / 5 = 0.6928.
    const r = clusteredMean([{ cluster: 1, x: 2 }, { cluster: 1, x: 2 }, { cluster: 2, x: 0 }, { cluster: 2, x: 0 }, { cluster: 3, x: 1 }]);
    expect(r.se).toBeCloseTo(Math.sqrt(12) / 5, 10);
    expect(r.t).toBeCloseTo(5 / Math.sqrt(12), 10);
    expect(clusteredMean([{ cluster: 1, x: 2 }]).t).toBeNull();
    expect(clusteredMean([]).mean).toBeNull();
  });

  it("computes moments with normal-scale skew and kurtosis", () => {
    const m = moments([1, 2, 3, 4])!;
    expect(m.mean).toBe(2.5);
    expect(m.sd).toBeCloseTo(Math.sqrt(5 / 3), 12);
    expect(m.skew).toBeCloseTo(0, 12);
    expect(m.kurt).toBeCloseTo(1.64, 12);
    expect(moments([1])).toBeNull();
  });

  it("has accurate normal tails", () => {
    expect(normalCdf(0)).toBeCloseTo(0.5, 7);
    expect(normalCdf(1.959963985)).toBeCloseTo(0.975, 6);
    expect(normalCdf(-3)).toBeCloseTo(0.0013499, 6);
    for (const p of [0.001, 0.02, 0.3, 0.5, 0.9, 0.999]) expect(normalCdf(normalQuantile(p))).toBeCloseTo(p, 6);
    expect(normalQuantile(0.975)).toBeCloseTo(1.959964, 5);
  });

  it("deflates by the expected maximum of N unskilled Sharpe ratios", () => {
    // E[max] of 1000 standard normals is about 3.24; the approximation lands close.
    expect(expectedMaxSharpe(1, 1000)).toBeCloseTo(3.25, 1);
    expect(expectedMaxSharpe(0.25, 1000)).toBeCloseTo(expectedMaxSharpe(1, 1000) / 2, 10);
    expect(expectedMaxSharpe(1, 1)).toBe(0);
    // At the benchmark the probability is one half; fat tails and negative skew widen the error.
    expect(probabilisticSharpe(0.1, 0.1, 250, 0, 3)).toBeCloseTo(0.5, 7);
    const normal = probabilisticSharpe(0.15, 0, 250, 0, 3)!;
    expect(normal).toBeCloseTo(normalCdf((0.15 * Math.sqrt(249)) / Math.sqrt(1 + 0.5 * 0.0225)), 10);
    expect(probabilisticSharpe(0.15, 0, 250, -1, 8)!).toBeLessThan(normal);
  });

  it("uses every trial's Sharpe for the deflation and skips flat series", () => {
    const a = [0.1, 0.2, -0.1, 0.3, 0.0, 0.2];
    const b = [0.1, -0.2, 0.1, -0.1, 0.0, 0.05];
    const [da, db, flat] = deflatedSharpes([a, b, [0, 0, 0]], 3);
    expect(flat).toBeNull();
    expect(da!.sr0).toBe(db!.sr0);
    expect(da!.sr0).toBeGreaterThan(0);
    expect(da!.dsr!).toBeGreaterThan(db!.dsr!);
  });
});
