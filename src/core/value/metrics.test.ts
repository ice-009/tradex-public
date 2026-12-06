import { describe, expect, it } from "vitest";
import type { CompanyStatements, StatementPeriod, StatementValues } from "./inputs";
import { closeOn, companyMetrics, statementsAsOf, ttm } from "./metrics";

// Statement metrics on a hand-built company whose numbers are easy to check.

const DAY = 86_400_000;
const d = (iso: string) => Date.parse(`${iso}T00:00:00Z`);
const year = (end: string, values: StatementValues): StatementPeriod => ({ end: d(end), availableFrom: d(end) + 60 * DAY, values });
const quarter = (end: string, values: StatementValues): StatementPeriod => ({ end: d(end), availableFrom: d(end) + 45 * DAY, values });
const CR = 1e7;

/** Revenue 1000/900/800/700 cr, profit 100/90/80/70, EBIT 150/…, 1 cr shares. */
function company(overrides: Partial<CompanyStatements> = {}): CompanyStatements {
  const fy = (y: number, k: number) =>
    year(`${y}-03-31`, {
      revenue: (700 + 100 * k) * CR,
      grossProfit: (350 + 50 * k) * CR,
      ebit: (105 + 15 * k) * CR,
      unusualItems: 0,
      netIncome: (70 + 10 * k) * CR,
      interestExpense: 10 * CR,
      sga: 100 * CR,
      depreciation: 20 * CR,
      totalAssets: (1000 + 100 * k) * CR,
      currentAssets: 400 * CR,
      currentLiabilities: 200 * CR,
      equity: (600 + 50 * k) * CR,
      totalDebt: 100 * CR,
      longTermDebt: 80 * CR,
      cash: 50 * CR,
      receivables: 100 * CR,
      netPpe: 300 * CR,
      sharesOutstanding: 1e7,
      operatingCashFlow: (90 + 10 * k) * CR,
      freeCashFlow: (60 + 10 * k) * CR,
      dividendsPaid: -20 * CR,
    });
  return {
    symbol: "TEST",
    name: "Test Ltd",
    sector: "Industrials",
    industry: "Machinery",
    fetchedAt: d("2026-12-01"),
    quote: { marketCap: null, trailingDividendYield: 0.02, sharesOutstanding: 1e7 },
    annual: [fy(2026, 3), fy(2025, 2), fy(2024, 1), fy(2023, 0)],
    quarterly: [quarter("2026-09-30", { netIncome: 30 * CR, ebit: 45 * CR }), quarter("2026-06-30", { netIncome: 28 * CR, ebit: 42 * CR }), quarter("2026-03-31", { netIncome: 26 * CR, ebit: 39 * CR }), quarter("2025-12-31", { netIncome: 26 * CR, ebit: 39 * CR })],
    ...overrides,
  };
}

const AS_OF = d("2026-12-02");
/** ₹1,000 a share on every fiscal year-end and today: market cap ₹1,000 cr. */
const closes = [d("2022-03-31"), d("2023-03-31"), d("2024-03-31"), d("2025-03-31"), d("2026-03-31"), AS_OF].map((t) => ({ t, c: 1000 }));

