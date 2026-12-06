import { describe, expect, it } from "vitest";
import { benchmarkReturns, dailyReturns, maxDrawdown, MIN_HISTORY, priceFactors, pricePath, residualMomentum, sessionCalendar, sparkline } from "./priceFactors";

const DAY = 86_400_000;
const days = (count: number, start = Date.UTC(2023, 0, 2)) => Array.from({ length: count }, (_, i) => start + i * DAY);

describe("value price factors", () => {
  it("builds one calendar from every series in the window", () => {
    expect(
      sessionCalendar(
        [
          [
            { t: 1, c: 1 },
            { t: 3, c: 1 },
          ],
          [
            { t: 2, c: 1 },
            { t: 9, c: 1 },
          ],
        ],
        2,
        5,
      ),
    ).toEqual([2, 3]);
  });

  it("measures returns between a stock's own closes; a gap is NaN, an unexplained 60% move dropped", () => {
    const calendar = [1, 2, 3, 4, 5];
    const returns = dailyReturns(
      [
        { t: 1, c: 100 },
        { t: 2, c: 110 },
        { t: 4, c: 121 },
        { t: 5, c: 250 },
      ],
      calendar,
    );
    expect(returns[0]).toBeNaN();
    expect(returns[1]).toBeCloseTo(0.1, 12);
    expect(returns[2]).toBeNaN();
    expect(returns[3]).toBeCloseTo(0.1, 12);
    expect(returns[4]).toBeNaN();
  });

  it("carries the benchmark across a missing day as no move", () => {
    const r = benchmarkReturns(
      [
        { t: 1, c: 100 },
        { t: 3, c: 110 },
      ],
      [1, 2, 3],
    );
    expect(r[0]).toBeNaN();
    expect(r[1]).toBe(0);
    expect(r[2]).toBeCloseTo(0.1, 12);
  });

  it("paths, drawdowns and sparklines", () => {
    expect(pricePath([0.1, NaN, -0.5])).toEqual([1.1, 1.1, 0.55]);
    expect(maxDrawdown([1, 2, 1, 3, 1.5])).toBe(-0.5);
    const spark = sparkline(new Array(300).fill(0.001));
    expect(spark).toHaveLength(51);
    expect(spark[0]).toBe(1);
    expect(spark.at(-1)).toBeCloseTo(1.001 ** 250, 10);
  });

  it("needs a year of returns", () => {
    expect(priceFactors(new Array(MIN_HISTORY - 1).fill(0.001), new Array(MIN_HISTORY - 1).fill(0.001), 100)).toBeNull();
  });

  it("measures a steady riser against a flat market", () => {
    const n = 820;
    const calendar = days(n);
    const closes = calendar.map((t, i) => ({ t, c: 100 * 1.001 ** i }));
    const returns = dailyReturns(closes, calendar);
    const market = new Array(n).fill(0);
    market[0] = NaN;
    const f = priceFactors(returns, market, closes.at(-1)!.c)!;
    expect(f.histDays).toBe(n - 1);
    expect(f.ret1y).toBeCloseTo(1.001 ** 252 - 1, 10);
    expect(f.mom12_1).toBeCloseTo(1.001 ** 231 - 1, 10);
    expect(f.ret3y).toBeCloseTo(1.001 ** 756 - 1, 10);
    expect(f.offHigh).toBeCloseTo(0, 12);
    expect(f.vs200d).toBeGreaterThan(0);
    expect(f.maxDrawdown3y).toBe(0);
    expect(f.vol1y).toBeCloseTo(0, 10);
    // A flat market has no variance: beta can't be measured.
    expect(f.beta1y).toBeNaN();
  });

  it("measures beta and residual momentum against a moving market", () => {
    const n = 820;
    const market = Array.from({ length: n }, (_, i) => (i === 0 ? NaN : 0.01 * Math.sin(i / 3)));
    const stock = market.map((m, i) => (i === 0 ? NaN : 1.5 * m + (i > n - 280 && i < n - 21 ? 0.002 : 0) + 0.003 * Math.cos(i * 1.7)));
    const f = priceFactors(stock, market, 100)!;
    expect(f.beta1y).toBeGreaterThan(1.3);
    expect(f.beta1y).toBeLessThan(1.7);
    // Its outperformance in the formation months shows as positive residual momentum.
    expect(f.residualMomentum).toBeGreaterThan(0);
    expect(residualMomentum(stock.slice(0, 200), market.slice(0, 200))).toBeNaN();
  });

  it("needs 80% of a window's sessions for its return", () => {
    const n = 300;
    const returns = Array.from({ length: n }, (_, i) => (i > n - 40 ? NaN : 0.001));
    const f = priceFactors(returns, new Array(n).fill(0.0005), 100)!;
    expect(f.ret6m).toBeNaN();
    expect(f.ret1y).toBeCloseTo(1.001 ** 213 - 1, 10);
  });
});
