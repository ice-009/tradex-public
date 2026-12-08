import { buildDip } from "./dip";
import { factorReturn, indexValuation, VALUATION_INDICES } from "./indices";
import type { Close, ValueInput } from "./inputs";
import { buildLists, markLists } from "./lists";
import { companyMetrics } from "./metrics";
import { riskLines, thesisLines, type NarrativeContext } from "./narrative";
import { meanDelivery, peerCheapness, peerLists, peerScope } from "./peers";
import { BUCKETS, buildProfiles, chooseHoldings } from "./portfolio";
import { benchmarkReturns, dailyReturns, MIN_HISTORY, PRICE_WINDOW_DAYS, priceFactors, sessionCalendar } from "./priceFactors";
import { CYCLICAL_INDUSTRIES, flagCandidates, passesFlags, scoreFinancials, scoreNonFinancials, scoresAt, type Candidate, type RawScores } from "./scoring";
import { nullable } from "./stats";
import { pickStrategies } from "./strategies";
import { buildThemes } from "./themes";
import type { ValueProfile, ValueRow, ValueScreen } from "./types";

// The value screen (issue #105), end to end: from the hub's statements,
// liquidity list and adjusted closes to rows, shortlists, the model portfolio
// and the Market tab. Pure: the service (src/server/services/valueScreen.ts)
// reads the data, this computes. docs/value-screen.md has the rules; each
// step's module says how it follows (or, where noted, departs from) the
// research run's Python.
//
// Each row also carries its Dip finder state (dip.ts, issue #113), from the
// stock's own bars in the price window.
//
// Universe: the liquidity list's stocks with ≥ ₹1 cr traded a day; of those,
// the ones with statements, a year of returns in the 3.3-year price window,
// and a market cap of at least ₹1,000 cr are scored.

const DAY_MS = 86_400_000;
export const MIN_TURNOVER_CR = 1;
export const MIN_MARKET_CAP_CR = 1_000;
const CRORE = 1e7;

/** Closes up to `day` (ascending input). */
function through(closes: readonly Close[], day: number): readonly Close[] {
  let end = closes.length;
  while (end > 0 && closes[end - 1].t > day) end -= 1;
  return end === closes.length ? closes : closes.slice(0, end);
}

/** Closes after `day` (ascending input): the dip reads the price window's bars only. */
function sinceDay(closes: readonly Close[], day: number): readonly Close[] {
  let start = 0;
  while (start < closes.length && closes[start].t <= day) start += 1;
  return start ? closes.slice(start) : closes;
}

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