describe("value metrics", () => {
  it("reads only statements public by the day", () => {
    const early = statementsAsOf(company(), d("2026-05-01"));
    expect(early.income.map((p) => p.end)).toEqual([d("2025-03-31"), d("2024-03-31"), d("2023-03-31")]);
    expect(early.quarters.map((p) => p.end)).toEqual([d("2025-12-31")]);
  });

  it("sums the last 4 quarters only when they are a year", () => {
    const { quarters } = statementsAsOf(company(), AS_OF);
    expect(ttm(quarters, (p) => p.values.netIncome ?? NaN)).toBe(110 * CR);
    const gap = [quarters[0], quarters[1], quarters[2], { ...quarters[3], end: d("2025-06-30") }];
    expect(ttm(gap, (p) => p.values.netIncome ?? NaN)).toBeNaN();
    expect(ttm(quarters.slice(0, 3), () => 1)).toBeNaN();
  });

  it("computes valuation, quality and growth", () => {
    const m = companyMetrics(company(), AS_OF, closes, 1000)!;
    expect(m.marketCap).toBe(1000 * CR);
    expect(m.sharesSource).toBe("quote");
    expect(m.netIncomeTtm).toBe(110 * CR);
    expect(m.pe).toBeCloseTo(1000 / 110, 10);
    expect(m.pb).toBeCloseTo(1000 / 750, 10);
    expect(m.ev).toBe(1050 * CR);
    expect(m.ebitEv).toBeCloseTo(165 / 1050, 10);
    // EBIT: 150, 135, 120, 105 and TTM 165 → mean 135.
    expect(m.ebitEvNorm).toBeCloseTo(135 / 1050, 10);
    expect(m.earningsYieldNorm).toBeCloseTo(90 / 1000, 10);
    expect(m.fcfYield).toBeCloseTo(80 / 1000, 10);
    expect(m.dividendYield).toBe(0.02);
    expect(m.roe3y).toBeCloseTo((100 / 750 + 90 / 700 + 80 / 650) / 3, 10);
    expect(m.roce).toBeCloseTo(150 / 1100, 10);
    expect(m.roceMin).toBeCloseTo(105 / 800, 10);
    expect(m.grossProfitability).toBeCloseTo(500 / 1300, 10);
    expect(m.debtEquity).toBeCloseTo(100 / 750, 10);
    expect(m.interestCover).toBe(15);
    expect(m.accruals).toBeCloseTo((100 - 120) / 1300, 10);
    expect(m.cashConversion).toBeCloseTo((120 + 110 + 100) / (100 + 90 + 80), 10);
    expect(m.revenueCagr).toBeCloseTo((1000 / 700) ** (1 / 3) - 1, 10);
    expect(m.profitCagr).toBeCloseTo((100 / 70) ** (1 / 3) - 1, 10);
    expect(m.ttmGrowth).toBeCloseTo(0.1, 10);
    expect(m.profitYears).toBe(4);
    expect(m.fscore).toBeGreaterThanOrEqual(5);
    expect(Number.isFinite(m.mscore)).toBe(true);
    // Same price every year-end: past P/Es were 1000/100 … 1000/70; median of 4.
    expect(m.peHistory).toBeCloseTo((1000 / 90 + 1000 / 80) / 2, 10);
    expect(m.peVsHistory).toBeCloseTo(1000 / 110 / m.peHistory, 10);
    expect(m.fiscalYearEnd).toBe(d("2026-03-31"));
    expect(m.ttmThrough).toBe(d("2026-09-30"));
    expect(m.financial).toBe(false);
  });

  it("falls back to the fiscal year without 4 quarters, and skips P/E history after a share issue", () => {
    const base = company();
    const issued = { ...base, quarterly: [], annual: base.annual.map((p, i) => ({ ...p, values: { ...p.values, sharesOutstanding: i === 0 ? 1.2e7 : 1e7 } })) };
    const m = companyMetrics(issued, AS_OF, closes, 1000)!;
    expect(m.netIncomeTtm).toBe(100 * CR);
    expect(m.ttmThrough).toBeNull();
    expect(m.ttmGrowth).toBeNaN();
    expect(m.peHistory).toBeNaN();
  });

  it("finds a share count without a quote, and a dividend yield from cash flows when the quote is old", () => {
    const noQuote = companyMetrics(company({ quote: { marketCap: 2000 * CR, trailingDividendYield: null, sharesOutstanding: null } }), AS_OF, closes, 1000)!;
    expect(noQuote.sharesSource).toBe("quote market cap");
    expect(noQuote.marketCap).toBe(2000 * CR);
    const balance = companyMetrics(company({ quote: null }), AS_OF, closes, 1000)!;
    expect(balance.sharesSource).toBe("balance sheet");
    const old = companyMetrics(company({ fetchedAt: d("2027-06-01") }), AS_OF, closes, 1000)!;
    expect(old.dividendYield).toBeCloseTo(20 / 1000, 10);
  });

  it("takes EBIT from operating income and FCF from cash flow + capex when the rows are missing", () => {
    const base = company();
    const bank = {
      ...base,
      quarterly: [],
      annual: base.annual.map((p) => ({ ...p, values: { ...p.values, ebit: null, operatingIncome: p.values.ebit, freeCashFlow: undefined, capex: -30 * CR } })),
    };
    const m = companyMetrics(bank, AS_OF, closes, 1000)!;
    expect(m.ebitEv).toBeCloseTo(150 / 1050, 10);
    // OCF 120, 110, 100 minus capex 30 each.
    expect(m.fcfYield).toBeCloseTo(80 / 1000, 10);
  });

  it("gives up without statements, and marks financials", () => {
    expect(companyMetrics(company({ annual: [] }), AS_OF, closes, 1000)).toBeNull();
    expect(companyMetrics(company(), AS_OF, closes, 0)).toBeNull();
    expect(companyMetrics(company({ sector: "Financial Services" }), AS_OF, closes, 1000)!.financial).toBe(true);
  });

  it("finds the last close on or before a day", () => {
    expect(closeOn(closes, d("2024-06-01"))).toBe(1000);
    expect(closeOn(closes, d("2020-01-01"))).toBeNaN();
  });
});
