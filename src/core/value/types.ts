// The value screen's shapes (issue #105): what src/core/value computes,
// /api/value sends and the Value panel shows. Types only.
//
// Units: money in ₹ crore unless named otherwise; ratios and returns as
// fractions (0.12 = 12%); day keys are UTC-midnight milliseconds, as everywhere
// in Tradex. A value the data can't support is null, never 0.

/** The six published screens a company can be picked by. */
export type ValueStrategy =
  /** Greenblatt's Magic Formula: top 15% on rank(EBIT/EV) + rank(ROCE). */
  | "magic"
  /** Carlisle's Acquirer's Multiple: top 15% on EBIT/EV. */
  | "acquirer"
  /** Piotroski: F-score ≥ 8 among the cheapest 40% by P/B. */
  | "piotroski"
  /** Lynch: P/E ÷ profit growth < 1 with ROCE > 15%, growth > 10% and TTM growth > 0. */
  | "garp"
  /** Top 15% on this screen's composite score. */
  | "qv"
  /** P/E < 0.75 × its own median at recent fiscal year-ends, with ROCE > 15%. */
  | "hist_cheap";

/** Red flags. The first six exclude a company from the shortlists (`passes` false); the rest are warnings. */
export type ValueFlag =
  | "loss" // loss-making TTM, or fewer than 3 profitable fiscal years of the last 4
  | "levered" // debt/equity > 1 or interest cover < 3 (non-financials)
  | "weak_fscore" // Piotroski F ≤ 3
  | "cash_conv" // operating cash flow < 50% of net profit over 3 years
  | "falling_knife" // > 25% under the 200-day average and residual momentum < −1.5
  | "restructured" // demerged or merged in the last ~20 months: statements not comparable
  | "accruals" // (profit − operating cash flow) ÷ assets in the top decile
  | "mscore" // Beneish M-score > −1.78
  | "earnings_spike" // TTM profit yield > 1.8 × the 4-year average (one-off or cycle peak)
  | "one_off_profit" // unusual items > 30% of TTM pre-tax profit: P/E flattered by one-offs
  | "unexplained_drop" // > 40% down in a year with residual momentum < −2: the market may know something
  | "thin_data"; // fewer than 3 fiscal years of statements: scores rest on little history

export const EXCLUDING_FLAGS: readonly ValueFlag[] = ["loss", "levered", "weak_fscore", "cash_conv", "falling_knife", "restructured"];

/** The shortlists. */
export type ValueList =
  | "core" // market cap ≥ ₹20,000 cr, not cyclical, no profit spike, ≥ 1 strategy, P/E < 30
  | "small" // ₹1,500–20,000 cr, ≥ ₹3 cr traded a day, same rules
  | "fin" // banks, NBFCs, insurers: ROE ≥ 12%, ranked on their own score
  | "hist" // ROCE > 20%, P/E ≤ 0.85 × own history, market cap > ₹15,000 cr
  | "cyclical" // commodity, refining, shipping, metals industries, or an earnings spike
  | "dip"; // Dip finder: good fundamentals, 10–35% under the 52-week high, long trend still rising, near a support (see ValueDip)

export interface ValueScores {
  /** Each a 0–1 percentile-based score within the company's group (non-financials or financials); null when no input exists. */
  value: number | null;
  quality: number | null;
  trend: number | null;
  /** Non-financials only. */
  growth: number | null;
  /** Non-financials: 0.40 value + 0.35 quality + 0.15 trend + 0.10 growth. Financials: 0.45 / 0.40 / 0.15 (no growth). */
  total: number | null;
}

/** A support level under the price (Dip finder, issue #113). Prices are split-adjusted to today. */
export interface SupportLevel {
  kind:
    | "ma200" // the 200-session average
    | "ma50" // the 50-session average
    | "swing_low" // a cluster of earlier lows (pivot lows within ~2% of each other)
    | "breakout"; // the old high the stock broke out of (former resistance, now support)
  price: number;
  /** Last close ÷ level − 1 (0.02 = 2% above it; negative = below it). */
  distance: number;
  /** How many separate times the price bounced off it before (1 for the averages). */
  touches: number;
}

