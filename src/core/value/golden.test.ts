import { describe, expect, it } from "vitest";
import golden from "@/test/fixtures/valueGolden.json";
import type { Close, CompanyStatements, ValueInput } from "./inputs";
import { companyMetrics, type Metrics } from "./metrics";
import { benchmarkReturns, dailyReturns, PRICE_WINDOW_DAYS, priceFactors, sessionCalendar, type PriceFactors } from "./priceFactors";
import { buildValueScreen } from "./screen";

// The engine against reality: 10 companies' real statements and prices
// (src/test/fixtures/valueGolden.json says how the fixture was made) and the
// numbers the research run computed for them on 2 Dec 2026.
//
//  - Statement metrics and price factors are exact formulas: they must match
//    tightly. The run's market caps were Yahoo's on the fetch day; the
//    engine's are shares × the day's close, so market-cap-based numbers are
//    compared after scaling by the two caps' ratio.
//  - Two departures from the run are intended and checked as such: P/E vs
//    history is measured when an old fiscal year has no profit figure (the
//    run's median of a list holding NaN came out NaN), and the financials'
//    Trend uses distance from the high too (docs/value-screen.md).
//  - Percentile scores are only comparable on the full market (~1,100
//    companies); here we check ordering properties instead. The full-market
//    comparison is in the PR (rank correlation 0.99 with the run's totals).

type Expected = Record<string, number | null>;
const DAY_MS = 86_400_000;
const g = golden as unknown as {
  asOf: number;
  liquidity: ValueInput["liquidity"];
  companies: CompanyStatements[];
  days: number[];
  closes: Record<string, Array<number | null>>;
  benchmark: Array<number | null>;
  restructured: string[];
  expected: Record<string, Expected & { is_fin: boolean; flags: string; picked_by: string }>;
};

const toCloses = (values: Array<number | null>): Close[] => values.flatMap((c, i) => (c === null ? [] : [{ t: g.days[i], c }]));
const closes = new Map(Object.entries(g.closes).map(([symbol, values]) => [symbol, toCloses(values)]));
const benchmark = toCloses(g.benchmark);
const input: ValueInput = { asOf: g.asOf, liquidity: g.liquidity, companies: g.companies, closes, benchmark, restructured: new Set(g.restructured), indexValuations: [], factorCloses: [] };

const calendar = sessionCalendar([benchmark, ...closes.values()], g.asOf - PRICE_WINDOW_DAYS * DAY_MS, g.asOf);
const market = benchmarkReturns(benchmark, calendar);
const measured = new Map<string, { metrics: Metrics; factors: PriceFactors }>();
for (const company of g.companies) {
  const series = closes.get(company.symbol)!;
  const last = series.at(-1)!.c;
  measured.set(company.symbol, { metrics: companyMetrics(company, g.asOf, series, last)!, factors: priceFactors(dailyReturns(series, calendar), market, last)! });
}

/** Close within a relative tolerance (and a small absolute one for values near 0). */
function near(actual: number, expected: number | null, rel = 1e-3, abs = 1e-6) {
  if (expected === null) return expect(Number.isFinite(actual) ? actual : null).toBeNull();
  expect(Math.abs(actual - expected)).toBeLessThanOrEqual(Math.max(rel * Math.abs(expected), abs));
}

