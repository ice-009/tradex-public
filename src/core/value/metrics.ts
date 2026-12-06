import { BALANCE_KEYS, CASH_KEYS, INCOME_KEYS, type Close, type CompanyStatements, type StatementKey, type StatementPeriod } from "./inputs";
import { isNum, mean, median, nansum, num } from "./stats";

// A company's fundamentals as the value screen scores them (issue #105),
// ported from the research run's score.py. Statements are the hub's
// (market-data-hub#65), read point in time: only periods public by the
// screen's day (`availableFrom ≤ asOf`).
//
// The reference's layout is kept: income statements, balance sheets and cash
// flows are three lists, each newest first, taken from the annual periods
// that carry any of their values (a fiscal year may have a balance sheet but
// no income statement in the source). Formulas index them by position, as the
// reference did ("[0]" is the latest year that has that statement).
//
//  - TTM: the sum of the newest 4 quarters, if there are 4, they span about a
//    year (a gap in the quarters means they aren't a year — the reference
//    summed them anyway) and none is missing the value; else the last fiscal
//    year.
//  - EV = market cap + total debt − cash (missing debt or cash count as 0).
//  - EBIT is the hub's `ebit` (Yahoo's EBIT row, missing for banks and some
//    others), else operating income, as the reference read it. Free cash flow
//    is the FCF row, else operating cash flow + capex (capex is negative).
//  - Normalised yields: the mean of up to 4 fiscal years plus TTM.
//  - F-score: the 9 Piotroski signals; M-score: Beneish's 8 variables (null
//    when any input is missing or a ratio divides by zero).
//  - Clean P/E: TTM profit less its unusual items after tax at 25% (Yahoo's
//    "Total Unusual Items" is pre-tax, gains positive), so a one-off gain
//    (an asset sale) doesn't make a stock look cheap. The unusual items' share
//    of pre-tax profit feeds the one_off_profit flag.
//  - Quarterly momentum: the newest quarter's net profit against the quarter
//    a year before it (ends 345–385 days apart), when that one made a profit;
//    acceleration is that growth minus the previous quarter's own YoY growth,
//    clipped to ±1. The surprise is the same change in rupees ÷ market cap —
//    the price-scaled standardised unexpected earnings of the PEAD literature
//    (a seasonal random walk as the expectation), defined for loss-making
//    bases too.
//  - Shareholder yield: the last fiscal year's dividends paid and buybacks
//    (outflows, negative in the source) ÷ market cap.
//  - P/E vs its own history: today's market cap moved back along the
//    adjusted price path to each fiscal year-end, ÷ that year's profit; the
//    median of those against today's P/E. Not measured when the balance
//    sheets' share count moved by more than 5% (a merger, an issue: past
//    market caps would be wrong).
//
// Missing values are NaN here (see stats.ts); the screen turns them into null.

export const FINANCIAL_SECTOR = "Financial Services";
/** Quarters whose newest and oldest ends are further apart than this aren't a year. */
const TTM_MAX_SPAN_DAYS = 300;
const DAY_MS = 86_400_000;
/** The same quarter a year earlier ends 365 ± this many days before. */
const YEAR_AGO_SLACK_DAYS = 20;
/** Tax on unusual items when cleaning profit of them. */
export const UNUSUAL_TAX = 0.25;
/** The quote's dividend yield is used when the hub fetched it within this many days of the screen's day. */
const QUOTE_FRESH_DAYS = 31;

export interface Metrics {
  financial: boolean;
  /** Market cap in rupees, and where the share count came from. */
  marketCap: number;
  sharesSource: "quote" | "quote market cap" | "balance sheet";
  /** TTM net profit (or the last fiscal year's), rupees. */
  netIncomeTtm: number;
  pe: number;
  pb: number;
  ev: number;
  ebitEv: number;
  ebitEvNorm: number;
  earningsYieldNorm: number;
  fcfYield: number;
  dividendYield: number;
  roe3y: number;
  roce: number;
  roce3y: number;
  roceMin: number;
  grossProfitability: number;
  debtEquity: number;
  interestCover: number;
  accruals: number;
  cashConversion: number;
  revenueCagr: number;
  profitCagr: number;
  ttmGrowth: number;
  profitYears: number;
  fscore: number;
  mscore: number;
  peHistory: number;
  peVsHistory: number;
  /** TTM profit ex unusual items (after 25% tax), rupees, and the P/E on it. */
  netIncomeClean: number;
  peClean: number;
  /** TTM unusual items ÷ TTM pre-tax profit (NaN when pre-tax profit ≤ 0). */
  unusualShare: number;
  quarterProfitYoy: number;
  earningsAcceleration: number;
  /** (Newest quarter's profit − the same quarter a year before) ÷ market cap. */
  earningsSurprise: number;
  shareholderYield: number;
  /** Fiscal years with an income statement, and with a ROCE. */
  incomeYears: number;
  roceYears: number;
  fiscalYearEnd: number;
  ttmThrough: number | null;
}