/** Where a stock is in a pullback (Dip finder). */
export interface ValueDip {
  state:
    | "pullback" // 10–35% under the high, trend rising, not yet near a support
    | "at_support" // within 3% above a support level now
    | "turning" // at or just off support, and the last session turned up on volume (up ≥ 2%, ≥ 1.5× volume, closed in the top 30% of its range)
    | "broken" // closed more than 3% under its nearest support: wait
    | "knife"; // ≥ 30% under the high with a falling 200-session average: avoid
  /** Last close ÷ 52-week high − 1. */
  offHigh: number;
  /** Is the 200-session average higher than 60 sessions ago? */
  trendUp: boolean;
  /** Sessions since it was last within 5% of its 52-week high. */
  daysInDip: number;
  /** Supports under (or just over) the price, nearest first, at most 4. */
  supports: SupportLevel[];
  /** Day key of the turn-up session, when state is "turning". */
  turnedOn: number | null;
  /** Mean volume of the last 10 sessions ÷ of the 50 before: < 1 = selling is drying up. */
  volumeDryUp: number | null;
  /** One plain line: what the setup is and what would invalidate it. */
  note: string;
}

export interface ValueRow {
  symbol: string;
  name: string;
  sector: string;
  industry: string;
  /** Banks, NBFCs, insurers, exchanges: scored on their own (P/B per ROE, ROE, profit growth). */
  financial: boolean;
  /** Commodity-linked industry (see ValueList "cyclical"). */
  cyclical: boolean;
  price: number;
  /** ₹ cr: shares × price. */
  marketCap: number;
  /** ₹ cr a day, median of the last 60 sessions. */
  turnover: number;

  // valuation
  pe: number | null;
  pb: number | null;
  /** TTM EBIT (ex unusual items) ÷ enterprise value. Null for financials. */
  ebitEv: number | null;
  /** The same on the mean of the last 4 fiscal years and TTM (cycle-normalised). */
  ebitEvNorm: number | null;
  /** Mean of the last 4 fiscal years' and TTM net profit ÷ market cap. */
  earningsYieldNorm: number | null;
  /** Mean free cash flow of the last 3 fiscal years ÷ market cap. */
  fcfYield: number | null;
  dividendYield: number | null;
  /** Today's P/E ÷ its median at recent fiscal year-ends (null when the share count changed > 5%). */
  peVsHistory: number | null;
  /** That median P/E. */
  peHistory: number | null;

  // quality
  roce3y: number | null;
  roceMin: number | null;
  roe3y: number | null;
  grossProfitability: number | null;
  debtEquity: number | null;
  interestCover: number | null;
  accruals: number | null;
  /** Σ operating cash flow ÷ Σ net profit, last 3 fiscal years. */
  cashConversion: number | null;
  /** Piotroski, 0–9. */
  fscore: number | null;
  mscore: number | null;

  // growth
  revenueCagr: number | null;
  profitCagr: number | null;
  /** TTM net profit ÷ last fiscal year's − 1. */
  ttmGrowth: number | null;

  // price
  ret6m: number | null;
  ret1y: number | null;
  mom12_1: number | null;
  /** Blitz–Huij–Martens: 12-1 month residual return vs NIFTY 500 ÷ its residual σ (36-month monthly regression). */
  residualMomentum: number | null;
  vol1y: number | null;
  beta1y: number | null;
  /** Last close ÷ the 52-week high − 1 (≤ 0). */
  offHigh: number | null;
  /** Last close ÷ the 200-session average − 1. */
  vs200d: number | null;
  maxDrawdown3y: number | null;
  /** Weekly closes over the last year, the first = 1. */
  spark: number[];

  // round 2 (issue #105 follow-up): sharper signals
  /** P/E on TTM profit ex unusual items (after tax at 25%). */
  peClean: number | null;
  /** Latest quarter's net profit vs the same quarter a year earlier − 1. */
  quarterProfitYoy: number | null;
  /** Earnings momentum: that YoY growth minus the previous quarter's YoY growth (acceleration), clipped to ±1. */
  earningsAcceleration: number | null;
  /** Dividends paid + net buybacks over the last fiscal year ÷ market cap. */
  shareholderYield: number | null;
  /** Mean delivery % over the last 60 sessions (NSE: share of traded volume taken into demat). */
  deliveryPct: number | null;
  /** Percentile (0–1) of EBIT/EV within the industry (sector when < 5 peers); higher = cheaper than peers. */
  peerCheapness: number | null;
  /** Symbols of up to 6 industry peers by market cap (same industry, else sector). */
  peers: string[];
  /** One line each: why the screen likes it, and what to check before buying (generated from the numbers). */
  thesis: string[];
  risks: string[];
  /** Dip finder (issue #113): null when the stock is near its high or lacks a year of bars. */
  dip: ValueDip | null;

