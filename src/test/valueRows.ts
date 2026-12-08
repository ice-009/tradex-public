import type { Metrics } from "@/core/value/metrics";
import type { PriceFactors } from "@/core/value/priceFactors";
import type { Candidate } from "@/core/value/scoring";
import type { ValueDip, ValueRow } from "@/core/value/types";

// Builders for the value screen's unit tests: a plausible company, with any
// field overridden.

export function metrics(overrides: Partial<Metrics> = {}): Metrics {
  return {
    financial: false,
    marketCap: 50_000e7,
    sharesSource: "quote",
    netIncomeTtm: 2_500e7,
    pe: 20,
    pb: 3,
    ev: 50_000e7,
    ebitEv: 0.07,
    ebitEvNorm: 0.06,
    earningsYieldNorm: 0.045,
    fcfYield: 0.04,
    dividendYield: 0.02,
    roe3y: 0.18,
    roce: 0.22,
    roce3y: 0.2,
    roceMin: 0.15,
    grossProfitability: 0.3,
    debtEquity: 0.2,
    interestCover: 12,
    accruals: -0.02,
    cashConversion: 1.1,
    revenueCagr: 0.1,
    profitCagr: 0.12,
    ttmGrowth: 0.08,
    profitYears: 4,
    fscore: 6,
    mscore: -2.5,
    peHistory: 25,
    peVsHistory: 0.8,
    netIncomeClean: 2_500e7,
    peClean: 20,
    unusualShare: 0,
    quarterProfitYoy: 0.1,
    earningsAcceleration: 0,
    earningsSurprise: 0.002,
    shareholderYield: 0.02,
    incomeYears: 4,
    roceYears: 4,
    fiscalYearEnd: Date.UTC(2026, 2, 31),
    ttmThrough: Date.UTC(2026, 8, 30),
    ...overrides,
  };
}

export function factors(overrides: Partial<PriceFactors> = {}): PriceFactors {
  return { histDays: 800, last: 100, ret6m: 0.05, ret1y: 0.1, mom12_1: 0.08, ret3y: 0.4, vol1y: 0.25, beta1y: 1, offHigh: -0.1, vs200d: 0.02, maxDrawdown3y: -0.3, residualMomentum: 0.5, spark: [1, 1.1], ...overrides };
}

export function candidate(symbol: string, m: Partial<Metrics> = {}, f: Partial<PriceFactors> = {}, extra: Partial<Candidate> = {}): Candidate {
  const built = metrics(m);
  return { symbol, name: symbol, sector: "Industrials", industry: "Machinery", financial: built.financial, cyclical: false, price: 100, turnover: 10, metrics: built, factors: factors(f), ...extra };
}

export function row(symbol: string, overrides: Partial<ValueRow> = {}): ValueRow {
  return {
    peClean: null,
    quarterProfitYoy: null,
    earningsAcceleration: null,
    shareholderYield: null,
    deliveryPct: null,
    peerCheapness: null,
    peers: [],
    thesis: [],
    risks: [],
    dip: null,
    symbol,
    name: symbol,
    sector: "Industrials",
    industry: "Machinery",
    financial: false,
    cyclical: false,
    price: 100,
    marketCap: 50_000,
    turnover: 10,
    pe: 15,
    pb: 3,
    ebitEv: 0.08,
    ebitEvNorm: 0.07,
    earningsYieldNorm: 0.06,
    fcfYield: 0.05,
    dividendYield: 0.02,
    peVsHistory: 0.9,
    peHistory: 18,
    roce3y: 0.22,
    roceMin: 0.18,
    roe3y: 0.18,
    grossProfitability: 0.3,
    debtEquity: 0.2,
    interestCover: 12,
    accruals: -0.02,
    cashConversion: 1.1,
    fscore: 7,
    mscore: -2.5,
    revenueCagr: 0.1,
    profitCagr: 0.12,
    ttmGrowth: 0.08,
    ret6m: 0.05,
    ret1y: 0.1,
    mom12_1: 0.08,
    residualMomentum: 0.5,
    vol1y: 0.25,
    beta1y: 1,
    offHigh: -0.1,
    vs200d: 0.02,
    maxDrawdown3y: -0.3,
    spark: [1, 1.1],
    scores: { value: 0.6, quality: 0.6, trend: 0.5, growth: 0.5, total: 0.6 },
    strategies: ["magic"],
    flags: [],
    passes: true,
    lists: [],
    fiscalYearEnd: Date.UTC(2026, 2, 31),
    ttmThrough: Date.UTC(2026, 8, 30),
    ...overrides,
  };
}

/** A Dip finder state: at its rising 200-day average, 18% under the high, unless overridden. */
export function dip(overrides: Partial<ValueDip> = {}): ValueDip {
  return {
    state: "at_support",
    offHigh: -0.18,
    trendUp: true,
    daysInDip: 40,
    supports: [{ kind: "ma200", price: 98, distance: 0.0204, touches: 1 }],
    turnedOn: null,
    volumeDryUp: 0.8,
    note: "At its rising 200-day average (₹98, 2.0% below the price) after a 18% pullback; a close under ₹95 breaks it.",
    ...overrides,
  };
}
