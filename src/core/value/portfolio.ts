import { maxDrawdown } from "./priceFactors";
import { covariance, std } from "./stats";
import type { ValueBasketStats, ValueBucket, ValueBucketId, ValueFlag, ValueHolding, ValueList, ValueProfile, ValueProfileId, ValueRow } from "./types";

// The model portfolio (issue #105): five buckets drawn from the shortlists,
// three risk profiles that weight them, and each profile's basket statistics.
//
// The research run picked the holdings by hand. Here they are chosen by rule
// (docs/value-screen.md), bucket by bucket in this order, each from its list's
// rule without the list's display cap (so a bucket whose extra conditions
// rule out most of a 12-name list can still fill up):
//
//   core 8 from "core" · hist 5 from "hist" · fin 6 from "fin" (market cap
//   ≥ ₹20,000 cr first) · small 8 from "small" · cyc 3 from "cyclical" (only
//   debt/equity < 0.5, dividend yield ≥ 3% and no earnings spike).
//
// Within a bucket: highest total first, among companies passing the red
// flags, without a warning that the shortlists show but a portfolio
// shouldn't buy blind (one_off_profit, unexplained_drop, thin_data) and not
// already held; those picked by ≥ 2 strategies before the rest (for fin, the
// large lenders before the rest). Totals within the same hundredth count as
// a tie, broken by peer cheapness, then delivery % (more of the volume held
// rather than traded) — both higher first. At most 2 per industry; and a
// company is skipped when it would take its sector over 25% of the portfolio
// in any of the three profiles. Equal weight inside a bucket; a bucket left
// empty gives its weight to the others in proportion.
//
// Basket statistics hold today's weights fixed (rebalanced daily) over the
// last 756 sessions — hindsight: the holdings are today's picks.

export const BUCKETS: readonly ValueBucket[] = [
  { id: "core", label: "Large-cap quality value" },
  { id: "hist", label: "Quality on sale" },
  { id: "fin", label: "Banks and financials" },
  { id: "small", label: "Mid and small caps" },
  { id: "cyc", label: "Cash-rich cyclicals" },
];

const BUCKET_LIST: Record<ValueBucketId, ValueList> = { core: "core", hist: "hist", fin: "fin", small: "small", cyc: "cyclical" };
export const BUCKET_SIZE: Record<ValueBucketId, number> = { core: 8, hist: 5, fin: 6, small: 8, cyc: 3 };

export const PROFILES: ReadonlyArray<{ id: ValueProfileId; label: string; bucketWeights: Record<ValueBucketId, number> }> = [
  { id: "conservative", label: "Conservative", bucketWeights: { core: 0.35, hist: 0.2, fin: 0.2, small: 0.1, cyc: 0.15 } },
  { id: "balanced", label: "Balanced", bucketWeights: { core: 0.3, hist: 0.18, fin: 0.18, small: 0.22, cyc: 0.12 } },
  { id: "aggressive", label: "Aggressive", bucketWeights: { core: 0.22, hist: 0.13, fin: 0.15, small: 0.4, cyc: 0.1 } },
];

export const MAX_PER_INDUSTRY = 2;
export const MAX_SECTOR_WEIGHT = 0.25;
const LARGE_LENDER_CR = 20_000;
const BASKET_SESSIONS = 756;
const YEAR = 252;

/** Warnings that keep a company out of the model portfolio (it stays on the shortlists). */
export const PORTFOLIO_AVOID: readonly ValueFlag[] = ["one_off_profit", "unexplained_drop", "thin_data"];

const band = (row: ValueRow) => (row.scores.total === null ? -Infinity : Math.floor(row.scores.total * 100));
/** Total (to the hundredth), then peer cheapness, then delivery %, then the exact total. */
const byTotal = (a: ValueRow, b: ValueRow) =>
  band(b) - band(a) || (b.peerCheapness ?? -1) - (a.peerCheapness ?? -1) || (b.deliveryPct ?? -1) - (a.deliveryPct ?? -1) || (b.scores.total ?? -Infinity) - (a.scores.total ?? -Infinity) || a.symbol.localeCompare(b.symbol);

