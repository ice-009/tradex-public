import type { Metrics } from "./metrics";
import type { PriceFactors } from "./priceFactors";
import { fmin, mean, percentRank, quantile } from "./stats";
import { EXCLUDING_FLAGS, type ValueFlag, type ValueScores } from "./types";

// Red flags and the composite score of the value screen (issue #105), ported
// from the research run's rank.py.
//
// Two groups are scored apart: non-financial companies, and banks, NBFCs and
// insurers (the "Financial Services" sector), whose balance sheets make EV,
// ROCE and the F-score meaningless. Each input becomes a percentile within its
// group (pandas' rank(pct=True)); the group's inputs are averaged into Value,
// Quality, Trend and Growth, and those into the total.
//
// Non-financials:
//   Value   = 0.85 × mean(EBIT/EV, earnings yield, FCF yield, EBIT/EV within
//             its industry) + 0.15 × the P/E-vs-history percentile (0.5 when
//             missing). EBIT/EV and the earnings yield use the lower of the
//             current and the cycle-normalised yield, so peak-cycle profits
//             don't look cheap; the current earnings yield is on TTM profit
//             ex unusual items (the clean P/E), so a one-off gain doesn't
//             either (round 2; docs/research/value-screen.md). The industry
//             percentile falls back to the sector when the industry has
//             fewer than 5 companies.
//   Quality = mean(ROCE 3y, ROCE min, gross profitability, F-score, low
//             accruals, cash conversion capped at 1.5, low debt).
//   Trend   = mean(residual momentum, 12-1 momentum, distance from the high).
//   Growth  = mean(revenue CAGR, TTM profit growth, earnings surprise: the
//             newest quarter's profit change YoY ÷ market cap — post-earnings
//             drift, round 2; missing for most companies until the hub holds
//             5 quarters).
//   Total   = 0.40 V + 0.35 Q + 0.10 G + 0.15 T (null when any part is).
// Financials:
//   Value   = mean(P/B ÷ ROE% (low is good), P/E (low), P/E vs history (low; 0.5 when missing)).
//   Quality = mean(ROE 3y, profit CAGR, TTM growth).
//   Trend   = as above (the reference used only the first two; docs/value-screen.md says "as above").
//   Total   = 0.45 V + 0.40 Q + 0.15 T.

/** Commodity-linked industries (Yahoo's names): the "cyclical" list and bucket. */
export const CYCLICAL_INDUSTRIES: ReadonlySet<string> = new Set([
  "Oil & Gas Refining & Marketing",
  "Marine Shipping",
  "Aluminum",
  "Steel",
  "Other Industrial Metals & Mining",
  "Thermal Coal",
  "Oil & Gas Integrated",
  "Copper",
  "Agricultural Inputs",
  "Chemicals",
  "Paper & Paper Products",
  "Oil & Gas E&P",
  "Coking Coal",
  "Other Precious Metals & Mining",
]);

/** A company with everything the screen measured about it. */
export interface Candidate {
  symbol: string;
  name: string;
  sector: string;
  industry: string;
  financial: boolean;
  cyclical: boolean;
  /** Last close as traded (the liquidity list's). */
  price: number;
  /** ₹ crore a day. */
  turnover: number;
  metrics: Metrics;
  factors: PriceFactors;
}

export const PEERS_MIN = 5;
const SPIKE = 1.8;
const ACCRUALS_DECILE = 0.9;
/** one_off_profit: unusual items above this share of TTM pre-tax profit. */
export const ONE_OFF_SHARE = 0.3;
/** unexplained_drop: down more than this in a year with residual momentum under −2. */
const DROP_1Y = -0.4;
const DROP_RESIDUAL = -2;
/** thin_data: fewer fiscal years of income statements than this. */
const MIN_YEARS = 3;

/** Flags in types.ts order: excluding ones first, then the warnings. */
const FLAG_ORDER: readonly ValueFlag[] = ["loss", "levered", "weak_fscore", "cash_conv", "falling_knife", "restructured", "accruals", "mscore", "earnings_spike", "one_off_profit", "unexplained_drop", "thin_data"];

/** Each candidate's red flags; `restructured` null = unknown (never set). */
export function flagCandidates(candidates: readonly Candidate[], restructured: ReadonlySet<string> | null): ValueFlag[][] {
  const accrualsCut = quantile(
    candidates.filter((c) => !c.financial).map((c) => c.metrics.accruals),
    ACCRUALS_DECILE,
  );
  return candidates.map((c) => {
    const m = c.metrics;
    const raised = new Set<ValueFlag>();
    if (m.netIncomeTtm <= 0 || m.profitYears < 3) raised.add("loss");
    if (restructured?.has(c.symbol)) raised.add("restructured");
    if (m.unusualShare > ONE_OFF_SHARE) raised.add("one_off_profit");
    if (c.factors.ret1y < DROP_1Y && c.factors.residualMomentum < DROP_RESIDUAL) raised.add("unexplained_drop");
    if (m.incomeYears < MIN_YEARS) raised.add("thin_data");
    if (!c.financial) {
      if (m.debtEquity > 1 || m.interestCover < 3) raised.add("levered");
      if (m.fscore <= 3) raised.add("weak_fscore");
      if (m.cashConversion < 0.5) raised.add("cash_conv");
      if (c.factors.vs200d < -0.25 && c.factors.residualMomentum < -1.5) raised.add("falling_knife");
      if (m.accruals > accrualsCut) raised.add("accruals");
      if (m.mscore > -1.78) raised.add("mscore");
      if (m.netIncomeTtm / m.marketCap > SPIKE * m.earningsYieldNorm) raised.add("earnings_spike");
    }
    return FLAG_ORDER.filter((flag) => raised.has(flag));
  });
}