  scores: ValueScores;
  strategies: ValueStrategy[];
  flags: ValueFlag[];
  /** No excluding flag. */
  passes: boolean;
  lists: ValueList[];
  /** Latest fiscal year end used, and the last quarter in the TTM (null: no quarters). */
  fiscalYearEnd: number;
  ttmThrough: number | null;
}

export type ValueProfileId = "conservative" | "balanced" | "aggressive";
export type ValueBucketId = "core" | "hist" | "fin" | "small" | "cyc";

export interface ValueBucket {
  id: ValueBucketId;
  label: string;
}

export interface ValueBasketStats {
  /** Weighted harmonic P/E of the holdings with a positive P/E. */
  pe: number | null;
  dividendYield: number | null;
  /** Weighted mean 3-year ROCE of the non-financial holdings. */
  roce: number | null;
  beta: number | null;
  /** Annualised, last 252 sessions; `benchVol` the same for NIFTY 500. */
  vol: number | null;
  benchVol: number | null;
  ret1y: number | null;
  benchRet1y: number | null;
  ret3y: number | null;
  benchRet3y: number | null;
  maxDrawdown3y: number | null;
  benchMaxDrawdown3y: number | null;
  /** Hindsight: today's holdings run back over 3 years, weekly, both = 1 at the start. */
  curve: { t: number[]; basket: number[]; bench: number[] };
}

export interface ValueHolding {
  symbol: string;
  bucket: ValueBucketId;
  /** Fraction of the portfolio. */
  weight: number;
}

export interface ValueProfile {
  id: ValueProfileId;
  label: string;
  bucketWeights: Record<ValueBucketId, number>;
  holdings: ValueHolding[];
  stats: ValueBasketStats;
}

/** An NSE index's P/E now against its own last 10 years. */
export interface IndexValuation {
  name: string;
  pe: number;
  pb: number | null;
  dividendYield: number | null;
  medianPe10y: number;
  /** 0 = cheapest in the window, 100 = dearest. */
  percentile: number;
  /** First day of the window actually available. */
  since: number;
}

/** An NSE (factor) index's price returns, per year. */
export interface FactorReturn {
  name: string;
  ret1y: number | null;
  ret3y: number | null;
  ret5y: number | null;
  ret10y: number | null;
  maxDrawdown5y: number | null;
}

export interface ValueScreen {
  /** The day the prices are from (the Time Machine's day, or the latest session). */
  asOf: number;
  /** NSE stocks with a year of trading, liquid enough to fetch, scored, and passing the red-flag filter. */
  counts: { universe: number; liquid: number; scored: number; passing: number };
  rows: ValueRow[];
  buckets: ValueBucket[];
  profiles: ValueProfile[];
  indices: IndexValuation[];
  factors: FactorReturn[];
  /** Data caveats to show (stand-ins, missing data, approximations). */
  notes: string[];
  /** Investment themes (NSE thematic indices and hand-kept keyword groups): which scored companies fall in each, and how cheap the theme is. */
  themes: ValueTheme[];
}

export interface ValueTheme {
  id: string;
  label: string;
  /** NSE index it follows when one exists (e.g. "Nifty India Defence"), with its P/E percentile vs 10 years. */
  index: string | null;
  indexPercentile: number | null;
  symbols: string[];
  /** Median composite score and P/E of its scored members. */
  medianScore: number | null;
  medianPe: number | null;
}

/** One company's statement history, for the stock drawer (GET /api/value/company). */
export interface ValueCompany {
  symbol: string;
  /** Newest last. Values in ₹ crore; ratios as fractions. Null when the statement lacks it. */
  annual: Array<{ end: number; availableFrom: number; estimated: boolean; revenue: number | null; ebit: number | null; netIncome: number | null; operatingCashFlow: number | null; freeCashFlow: number | null; equity: number | null; totalDebt: number | null; roce: number | null; roe: number | null; dividendsPaid: number | null }>;
  quarterly: Array<{ end: number; availableFrom: number; estimated: boolean; revenue: number | null; netIncome: number | null; ebit: number | null }>;
  /** Monthly P/E on trailing profit as known at each month end (point in time), ~4 years; null where profit ≤ 0. */
  peHistory: Array<{ t: number; pe: number | null }>;
}