/** Whether a bucket may hold the row at all. */
function fits(bucket: ValueBucketId, row: ValueRow): boolean {
  if (!row.passes || row.flags.some((flag) => PORTFOLIO_AVOID.includes(flag))) return false;
  if (bucket !== "cyc") return true;
  return row.debtEquity !== null && row.debtEquity < 0.5 && row.dividendYield !== null && row.dividendYield >= 0.03 && !row.flags.includes("earnings_spike");
}

/** Preferred candidates come first within a bucket. */
const preferred = (bucket: ValueBucketId, row: ValueRow) => (bucket === "fin" ? row.marketCap >= LARGE_LENDER_CR : row.strategies.length >= 2);

/** The holdings of every bucket, chosen by the rules in the file comment (`lists`: buildLists(rows, false)). */
export function chooseHoldings(rows: readonly ValueRow[], lists: Record<ValueList, string[]>): Record<ValueBucketId, string[]> {
  const bySymbol = new Map(rows.map((row) => [row.symbol, row]));
  const held = new Map<string, ValueBucketId>();
  const chosen = { core: [], hist: [], fin: [], small: [], cyc: [] } as Record<ValueBucketId, string[]>;
  // A holding's weight in a profile, assuming every bucket fills up (the cap is checked against that).
  const weightIn = (profile: (typeof PROFILES)[number], bucket: ValueBucketId) => profile.bucketWeights[bucket] / BUCKET_SIZE[bucket];
  const sectorFits = (row: ValueRow, bucket: ValueBucketId) =>
    PROFILES.every((profile) => {
      let total = weightIn(profile, bucket);
      for (const [symbol, where] of held) if (bySymbol.get(symbol)?.sector === row.sector) total += weightIn(profile, where);
      return total <= MAX_SECTOR_WEIGHT + 1e-9;
    });
  for (const { id: bucket } of BUCKETS) {
    const pool = lists[BUCKET_LIST[bucket]]
      .map((symbol) => bySymbol.get(symbol))
      .filter((row): row is ValueRow => row !== undefined && !held.has(row.symbol) && fits(bucket, row))
      .sort(byTotal);
    const ordered = [...pool.filter((row) => preferred(bucket, row)), ...pool.filter((row) => !preferred(bucket, row))];
    const industries = new Map<string, number>();
    for (const row of ordered) {
      if (chosen[bucket].length >= BUCKET_SIZE[bucket]) break;
      if (row.industry && (industries.get(row.industry) ?? 0) >= MAX_PER_INDUSTRY) continue;
      if (!sectorFits(row, bucket)) continue;
      chosen[bucket].push(row.symbol);
      held.set(row.symbol, bucket);
      if (row.industry) industries.set(row.industry, (industries.get(row.industry) ?? 0) + 1);
    }
  }
  return chosen;
}

/** A profile's holdings: equal weight in each bucket; empty buckets' weight shared out in proportion. */
export function profileHoldings(bucketWeights: Record<ValueBucketId, number>, chosen: Record<ValueBucketId, string[]>): ValueHolding[] {
  const filled = BUCKETS.filter((bucket) => chosen[bucket.id].length);
  const scale = filled.reduce((sum, bucket) => sum + bucketWeights[bucket.id], 0);
  if (!scale) return [];
  return filled.flatMap((bucket) => chosen[bucket.id].map((symbol) => ({ symbol, bucket: bucket.id, weight: bucketWeights[bucket.id] / scale / chosen[bucket.id].length })));
}

/** Daily returns of a fixed-weight basket (missing returns count as no move). */
function basketReturns(holdings: readonly ValueHolding[], returnsOf: (symbol: string) => readonly number[], sessions: number): number[] {
  const out = new Array<number>(sessions).fill(0);
  for (const holding of holdings) {
    const returns = returnsOf(holding.symbol);
    for (let i = 0; i < sessions; i += 1) {
      const value = returns[i];
      if (Number.isFinite(value)) out[i] += holding.weight * value;
    }
  }
  return out;
}