export function buildValueScreen(input: ValueInput): ValueScreen {
  const notes = [...(input.notes ?? [])];
  const benchmark = through(input.benchmark, input.asOf);
  // The screen's session: the benchmark's last close by then (the day asked when there is none).
  const session = benchmark.at(-1)?.t ?? input.asOf;
  const from = session - PRICE_WINDOW_DAYS * DAY_MS;

  const universe = input.liquidity.filter((row) => row.sessions >= MIN_HISTORY);
  const liquid = new Map(universe.filter((row) => row.turnoverCr >= MIN_TURNOVER_CR).map((row) => [row.symbol, row]));
  const companies = input.companies.filter((company) => liquid.has(company.symbol));
  const closesOf = new Map(companies.map((company) => [company.symbol, through(input.closes.get(company.symbol) ?? [], session)]));
  const calendar = sessionCalendar([benchmark, ...closesOf.values()], from, session);
  const market = benchmarkReturns(benchmark, calendar);
  const returns = new Map<string, number[]>();

  const candidates: Candidate[] = [];
  const delivery: number[] = [];
  let oneDayDelivery = 0;
  let noBars = 0;
  let annualTtm = 0;
  let balanceShares = 0;
  for (const company of companies) {
    const closes = closesOf.get(company.symbol)!;
    if (!closes.length) {
      noBars += 1;
      continue;
    }
    const series = dailyReturns(closes, calendar);
    const last = closes.at(-1)!.c;
    const factors = priceFactors(series, market, last);
    if (!factors) continue;
    const metrics = companyMetrics(company, session, closes, last);
    if (!metrics || metrics.marketCap / CRORE < MIN_MARKET_CAP_CR) continue;
    if (metrics.ttmThrough === null) annualTtm += 1;
    if (metrics.sharesSource === "balance sheet") balanceShares += 1;
    returns.set(company.symbol, series);
    const liquidity = liquid.get(company.symbol)!;
    const meanDelivered = meanDelivery(closes);
    if (Number.isNaN(meanDelivered) && liquidity.delivPct !== null) oneDayDelivery += 1;
    delivery.push(Number.isNaN(meanDelivered) ? (liquidity.delivPct ?? NaN) / 100 : meanDelivered);
    candidates.push({
      symbol: company.symbol,
      name: company.name || company.symbol,
      sector: company.sector,
      industry: company.industry,
      financial: metrics.financial,
      cyclical: CYCLICAL_INDUSTRIES.has(company.industry),
      price: liquidity.close > 0 ? liquidity.close : last,
      turnover: liquidity.turnoverCr,
      metrics,
      factors,
    });
  }

  const flags = flagCandidates(candidates, input.restructured);
  const passes = flags.map(passesFlags);
  const nonFin = candidates.map((c, i) => ({ c, i })).filter(({ c }) => !c.financial);
  const fin = candidates.map((c, i) => ({ c, i })).filter(({ c }) => c.financial);
  const nonFinScores = scoreNonFinancials(nonFin.map(({ c }) => c));
  const finScores = scoreFinancials(fin.map(({ c }) => c));
  const strategies = pickStrategies(
    nonFin.map(({ c }) => c),
    nonFin.map(({ i }) => passes[i]),
    nonFinScores.total,
  );
  const scoreOf = new Map<number, { raw: RawScores; at: number }>();
  nonFin.forEach(({ i }, j) => scoreOf.set(i, { raw: nonFinScores, at: j }));
  fin.forEach(({ i }, j) => scoreOf.set(i, { raw: finScores, at: j }));
  const strategiesOf = new Map(nonFin.map(({ i }, j) => [i, strategies[j]]));
  const cheapness = peerCheapness(candidates);
  const scopes = peerScope(candidates);
  const peers = peerLists(candidates);

  const rows: ValueRow[] = candidates.map((c, i) => {
    const m = c.metrics;
    const f = c.factors;
    const score = scoreOf.get(i)!;
    const raw = (value: number) => nullable(value);
    return {
      peClean: raw(m.peClean),
      quarterProfitYoy: raw(m.quarterProfitYoy),
      earningsAcceleration: raw(m.earningsAcceleration),
      shareholderYield: raw(m.shareholderYield),
      deliveryPct: raw(delivery[i]),
      peerCheapness: raw(cheapness[i]),
      peers: peers[i],
      thesis: [],
      risks: [],
      dip: buildDip(sinceDay(closesOf.get(c.symbol)!, from)),
      symbol: c.symbol,
      name: c.name,
      sector: c.sector,
      industry: c.industry,
      financial: c.financial,
      cyclical: c.cyclical,
      price: c.price,
      marketCap: m.marketCap / CRORE,
      turnover: c.turnover,
      pe: raw(m.pe),
      pb: raw(m.pb),
      ebitEv: c.financial ? null : raw(m.ebitEv),
      ebitEvNorm: c.financial ? null : raw(m.ebitEvNorm),
      earningsYieldNorm: raw(m.earningsYieldNorm),
      fcfYield: raw(m.fcfYield),
      dividendYield: raw(m.dividendYield),
      peVsHistory: raw(m.peVsHistory),
      peHistory: raw(m.peHistory),
      roce3y: raw(m.roce3y),
      roceMin: raw(m.roceMin),
      roe3y: raw(m.roe3y),
      grossProfitability: raw(m.grossProfitability),
      debtEquity: raw(m.debtEquity),
      interestCover: raw(m.interestCover),
      accruals: raw(m.accruals),
      cashConversion: raw(m.cashConversion),
      fscore: raw(m.fscore),
      mscore: raw(m.mscore),
      revenueCagr: raw(m.revenueCagr),
      profitCagr: raw(m.profitCagr),
      ttmGrowth: raw(m.ttmGrowth),
      ret6m: raw(f.ret6m),
      ret1y: raw(f.ret1y),
      mom12_1: raw(f.mom12_1),
      residualMomentum: raw(f.residualMomentum),
      vol1y: raw(f.vol1y),
      beta1y: raw(f.beta1y),
      offHigh: raw(f.offHigh),
      vs200d: raw(f.vs200d),
      maxDrawdown3y: raw(f.maxDrawdown3y),
      spark: f.spark,
      scores: scoresAt(score.raw, score.at, raw),
      strategies: strategiesOf.get(i) ?? [],
      flags: flags[i],
      passes: passes[i],
      lists: [],
      fiscalYearEnd: m.fiscalYearEnd,
      ttmThrough: m.ttmThrough,
    };
  });

  rows.forEach((row, i) => {
    const m = candidates[i].metrics;
    const context: NarrativeContext = { peerScope: scopes[i], roceYears: m.roceYears, unusualShare: nullable(m.unusualShare), incomeYears: m.incomeYears };
    row.thesis = thesisLines(row, context);
    row.risks = riskLines(row, context);
  });
  const lists = buildLists(rows);
  markLists(rows, lists);
  const bySymbol = new Map(rows.map((row) => [row.symbol, row]));
  const chosen = chooseHoldings(rows, buildLists(rows, false));
  const profiles: ValueProfile[] = buildProfiles(chosen, bySymbol, calendar, (symbol) => returns.get(symbol) ?? [], market);

  if (input.restructured === null) notes.push("Demergers and mergers couldn't be read from the Market Data Hub: no company is flagged as restructured.");
  if (noBars) notes.push(`${plural(noBars, "liquid company", "liquid companies")} with statements had no daily bars: not scored.`);
  if (annualTtm) notes.push(`${plural(annualTtm, "company", "companies")} had no 4 recent quarters: TTM figures are the last fiscal year's.`);
  if (balanceShares) notes.push(`${plural(balanceShares, "company's", "companies'")} share count came from the last balance sheet (no quote): market caps may be off after a split, bonus or issue since.`);
  if (oneDayDelivery) notes.push(`${plural(oneDayDelivery, "company's", "companies'")} delivery % is the last session's only (its bars carry none): not a 60-session mean.`);
  if (!benchmark.length) notes.push("No NIFTY 500 bars: beta, residual momentum and the benchmark's statistics are missing.");

  rows.sort((a, b) => (b.scores.total ?? -Infinity) - (a.scores.total ?? -Infinity) || a.symbol.localeCompare(b.symbol));
  const themes = buildThemes(rows, input.indexValuations, session);
  return {
    asOf: session,
    counts: { universe: universe.length, liquid: liquid.size, scored: rows.length, passing: rows.filter((row) => row.passes).length },
    rows: rows.map(roundRow),
    buckets: BUCKETS.map((bucket) => ({ ...bucket })),
    themes: themes.map((theme) => ({ ...theme, medianScore: round(theme.medianScore, 3), medianPe: round(theme.medianPe, 2) })),
    profiles: profiles.map(roundProfile),
    indices: input.indexValuations
      .filter((series) => VALUATION_INDICES.includes(series.name))
      .map((series) => indexValuation(series, session))
      .filter((value) => value !== null)
      .map((value) => ({ ...value, pe: round(value.pe, 2)!, pb: round(value.pb, 2), dividendYield: round(value.dividendYield, 4), medianPe10y: round(value.medianPe10y, 2)! })),
    factors: input.factorCloses
      .map(({ name, closes }) => factorReturn(name, closes, session))
      .filter((value) => value !== null)
      .map((value) => ({ ...value, ret1y: round(value.ret1y, 4), ret3y: round(value.ret3y, 4), ret5y: round(value.ret5y, 4), ret10y: round(value.ret10y, 4), maxDrawdown5y: round(value.maxDrawdown5y, 4) })),
    notes,
  };
}

