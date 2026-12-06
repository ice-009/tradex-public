import { describe, expect, it } from "vitest";
import { companyHistory, monthEnds, peHistory } from "./company";
import type { CompanyStatements, StatementPeriod } from "./inputs";

const DAY = 86_400_000;
const CR = 1e7;
const d = (iso: string) => Date.parse(`${iso}T00:00:00Z`);
const period = (end: string, lag: number, values: StatementPeriod["values"], estimated = false): StatementPeriod => ({ end: d(end), availableFrom: d(end) + lag * DAY, estimated, values });

// 1 cr shares; profit 100 cr in FY25, 200 cr in FY26 (public 30 May 2026); price ₹2,000 throughout.
const company: CompanyStatements = {
  symbol: "TEST",
  name: "Test",
  sector: "Industrials",
  industry: "Machinery",
  fetchedAt: d("2026-12-01"),
  quote: { marketCap: null, trailingDividendYield: null, sharesOutstanding: 1e7 },
  annual: [
    period("2026-03-31", 60, { revenue: 1000 * CR, ebit: 300 * CR, netIncome: 200 * CR, totalAssets: 2000 * CR, currentLiabilities: 500 * CR, equity: 1000 * CR, operatingCashFlow: 250 * CR, capex: -50 * CR, dividendsPaid: -40 * CR }),
    period("2025-03-31", 60, { revenue: 900 * CR, operatingIncome: 150 * CR, netIncome: 100 * CR, equity: 800 * CR, freeCashFlow: 90 * CR }, true),
  ],
  quarterly: [period("2026-09-30", 45, { revenue: 260 * CR, netIncome: 55 * CR, ebit: 80 * CR })],
};
const closes = Array.from({ length: 1000 }, (_, i) => ({ t: d("2024-06-03") + i * DAY, c: 2000 })).filter((close) => close.t <= d("2026-12-02"));

describe("value company history", () => {
  it("takes the last close of each month", () => {
    const ends = monthEnds(closes, d("2026-12-02"));
    expect(ends.at(-1)!.t).toBe(d("2026-12-02"));
    expect(ends.at(-2)!.t).toBe(d("2026-11-30"));
    expect(ends.length).toBe(31);
  });

  it("prices each month on the profit public by then", () => {
    const pes = new Map(peHistory(company, closes, d("2026-12-02")).map((point) => [point.t, point.pe]));
    // FY25 public from 30 May 2025: before it, no profit is known.
    expect(pes.get(d("2025-04-30"))).toBeNull();
    expect(pes.get(d("2025-06-30"))).toBe(20);
    expect(pes.get(d("2026-06-30"))).toBe(10);
  });

  it("reports fiscal years and quarters in crore, oldest first, with ROCE and ROE", () => {
    const history = companyHistory(company, closes, d("2026-12-02"));
    expect(history.annual.map((year) => year.end)).toEqual([d("2025-03-31"), d("2026-03-31")]);
    expect(history.annual[1]).toMatchObject({ revenue: 1000, ebit: 300, netIncome: 200, freeCashFlow: 200, roce: 0.2, roe: 0.2, dividendsPaid: -40, estimated: false });
    expect(history.annual[0]).toMatchObject({ ebit: 150, freeCashFlow: 90, roce: null, estimated: true });
    expect(history.quarterly).toEqual([{ end: d("2026-09-30"), availableFrom: d("2026-11-14"), estimated: false, revenue: 260, netIncome: 55, ebit: 80 }]);
    // As of a day before FY26 was public, only FY25 shows.
    expect(companyHistory(company, closes, d("2026-05-01")).annual.map((year) => year.end)).toEqual([d("2025-03-31")]);
  });
});