const byEndDesc = (a: StatementPeriod, b: StatementPeriod) => b.end - a.end;
const has = (period: StatementPeriod, keys: readonly StatementKey[]) => keys.some((key) => isNum(period.values[key]));
const value = (period: StatementPeriod | undefined, key: StatementKey) => num(period?.values[key]);
/** EBIT, or operating income when EBIT isn't given. */
const ebitOf = (period: StatementPeriod | undefined) => {
  const ebit = value(period, "ebit");
  return Number.isNaN(ebit) ? value(period, "operatingIncome") : ebit;
};
/** Free cash flow, or operating cash flow + capex (Yahoo's sign: negative) when the source gives no FCF row. */
const freeCashFlow = (period: StatementPeriod) => {
  const fcf = value(period, "freeCashFlow");
  return Number.isNaN(fcf) ? value(period, "operatingCashFlow") + value(period, "capex") : fcf;
};
/** Python's division: NaN when the denominator is 0 (where the reference would have raised and given up). */
const div = (a: number, b: number) => (b === 0 ? NaN : a / b);
/** Python's truthiness of a float: anything but 0 (NaN included). */
const truthy = (x: number) => x !== 0;
const orZero = (x: number) => (Number.isNaN(x) ? 0 : x);

/** The statements public by `asOf`, split as the reference read them. */
export function statementsAsOf(company: CompanyStatements, asOf: number) {
  const annual = company.annual.filter((period) => period.availableFrom <= asOf).sort(byEndDesc);
  return {
    income: annual.filter((period) => has(period, INCOME_KEYS)),
    balance: annual.filter((period) => has(period, BALANCE_KEYS)),
    cash: annual.filter((period) => has(period, CASH_KEYS)),
    quarters: company.quarterly.filter((period) => period.availableFrom <= asOf).sort(byEndDesc),
  };
}

/** TTM sum of the newest 4 quarters (see the file comment); NaN when they can't give one. */
export function ttm(quarters: readonly StatementPeriod[], read: (period: StatementPeriod) => number): number {
  if (quarters.length < 4) return NaN;
  const four = quarters.slice(0, 4);
  if (four[0].end - four[3].end > TTM_MAX_SPAN_DAYS * DAY_MS) return NaN;
  const values = four.map(read);
  return values.some((x) => Number.isNaN(x)) ? NaN : values.reduce((sum, x) => sum + x, 0);
}