const growth = (returns: readonly number[]) => returns.reduce((level, r) => level * (1 + r), 1) - 1;
const curveOf = (returns: readonly number[]) => {
  let level = 1;
  return returns.map((r) => (level *= 1 + r));
};

/**
 * A basket's statistics over the calendar's last 756 sessions. `returnsOf`
 * gives a stock's daily returns on `calendar` (NaN where none), `market` NIFTY 500's.
 */
export function basketStats(holdings: readonly ValueHolding[], rows: ReadonlyMap<string, ValueRow>, calendar: readonly number[], returnsOf: (symbol: string) => readonly number[], market: readonly number[]): ValueBasketStats {
  const start = Math.max(0, calendar.length - BASKET_SESSIONS);
  const days = calendar.slice(start);
  const rets = basketReturns(holdings, (symbol) => returnsOf(symbol).slice(start), days.length);
  const bench = market.slice(start).map((r) => (Number.isFinite(r) ? r : 0));
  const curve = curveOf(rets);
  const benchCurve = curveOf(bench);
  const year = rets.slice(-YEAR);
  const benchYear = bench.slice(-YEAR);
  const weighted = (read: (row: ValueRow) => number | null, include: (row: ValueRow) => boolean = () => true) => {
    let sum = 0;
    let weight = 0;
    for (const holding of holdings) {
      const row = rows.get(holding.symbol);
      const value = row && include(row) ? read(row) : null;
      if (value === null || !Number.isFinite(value)) continue;
      sum += holding.weight * value;
      weight += holding.weight;
    }
    return weight ? sum / weight : null;
  };
  // Weighted harmonic P/E: Σw ÷ Σ(w / P/E) over the holdings with a positive P/E.
  let peWeight = 0;
  let peSum = 0;
  for (const holding of holdings) {
    const pe = rows.get(holding.symbol)?.pe ?? null;
    if (pe !== null && pe > 0) {
      peWeight += holding.weight;
      peSum += holding.weight / pe;
    }
  }
  const benchVariance = std(benchYear, 1) ** 2;
  const finite = (value: number) => (Number.isFinite(value) ? value : null);
  const weekly: number[] = [];
  for (let i = 0; i < days.length; i += 5) weekly.push(i);
  if (days.length && weekly.at(-1) !== days.length - 1) weekly.push(days.length - 1);
  const first = curve[0] ?? 1;
  const benchFirst = benchCurve[0] ?? 1;
  return {
    pe: peSum ? peWeight / peSum : null,
    dividendYield: weighted((row) => row.dividendYield),
    roce: weighted(
      (row) => row.roce3y,
      (row) => !row.financial,
    ),
    beta: finite(covariance(year, benchYear) / benchVariance),
    vol: finite(std(year, 1) * Math.sqrt(YEAR)),
    benchVol: finite(std(benchYear, 1) * Math.sqrt(YEAR)),
    ret1y: days.length ? growth(year) : null,
    benchRet1y: days.length ? growth(benchYear) : null,
    ret3y: days.length ? curve.at(-1)! - 1 : null,
    benchRet3y: days.length ? benchCurve.at(-1)! - 1 : null,
    maxDrawdown3y: finite(maxDrawdown(curve)),
    benchMaxDrawdown3y: finite(maxDrawdown(benchCurve)),
    curve: { t: weekly.map((i) => days[i]), basket: weekly.map((i) => curve[i] / first), bench: weekly.map((i) => benchCurve[i] / benchFirst) },
  };
}

/** The three profiles: holdings and basket statistics. */
export function buildProfiles(chosen: Record<ValueBucketId, string[]>, rows: ReadonlyMap<string, ValueRow>, calendar: readonly number[], returnsOf: (symbol: string) => readonly number[], market: readonly number[]): ValueProfile[] {
  return PROFILES.map((profile) => {
    const holdings = profileHoldings(profile.bucketWeights, chosen);
    return { id: profile.id, label: profile.label, bucketWeights: { ...profile.bucketWeights }, holdings, stats: basketStats(holdings, rows, calendar, returnsOf, market) };
  });
}
