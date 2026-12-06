import { describe, expect, it } from "vitest";
import { factorReturn, indexValuation, yearsBefore } from "./indices";

const DAY = 86_400_000;
const d = (iso: string) => Date.parse(`${iso}T00:00:00Z`);

describe("value index tables", () => {
  it("steps back whole calendar years", () => {
    expect(yearsBefore(d("2026-12-02"), 3)).toBe(d("2023-12-02"));
    expect(yearsBefore(d("2024-02-29"), 1)).toBe(d("2023-02-28"));
  });

  it("places today's P/E in its last 10 years", () => {
    const asOf = d("2026-12-02");
    const days = Array.from({ length: 3000 }, (_, i) => asOf - (2999 - i) * 1.5 * DAY);
    const pe = days.map((_, i) => 10 + (i % 20));
    pe[pe.length - 1] = 12;
    const v = indexValuation({ name: "Nifty 50", days, pe, pb: days.map(() => 3), dy: days.map(() => 1.5) }, asOf)!;
    expect(v.pe).toBe(12);
    expect(v.dividendYield).toBeCloseTo(0.015, 12);
    expect(v.percentile).toBeGreaterThan(5);
    expect(v.percentile).toBeLessThan(15);
    expect(v.since).toBeGreaterThanOrEqual(asOf - 3650 * DAY);
    // Stale or thin data says nothing.
    expect(indexValuation({ name: "X", days: days.slice(0, -100), pe, pb: [], dy: [] }, asOf)).toBeNull();
    expect(indexValuation({ name: "X", days: days.slice(-100), pe: pe.slice(-100), pb: [], dy: [] }, asOf)).toBeNull();
  });

  it("annualises returns and leaves out what the history can't reach", () => {
    const start = d("2020-01-01");
    const closes = Array.from({ length: 7 * 365 }, (_, i) => ({ t: start + i * DAY, c: 100 * 1.1 ** (i / 365) }));
    const f = factorReturn("Nifty 500", closes, closes.at(-1)!.t)!;
    expect(f.ret1y).toBeCloseTo(0.1, 2);
    expect(f.ret5y).toBeCloseTo(0.1, 2);
    expect(f.ret10y).toBeNull();
    expect(f.maxDrawdown5y).toBe(0);
    expect(factorReturn("Empty", [], d("2026-01-01"))).toBeNull();
  });
});