describe("value engine vs the 6 Dec 2026 research run (10 real companies)", () => {
  it.each(Object.keys(g.expected))("%s: statement metrics", (symbol) => {
    const { metrics: m } = measured.get(symbol)!;
    const e = g.expected[symbol];
    const cap = m.marketCap / 1e7;
    // Yahoo's cap (the run's) and the engine's agree within a few percent; the ratio rescales the yields.
    expect(cap / e.mcap_cr!).toBeGreaterThan(0.9);
    expect(cap / e.mcap_cr!).toBeLessThan(1.1);
    const scale = e.mcap_cr! / cap;
    const evScale = e.ev_cr! / (cap + e.ev_cr! - e.mcap_cr!);
    near(m.pe, e.pe === null ? null : e.pe / scale);
    near(m.pb, e.pb === null ? null : e.pb / scale);
    if (!e.is_fin) {
      near(m.ebitEv, e.ebit_ev === null ? null : e.ebit_ev * evScale);
      near(m.ebitEvNorm, e.ebit_ev_norm === null ? null : e.ebit_ev_norm * evScale);
    }
    near(m.earningsYieldNorm, e.ey_norm === null ? null : e.ey_norm * scale);
    near(m.fcfYield, e.fcf_yield === null ? null : e.fcf_yield * scale);
    for (const [mine, theirs] of [
      ["roe3y", "roe_3y"],
      ["roce3y", "roce_3y"],
      ["roceMin", "roce_min"],
      ["grossProfitability", "gpa"],
      ["debtEquity", "de"],
      ["accruals", "accruals"],
      ["cashConversion", "cfo_ni_3y"],
      ["revenueCagr", "rev_cagr"],
      ["profitCagr", "ni_cagr"],
      ["ttmGrowth", "ttm_growth"],
      ["profitYears", "profit_years"],
      ["fscore", "fscore"],
      ["mscore", "mscore"],
    ] as const)
      near(m[mine], e[theirs]);
    // The run's 99 meant "no interest expense"; the engine says null.
    if (e.int_cover !== 99) near(m.interestCover, e.int_cover);
    else expect(Number.isNaN(m.interestCover)).toBe(true);
    if (e.pe_hist_median !== null) {
      near(m.peHistory, e.pe_hist_median / scale);
      near(m.peVsHistory, e.pe_vs_hist);
    }
  });

  it("measures P/E vs history where the run lost it to a fiscal year with no profit figure", () => {
    const lost = Object.keys(g.expected).filter((symbol) => g.expected[symbol].pe_hist_median === null && Number.isFinite(measured.get(symbol)!.metrics.peHistory));
    expect(lost.length).toBeGreaterThan(0);
    for (const symbol of lost) {
      // The source lists that fiscal year (its balance sheet) without a profit figure.
      const company = g.companies.find((c) => c.symbol === symbol)!;
      expect(company.annual.some((period) => period.values.netIncome === undefined)).toBe(true);
      expect(measured.get(symbol)!.metrics.peVsHistory).toBeGreaterThan(0);
    }
  });

  it.each(Object.keys(g.expected))("%s: price factors", (symbol) => {
    const { factors: f } = measured.get(symbol)!;
    const e = g.expected[symbol];
    for (const [mine, theirs] of [
      ["ret6m", "ret_6m"],
      ["ret1y", "ret_1y"],
      ["mom12_1", "mom_12_1"],
      ["vol1y", "vol_1y"],
      ["beta1y", "beta_1y"],
      ["offHigh", "pct_off_52w_high"],
      ["vs200d", "above_200dma"],
      ["maxDrawdown3y", "max_dd_3y"],
      ["residualMomentum", "resid_mom"],
    ] as const)
      near(f[mine], e[theirs], 1e-3, 1e-4);
  });

  it("builds a screen from them: flags as the run raised them, ordering as the run ranked them", () => {
    const screen = buildValueScreen(input);
    expect(screen.asOf).toBe(g.asOf);
    expect(screen.rows.map((row) => row.symbol).sort()).toEqual(Object.keys(g.expected).sort());
    for (const row of screen.rows) {
      const e = g.expected[row.symbol];
      expect(row.financial).toBe(e.is_fin);
      // The excluding flags don't depend on the rest of the market (accruals' decile does).
      const excluding = (list: readonly string[]) => list.filter((flag) => ["loss", "levered", "weak_fscore", "cash_conv", "falling_knife", "restructured"].includes(flag)).sort();
      expect(excluding(row.flags)).toEqual(excluding(e.flags.split(",").filter(Boolean)));
      expect(row.spark[0]).toBe(1);
      expect(row.spark.length).toBe(51);
    }
    // Among the non-financials, the composite puts the run's best above its worst.
    const nonFin = screen.rows.filter((row) => !row.financial && row.scores.total !== null);
    const byRun = [...nonFin].sort((a, b) => g.expected[b.symbol].SCORE! - g.expected[a.symbol].SCORE!);
    const position = (symbol: string) => nonFin.findIndex((row) => row.symbol === symbol);
    expect(position(byRun[0].symbol)).toBeLessThan(position(byRun.at(-1)!.symbol));
    // Value ordering: the cheapest by the run's Value score is in the cheaper half here.
    const byValue = [...nonFin].sort((a, b) => b.scores.value! - a.scores.value!);
    const runCheapest = [...nonFin].sort((a, b) => g.expected[b.symbol].VALUE! - g.expected[a.symbol].VALUE!)[0].symbol;
    expect(byValue.findIndex((row) => row.symbol === runCheapest)).toBeLessThan(nonFin.length / 2);
  });
});