const round = (value: number | null, digits: number) => (value === null ? null : nullable(value, digits));

/** Rows rounded for the wire: ratios to 4 decimals, scores to 3, money to ₹0.01 / 1 cr. */
function roundRow(row: ValueRow): ValueRow {
  const r4 = (value: number | null) => round(value, 4);
  const r2 = (value: number | null) => round(value, 2);
  return {
    ...row,
    price: r2(row.price)!,
    marketCap: Math.round(row.marketCap),
    turnover: r2(row.turnover)!,
    pe: r2(row.pe),
    pb: r2(row.pb),
    ebitEv: r4(row.ebitEv),
    ebitEvNorm: r4(row.ebitEvNorm),
    earningsYieldNorm: r4(row.earningsYieldNorm),
    fcfYield: r4(row.fcfYield),
    dividendYield: r4(row.dividendYield),
    peVsHistory: round(row.peVsHistory, 3),
    peHistory: r2(row.peHistory),
    roce3y: r4(row.roce3y),
    roceMin: r4(row.roceMin),
    roe3y: r4(row.roe3y),
    grossProfitability: r4(row.grossProfitability),
    debtEquity: round(row.debtEquity, 3),
    interestCover: r2(row.interestCover),
    accruals: r4(row.accruals),
    cashConversion: round(row.cashConversion, 3),
    mscore: round(row.mscore, 3),
    revenueCagr: r4(row.revenueCagr),
    profitCagr: r4(row.profitCagr),
    ttmGrowth: r4(row.ttmGrowth),
    ret6m: r4(row.ret6m),
    ret1y: r4(row.ret1y),
    mom12_1: r4(row.mom12_1),
    residualMomentum: round(row.residualMomentum, 3),
    vol1y: r4(row.vol1y),
    beta1y: round(row.beta1y, 3),
    offHigh: r4(row.offHigh),
    vs200d: r4(row.vs200d),
    maxDrawdown3y: r4(row.maxDrawdown3y),
    peClean: r2(row.peClean),
    quarterProfitYoy: r4(row.quarterProfitYoy),
    earningsAcceleration: r4(row.earningsAcceleration),
    shareholderYield: r4(row.shareholderYield),
    deliveryPct: r4(row.deliveryPct),
    peerCheapness: round(row.peerCheapness, 3),
    spark: row.spark.map((value) => Math.round(value * 1000) / 1000),
    scores: { value: round(row.scores.value, 3), quality: round(row.scores.quality, 3), trend: round(row.scores.trend, 3), growth: round(row.scores.growth, 3), total: round(row.scores.total, 3) },
  };
}

function roundProfile(profile: ValueProfile): ValueProfile {
  const r4 = (value: number | null) => round(value, 4);
  const s = profile.stats;
  return {
    ...profile,
    holdings: profile.holdings.map((holding) => ({ ...holding, weight: round(holding.weight, 5)! })),
    stats: {
      pe: round(s.pe, 2),
      dividendYield: r4(s.dividendYield),
      roce: r4(s.roce),
      beta: round(s.beta, 3),
      vol: r4(s.vol),
      benchVol: r4(s.benchVol),
      ret1y: r4(s.ret1y),
      benchRet1y: r4(s.benchRet1y),
      ret3y: r4(s.ret3y),
      benchRet3y: r4(s.benchRet3y),
      maxDrawdown3y: r4(s.maxDrawdown3y),
      benchMaxDrawdown3y: r4(s.benchMaxDrawdown3y),
      curve: { t: s.curve.t, basket: s.curve.basket.map((v) => Math.round(v * 10000) / 10000), bench: s.curve.bench.map((v) => Math.round(v * 10000) / 10000) },
    },
  };
}
