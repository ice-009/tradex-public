// What the value screen's engine (src/core/value) is computed from: the hub's
// statements (market-data-hub#65), its liquidity list, adjusted daily closes
// and index data, already turned into day keys by the service
// (src/server/services/valueScreen.ts). Types only.
//
// Money is in raw rupees here, as the hub sends it; the engine's output
// (types.ts) is in ₹ crore.

/** The statement values the hub serves (docs/value-screen.md "Value names"). */
export type StatementKey =
  // income
  | "revenue"
  | "grossProfit"
  | "ebit"
  | "operatingIncome"
  | "unusualItems"
  | "pretaxIncome"
  | "taxProvision"
  | "netIncome"
  | "interestExpense"
  | "sga"
  | "depreciation"
  | "dilutedEps"
  // balance sheet
  | "totalAssets"
  | "currentAssets"
  | "currentLiabilities"
  | "equity"
  | "totalDebt"
  | "longTermDebt"
  | "cash"
  | "receivables"
  | "netPpe"
  | "sharesOutstanding"
  // cash flow
  | "operatingCashFlow"
  | "capex"
  | "freeCashFlow"
  | "dividendsPaid"
  /** Shares bought back (Yahoo's "Repurchase Of Capital Stock", negative). Not in the hub's contract yet: read when present. */
  | "buybacks";

export const INCOME_KEYS: readonly StatementKey[] = ["revenue", "grossProfit", "ebit", "operatingIncome", "unusualItems", "pretaxIncome", "taxProvision", "netIncome", "interestExpense", "sga", "depreciation", "dilutedEps"];
export const BALANCE_KEYS: readonly StatementKey[] = ["totalAssets", "currentAssets", "currentLiabilities", "equity", "totalDebt", "longTermDebt", "cash", "receivables", "netPpe", "sharesOutstanding"];
export const CASH_KEYS: readonly StatementKey[] = ["operatingCashFlow", "capex", "freeCashFlow", "dividendsPaid", "buybacks"];

export type StatementValues = Partial<Record<StatementKey, number | null>>;

export interface StatementPeriod {
  /** Period end (day key). */
  end: number;
  /** The day the numbers were public (day key): the filing day, or end + 45 / + 60 days. */
  availableFrom: number;
  /** True when availableFrom is the SEBI-deadline estimate, not a filing day (the per-symbol endpoint says; absent otherwise). */
  estimated?: boolean;
  values: StatementValues;
}

export interface CompanyStatements {
  symbol: string;
  name: string;
  sector: string;
  industry: string;
  /** When the hub fetched the company (day key), or null. */
  fetchedAt: number | null;
  /** Snapshot at fetch time; any field may be null. */
  quote: { marketCap: number | null; trailingDividendYield: number | null; sharesOutstanding: number | null } | null;
  /** Newest first. Periods with availableFrom after the screen's day are ignored. */
  annual: StatementPeriod[];
  quarterly: StatementPeriod[];
}

/** One row of the hub's liquidity list. */
export interface LiquidityRow {
  symbol: string;
  series: string;
  /** Last close on or before the day, as traded. */
  close: number;
  /** Median daily traded value over the last 60 sessions, ₹ crore. */
  turnoverCr: number;
  /** Sessions the symbol has traded in all. */
  sessions: number;
  delivPct: number | null;
}

/** A daily bar (day key), adjusted for splits, bonuses and demergers up to today. */
export interface Close {
  t: number;
  c: number;
  /** NSE delivery % that session (0–100), when the bars carry it. */
  dp?: number;
  /** The session's high and low (adjusted like the close) and volume (÷ the same factors), when the bars carry them: the Dip finder's swing lows and turn-up day. */
  h?: number;
  l?: number;
  v?: number;
}

/** An index's daily P/E, P/B and dividend yield (percent, as NSE prints it). */
export interface IndexValuationSeries {
  name: string;
  days: number[];
  pe: Array<number | null>;
  pb: Array<number | null>;
  dy: Array<number | null>;
}

export interface ValueInput {
  /** The screen's day (day key): the last session on or before it is used. */
  asOf: number;
  liquidity: LiquidityRow[];
  companies: CompanyStatements[];
  /** Adjusted daily closes per symbol, ascending; ~5 years up to asOf (older bars are ignored, later ones dropped). */
  closes: ReadonlyMap<string, readonly Close[]>;
  /** NIFTY 500. */
  benchmark: readonly Close[];
  /** Symbols demerged or merged in the ~20 months before asOf. Null: unknown (the flag is then not set). */
  restructured: ReadonlySet<string> | null;
  indexValuations: IndexValuationSeries[];
  /** Factor indices' daily closes (ascending). */
  factorCloses: Array<{ name: string; closes: readonly Close[] }>;
  /** Caveats the service already knows (missing data, stand-ins). */
  notes?: string[];
}