/** Last close on or before `day` (closes ascending), NaN when none. */
export function closeOn(closes: readonly Close[], day: number): number {
  let lo = 0;
  let hi = closes.length - 1;
  let found = NaN;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (closes[mid].t <= day) {
      found = closes[mid].c;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return found;
}

/**
 * Shares outstanding: the hub's quote (adjusted closes × today's share count is
 * the market cap on any past day, splits and bonuses included), else its
 * market cap ÷ the close on the day it was fetched, else the newest balance sheet.
 */
export function shareCount(company: CompanyStatements, closes: readonly Close[], balance: readonly StatementPeriod[], quarters: readonly StatementPeriod[]): { shares: number; source: Metrics["sharesSource"] } | null {
  const quote = company.quote;
  if (isNum(quote?.sharesOutstanding) && quote.sharesOutstanding > 0) return { shares: quote.sharesOutstanding, source: "quote" };
  if (isNum(quote?.marketCap) && quote.marketCap > 0 && company.fetchedAt !== null) {
    const close = closeOn(closes, company.fetchedAt);
    if (close > 0) return { shares: quote.marketCap / close, source: "quote market cap" };
  }
  for (const period of [...quarters, ...balance]) {
    const shares = value(period, "sharesOutstanding");
    if (shares > 0) return { shares, source: "balance sheet" };
  }
  return null;
}

/**
 * The company's metrics on `asOf`, from its statements and its adjusted closes
 * (ascending, none after asOf; `price` the last). Null without an income
 * statement, a balance sheet or a share count.
 */
export function companyMetrics(company: CompanyStatements, asOf: number, closes: readonly Close[], price: number): Metrics | null {
  const { income: yrs, balance: byrs, cash: cyrs, quarters } = statementsAsOf(company, asOf);
  if (!yrs.length || !byrs.length || !(price > 0)) return null;
  const count = shareCount(company, closes, byrs, quarters);
  if (!count) return null;
  const mcap = count.shares * price;

  const rev = yrs.map((p) => value(p, "revenue"));
  const ni = yrs.map((p) => value(p, "netIncome"));
  const ebit = yrs.map(ebitOf);
  const unusual = yrs.map((p) => value(p, "unusualItems"));
  const gp = yrs.map((p) => value(p, "grossProfit"));
  const intexp = value(yrs[0], "interestExpense");
  const ta = byrs.map((p) => value(p, "totalAssets"));
  const cl = byrs.map((p) => value(p, "currentLiabilities"));
  const ca = byrs.map((p) => value(p, "currentAssets"));
  const eq = byrs.map((p) => value(p, "equity"));
  const debt = orZero(value(byrs[0], "totalDebt"));
  const cash = orZero(value(byrs[0], "cash"));
  const ltd = byrs.map((p) => value(p, "longTermDebt"));
  const shares = byrs.map((p) => value(p, "sharesOutstanding"));
  const cfo = cyrs.map((p) => value(p, "operatingCashFlow"));
  const fcf = cyrs.map(freeCashFlow);

  // TTM from quarters (fresher than the fiscal year).
  const niTtm = ttm(quarters, (p) => value(p, "netIncome"));
  const ebitTtm = ttm(quarters, ebitOf);
  const unusualTtm = orZero(ttm(quarters, (p) => value(p, "unusualItems")));
  const netIncomeTtm = Number.isNaN(niTtm) ? ni[0] : niTtm;
  const ebitUsed = Number.isNaN(ebitTtm) ? ebit[0] : ebitTtm;
  const unusualUsed = Number.isNaN(ebitTtm) ? orZero(unusual[0]) : unusualTtm;

  // Cycle-normalised profits: the last 4 fiscal years and TTM.
  const niHistory = [...ni.slice(0, 4).filter((x) => !Number.isNaN(x)), ...(Number.isNaN(niTtm) ? [] : [niTtm])];
  const ebitHistory = [
    ...ebit
      .slice(0, 4)
      .map((e, i) => e - orZero(unusual[i]))
      .filter((x) => !Number.isNaN(x)),
    ...(Number.isNaN(ebitTtm) ? [] : [ebitTtm - unusualTtm]),
  ];
  const ev = mcap + debt - cash;

  const roes: number[] = [];
  for (let i = 0; i < Math.min(3, ni.length, eq.length); i += 1) if (eq[i] > 0) roes.push(ni[i] / eq[i]);
  const capitalEmployed = ta.map((t, i) => t - cl[i]);
  const roces: number[] = [];
  for (let i = 0; i < Math.min(4, ebit.length, capitalEmployed.length); i += 1) if (capitalEmployed[i] > 0 && !Number.isNaN(ebit[i])) roces.push(ebit[i] / capitalEmployed[i]);
  const n = Math.min(rev.length, 4);
  const cagr = (series: number[]) => (n >= 3 && series[n - 1] > 0 && series[0] > 0 ? (series[0] / series[n - 1]) ** (1 / (n - 1)) - 1 : NaN);
  const niSum3 = nansum(ni.slice(0, 3));

  const pe = netIncomeTtm > 0 ? mcap / netIncomeTtm : NaN;
  // One-offs: the same span as the TTM profit (4 quarters, else the last fiscal year); a quarter without the row had none.
  const ttmFromQuarters = !Number.isNaN(niTtm);
  const unusualProfit = ttmFromQuarters ? nansum(quarters.slice(0, 4).map((p) => value(p, "unusualItems"))) : orZero(unusual[0]);
  const pretaxTtm = ttmFromQuarters ? ttm(quarters, (p) => value(p, "pretaxIncome")) : value(yrs[0], "pretaxIncome");
  const cleanProfit = netIncomeTtm - (1 - UNUSUAL_TAX) * unusualProfit;
  const momentum = quarterlyMomentum(quarters);
  const history = peHistory(yrs, ni, byrs, closes, mcap, price);

  return {
    financial: company.sector === FINANCIAL_SECTOR,
    marketCap: mcap,
    sharesSource: count.source,
    netIncomeTtm,
    pe,
    pb: eq[0] > 0 ? mcap / eq[0] : NaN,
    ev,
    ebitEv: ev > 0 ? (ebitUsed - unusualUsed) / ev : NaN,
    ebitEvNorm: ev > 0 && ebitHistory.length ? mean(ebitHistory) / ev : NaN,
    earningsYieldNorm: niHistory.length ? mean(niHistory) / mcap : NaN,
    fcfYield: fcf.length ? mean(fcf.slice(0, 3)) / mcap : NaN,
    dividendYield: dividendYield(company, asOf, cyrs, mcap),
    roe3y: roes.length ? mean(roes) : NaN,
    roce: roces.length ? roces[0] : NaN,
    roce3y: roces.length ? mean(roces.slice(0, 3)) : NaN,
    roceMin: roces.length ? Math.min(...roces.slice(0, 4)) : NaN,
    grossProfitability: !Number.isNaN(gp[0]) && truthy(ta[0]) ? gp[0] / ta[0] : NaN,
    debtEquity: eq[0] > 0 ? debt / eq[0] : NaN,
    interestCover: !Number.isNaN(intexp) && intexp !== 0 ? ebit[0] / Math.abs(intexp) : NaN,
    accruals: cfo.length && truthy(ta[0]) ? (ni[0] - cfo[0]) / ta[0] : NaN,
    cashConversion: niSum3 > 0 ? nansum(cfo.slice(0, 3)) / niSum3 : NaN,
    revenueCagr: cagr(rev),
    profitCagr: cagr(ni),
    ttmGrowth: ni[0] > 0 && !Number.isNaN(niTtm) ? niTtm / ni[0] - 1 : NaN,
    profitYears: ni.slice(0, 4).filter((x) => x > 0).length,
    fscore: piotroski(rev, ni, gp, ta, ca, cl, ltd, shares, cfo),
    mscore: beneish(yrs, byrs, rev, ni, gp, ta, ca, cl, ltd, cfo),
    peHistory: history,
    peVsHistory: pe / history,
    netIncomeClean: cleanProfit,
    peClean: cleanProfit > 0 ? mcap / cleanProfit : NaN,
    unusualShare: pretaxTtm > 0 ? unusualProfit / pretaxTtm : NaN,
    quarterProfitYoy: momentum.yoy,
    earningsAcceleration: momentum.acceleration,
    earningsSurprise: momentum.change / mcap,
    shareholderYield: shareholderYield(cyrs[0], mcap),
    incomeYears: yrs.length,
    roceYears: roces.length,
    fiscalYearEnd: yrs[0].end,
    ttmThrough: Number.isNaN(niTtm) ? null : quarters[0].end,
  };
}

/**
 * Trailing dividend yield: the hub's quote when fetched within a month of the
 * screen's day, else the last fiscal year's dividends paid ÷ market cap.
 */
function dividendYield(company: CompanyStatements, asOf: number, cyrs: readonly StatementPeriod[], mcap: number): number {
  const quoteYield = company.quote?.trailingDividendYield;
  if (isNum(quoteYield) && company.fetchedAt !== null && Math.abs(company.fetchedAt - asOf) <= QUOTE_FRESH_DAYS * DAY_MS) return quoteYield;
  const paid = value(cyrs[0], "dividendsPaid");
  return Number.isNaN(paid) ? NaN : Math.abs(paid) / mcap;
}

/** The quarter ending about a year before `quarter` (365 ± 20 days), if any. */
function yearAgo(quarters: readonly StatementPeriod[], quarter: StatementPeriod): StatementPeriod | undefined {
  return quarters.find((p) => Math.abs(quarter.end - p.end - 365 * DAY_MS) <= YEAR_AGO_SLACK_DAYS * DAY_MS);
}

/** YoY growth of a quarter's net profit (NaN unless the year-ago quarter made a profit) and the change in rupees. */
function quarterYoy(quarters: readonly StatementPeriod[], quarter: StatementPeriod | undefined): { growth: number; change: number } {
  const before = quarter && yearAgo(quarters, quarter);
  const now = value(quarter, "netIncome");
  const then = value(before, "netIncome");
  return { growth: then > 0 ? now / then - 1 : NaN, change: now - then };
}

/** The newest quarter's YoY profit growth, its acceleration over the previous quarter's (±1) and the change in rupees (see the file comment). */
export function quarterlyMomentum(quarters: readonly StatementPeriod[]): { yoy: number; acceleration: number; change: number } {
  const latest = quarterYoy(quarters, quarters[0]);
  const previous = quarterYoy(quarters, quarters[1]);
  const acceleration = latest.growth - previous.growth;
  return { yoy: latest.growth, acceleration: Number.isNaN(acceleration) ? NaN : Math.max(-1, Math.min(1, acceleration)), change: latest.change };
}

/** Dividends paid + buybacks (outflows are negative in the source) ÷ market cap; NaN without a cash flow statement. */
function shareholderYield(period: StatementPeriod | undefined, mcap: number): number {
  if (!period) return NaN;
  const outflow = (key: StatementKey) => Math.max(0, -orZero(value(period, key)));
  return (outflow("dividendsPaid") + outflow("buybacks")) / mcap;
}

/** Piotroski's F-score (0–9): needs two income statements, three balance sheets and a cash flow. */
function piotroski(rev: number[], ni: number[], gp: number[], ta: number[], ca: number[], cl: number[], ltd: number[], shares: number[], cfo: number[]): number {
  if (ni.length < 2 || ta.length < 3 || cfo.length < 1) return NaN;
  const roa0 = div(ni[0], ta[1]);
  const roa1 = div(ni[1], ta[2]);
  const leverage = (i: number) => (Number.isNaN(ltd[i]) ? 0 : div(ltd[i], ta[i]));
  const currentRatio = (i: number) => (truthy(cl[i]) ? div(ca[i], cl[i]) : 0);
  const grossMargin = (i: number) => (truthy(rev[i]) ? div(gp[i], rev[i]) : 0);
  const signals = [
    roa0 > 0,
    cfo[0] > 0,
    roa0 > roa1,
    cfo[0] > ni[0],
    leverage(0) <= leverage(1),
    currentRatio(0) > currentRatio(1),
    Number.isNaN(shares[0]) || Number.isNaN(shares[1]) ? true : !(shares[0] > shares[1] * 1.01),
    Number.isNaN(gp[0]) || Number.isNaN(gp[1]) ? false : grossMargin(0) >= grossMargin(1),
    div(rev[0], ta[1]) > div(rev[1], ta[2]),
  ];
  return signals.filter(Boolean).length;
}

/** Beneish's 8-variable M-score; NaN when an input is missing or a ratio divides by zero. */
function beneish(yrs: StatementPeriod[], byrs: StatementPeriod[], rev: number[], ni: number[], gp: number[], ta: number[], ca: number[], cl: number[], ltd: number[], cfo: number[]): number {
  if (yrs.length < 2 || byrs.length < 2 || !cfo.length) return NaN;
  const rec = byrs.slice(0, 2).map((p) => value(p, "receivables"));
  const sga = yrs.slice(0, 2).map((p) => value(p, "sga"));
  const dep = yrs.slice(0, 2).map((p) => value(p, "depreciation"));
  const ppe = byrs.slice(0, 2).map((p) => value(p, "netPpe"));
  const dsri = div(div(rec[0], rev[0]), div(rec[1], rev[1]));
  const gmi = div(div(gp[1], rev[1]), div(gp[0], rev[0]));
  const aqi = div(1 - div(ca[0] + ppe[0], ta[0]), 1 - div(ca[1] + ppe[1], ta[1]));
  const sgi = div(rev[0], rev[1]);
  const depi = div(div(dep[1], dep[1] + ppe[1]), div(dep[0], dep[0] + ppe[0]));
  const sgai = div(div(sga[0], rev[0]), div(sga[1], rev[1]));
  const lvgi = div(div(cl[0] + orZero(ltd[0]), ta[0]), div(cl[1] + orZero(ltd[1]), ta[1]));
  const tata = div(ni[0] - cfo[0], ta[0]);
  const m = -4.84 + 0.92 * dsri + 0.528 * gmi + 0.404 * aqi + 0.892 * sgi + 0.115 * depi - 0.172 * sgai + 4.679 * tata - 0.327 * lvgi;
  return Number.isFinite(m) ? m : NaN;
}

/** Median P/E at past fiscal year-ends (see the file comment); NaN with fewer than 2 or when the share count moved > 5%. */
function peHistory(yrs: StatementPeriod[], ni: number[], byrs: StatementPeriod[], closes: readonly Close[], mcap: number, now: number): number {
  if (!closes.length) return NaN;
  const shares = byrs.map((p) => value(p, "sharesOutstanding")).filter((x) => x > 0);
  if (shares.length >= 2 && Math.max(...shares) / Math.min(...shares) > 1.05) return NaN;
  const first = closes[0].t;
  const pes: number[] = [];
  yrs.forEach((period, i) => {
    if (period.end < first || !(ni[i] > 0)) return;
    const close = closeOn(closes, period.end);
    if (close > 0) pes.push((mcap * close) / now / ni[i]);
  });
  return pes.length >= 2 ? median(pes) : NaN;
}