/** True when none of the flags excludes the company. */
export const passesFlags = (flags: readonly ValueFlag[]) => !flags.some((flag) => EXCLUDING_FLAGS.includes(flag));

/** Mean of percentile columns, row by row, skipping missing ones (NaN when all are). */
function rowMeans(columns: number[][]): number[] {
  const rows = columns[0]?.length ?? 0;
  return Array.from({ length: rows }, (_, i) => mean(columns.map((column) => column[i])));
}

/** Each company's peer group key: `i:<industry>`, or `s:<sector>` when the industry has fewer than 5 companies in `group` (null: neither known). */
export function peerGroups(group: readonly Pick<Candidate, "industry" | "sector">[]): Array<string | null> {
  const industrySize = new Map<string, number>();
  for (const c of group) if (c.industry) industrySize.set(c.industry, (industrySize.get(c.industry) ?? 0) + 1);
  return group.map((c) => (c.industry && (industrySize.get(c.industry) ?? 0) >= PEERS_MIN ? `i:${c.industry}` : c.sector ? `s:${c.sector}` : null));
}

/** Percentile of `values` within each company's peer group: its industry, or its sector when the industry has fewer than 5 companies. */
export function peerPercentile(group: readonly Candidate[], values: readonly number[]): number[] {
  const keys = peerGroups(group);
  const out = values.map(() => NaN);
  const members = new Map<string, number[]>();
  keys.forEach((key, i) => {
    if (key !== null) members.set(key, [...(members.get(key) ?? []), i]);
  });
  for (const indices of members.values()) {
    const ranks = percentRank(indices.map((i) => values[i]));
    indices.forEach((index, j) => (out[index] = ranks[j]));
  }
  return out;
}

const orHalf = (values: number[]) => values.map((value) => (Number.isNaN(value) ? 0.5 : value));
const pct = (group: readonly Candidate[], read: (c: Candidate) => number, ascending = true) => percentRank(group.map(read), ascending);

/** The composite scores of one group (all non-financial, or all financial, candidates). NaN = missing. */
export interface RawScores {
  value: number[];
  quality: number[];
  trend: number[];
  growth: number[];
  total: number[];
}

export function scoreNonFinancials(group: readonly Candidate[]): RawScores {
  const ey = (c: Candidate) => c.metrics.netIncomeClean / c.metrics.marketCap;
  const value4 = rowMeans([
    pct(group, (c) => fmin(c.metrics.ebitEv, c.metrics.ebitEvNorm)),
    pct(group, (c) => fmin(ey(c), c.metrics.earningsYieldNorm)),
    pct(group, (c) => c.metrics.fcfYield),
    peerPercentile(
      group,
      group.map((c) => c.metrics.ebitEv),
    ),
  ]);
  const history = orHalf(pct(group, (c) => c.metrics.peVsHistory, false));
  const value = value4.map((v, i) => v * 0.85 + history[i] * 0.15);
  const quality = rowMeans([
    pct(group, (c) => c.metrics.roce3y),
    pct(group, (c) => c.metrics.roceMin),
    pct(group, (c) => c.metrics.grossProfitability),
    pct(group, (c) => c.metrics.fscore),
    pct(group, (c) => c.metrics.accruals, false),
    pct(group, (c) => Math.min(c.metrics.cashConversion, 1.5)),
    pct(group, (c) => -c.metrics.debtEquity),
  ]);
  const growth = rowMeans([pct(group, (c) => c.metrics.revenueCagr), pct(group, (c) => c.metrics.ttmGrowth), pct(group, (c) => c.metrics.earningsSurprise)]);
  const trend = trendScores(group);
  const total = value.map((v, i) => 0.4 * v + 0.35 * quality[i] + 0.1 * growth[i] + 0.15 * trend[i]);
  return { value, quality, trend, growth, total };
}

export function scoreFinancials(group: readonly Candidate[]): RawScores {
  const value = rowMeans([
    pct(group, (c) => c.metrics.pb / (c.metrics.roe3y * 100), false),
    pct(group, (c) => c.metrics.pe, false),
    orHalf(pct(group, (c) => c.metrics.peVsHistory, false)),
  ]);
  const quality = rowMeans([pct(group, (c) => c.metrics.roe3y), pct(group, (c) => c.metrics.profitCagr), pct(group, (c) => c.metrics.ttmGrowth)]);
  const trend = trendScores(group);
  const total = value.map((v, i) => 0.45 * v + 0.4 * quality[i] + 0.15 * trend[i]);
  return { value, quality, trend, growth: group.map(() => NaN), total };
}

function trendScores(group: readonly Candidate[]): number[] {
  return rowMeans([pct(group, (c) => c.factors.residualMomentum), pct(group, (c) => c.factors.mom12_1), pct(group, (c) => c.factors.offHigh)]);
}

/** Row i of a group's raw scores as the output's shape (null for missing). */
export function scoresAt(raw: RawScores, i: number, round: (value: number) => number | null): ValueScores {
  return { value: round(raw.value[i]), quality: round(raw.quality[i]), trend: round(raw.trend[i]), growth: round(raw.growth[i]), total: round(raw.total[i]) };
}
