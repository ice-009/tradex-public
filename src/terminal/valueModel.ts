import type { ValueBasketStats, ValueBucketId, ValueDip, ValueFlag, ValueList, ValueProfileId, ValueRow, ValueStrategy } from "@/core/value/types";
import { EXCLUDING_FLAGS } from "@/core/value/types";

// The Value panel's words, column accessors, filters and formatting (issue #105).
// Pure (no React), so the panel's components stay small and this is tested on its own.

// ------------------------------------------------------------------ words

export const STRATEGIES: Record<ValueStrategy, { short: string; name: string; explain: string }> = {
  magic: { short: "MF", name: "Magic Formula", explain: "Greenblatt's Magic Formula: top 15% on rank(EBIT/EV) + rank(ROCE)." },
  acquirer: { short: "AM", name: "Acquirer's Multiple", explain: "Carlisle's Acquirer's Multiple: top 15% on EBIT/EV." },
  piotroski: { short: "F", name: "Piotroski F-score", explain: "Piotroski: F-score of 8 or 9 among the cheapest 40% by P/B." },
  garp: { short: "PEG", name: "Lynch PEG", explain: "Lynch: P/E ÷ profit growth under 1, with ROCE above 15%, growth above 10% and TTM profit growing." },
  qv: { short: "QV", name: "Quality value composite", explain: "Top 15% on this screen's composite score (value, quality, trend, growth)." },
  hist_cheap: { short: "H", name: "Cheap vs own history", explain: "P/E under 0.75× its own median at recent fiscal year-ends, with ROCE above 15%." },
};
export const STRATEGY_ORDER: ValueStrategy[] = ["magic", "acquirer", "piotroski", "garp", "qv", "hist_cheap"];

export const FLAGS: Record<ValueFlag, { short: string; explain: string }> = {
  loss: { short: "losses", explain: "Loss-making over the last 12 months, or fewer than 3 profitable years of the last 4." },
  levered: { short: "debt", explain: "Debt/equity above 1, or interest cover below 3." },
  weak_fscore: { short: "weak F", explain: "Piotroski F-score of 3 or less." },
  cash_conv: { short: "cash conv.", explain: "Cash from operations under 50% of net profit over 3 years." },
  falling_knife: { short: "falling", explain: "More than 25% under its 200-day average with weak residual momentum." },
  restructured: { short: "restructured", explain: "Demerged or merged in the last ~20 months: the statements aren't comparable." },
  accruals: { short: "accruals", explain: "Profit far ahead of cash from operations (top decile of accruals): a warning only." },
  mscore: { short: "M-score", explain: "Beneish M-score above −1.78. Often just fast growth, but read the notes to the accounts. A warning only." },
  earnings_spike: { short: "profit spike", explain: "TTM profit more than 1.8× the 4-year average: a one-off or a cycle peak. A warning only." },
  one_off_profit: { short: "one-offs", explain: "Unusual items are more than 30% of TTM pre-tax profit: the P/E is flattered. A warning only." },
  unexplained_drop: { short: "big drop", explain: "Down more than 40% in a year and lagging the market badly: find out why before buying. A warning only." },
  thin_data: { short: "thin data", explain: "Fewer than 3 fiscal years of statements: the scores rest on little history. A warning only." },
};
export const isExcluding = (flag: ValueFlag) => EXCLUDING_FLAGS.includes(flag);

export const LISTS: Record<ValueList, { label: string; intro: string }> = {
  core: { label: "Large caps", intro: "Market cap above ₹20,000 cr, at least one published strategy agrees, P/E under 30, no commodity cyclicals or profit spikes." },
  small: {
    label: "Mid & small",
    intro: "₹1,500–20,000 cr market cap, at least ₹3 cr traded a day, at least one strategy agrees, P/E under 30. Read the annual report and check promoter pledges before buying.",
  },
  fin: {
    label: "Banks & financials",
    intro: "Banks, NBFCs and insurers ranked on their own: P/B per point of ROE, P/E and profit growth, with ROE of at least 12%. Credit quality (NPAs) isn't in the data.",
  },
  hist: { label: "Quality on sale", intro: "ROCE above 20% and a P/E at most 0.85× the stock's own median at recent fiscal year-ends. Not cheap in absolute terms, but cheap for these businesses." },
  dip: { label: "Dips", intro: "Good businesses 10–35% under their 52-week high, long trend still rising, near a support level." },
  cyclical: {
    label: "Cyclicals",
    intro: "Commodity, refining, shipping and metals names, plus any company whose TTM profit is far above its 4-year average. Cheapest on paper and the most likely value traps.",
  },
};
export const LIST_ORDER: ValueList[] = ["core", "small", "fin", "hist", "cyclical"];

export const BUCKET_ORDER: ValueBucketId[] = ["core", "hist", "fin", "small", "cyc"];

export const PROFILE_NOTES: Record<ValueProfileId, string> = {
  conservative: "Heavier in large caps, banks and dividend payers; 10% in small caps.",
  balanced: "A middle path: about a fifth in mid and small caps.",
  aggressive: "40% in mid and small caps: more upside if they re-rate, deeper falls when they don't.",
};

// ------------------------------------------------------------------ formatting

const MINUS = "−";
const finite = (value: number | null | undefined): value is number => value !== null && value !== undefined && Number.isFinite(value);

/** A fraction as a percentage: 0.123 → "12%"; `signed` adds "+". */
export function pct(value: number | null | undefined, digits = 0, signed = false): string {
  if (!finite(value)) return "–";
  const text = Math.abs(value * 100).toFixed(digits);
  const zero = Number(text) === 0;
  return `${value < 0 && !zero ? MINUS : signed && value > 0 && !zero ? "+" : ""}${text}%`;
}

/** A plain number with `digits` decimals ("–" when missing). */
export function num(value: number | null | undefined, digits = 1): string {
  if (!finite(value)) return "–";
  const text = Math.abs(value).toFixed(digits);
  return `${value < 0 && Number(text) !== 0 ? MINUS : ""}${text}`;
}

/** Whole rupees, Indian grouping: 500000 → "₹5,00,000". */
export const inr = (value: number) => `₹${Math.round(value).toLocaleString("en-IN")}`;

/** ₹ crore: 227364 → "2.27 L cr", 4500 → "4,500 cr". */
export function crore(value: number | null | undefined): string {
  if (!finite(value)) return "–";
  return value >= 100_000 ? `${(value / 100_000).toFixed(2)} L cr` : `${Math.round(value).toLocaleString("en-IN")} cr`;
}

/** A share price: two decimals under ₹100, one above. */
export const price = (value: number | null | undefined) =>
  finite(value) ? value.toLocaleString("en-IN", { minimumFractionDigits: value < 100 ? 2 : 1, maximumFractionDigits: value < 100 ? 2 : 1 }) : "–";

/** Day key → "2 Dec 2026". */
export const dayLabel = (key: number, year = true) =>
  new Date(key).toLocaleDateString("en-IN", { day: "numeric", month: "short", ...(year ? { year: "numeric" } : {}), timeZone: "UTC" });

/** Day key → "Feb 2027". */
export const monthLabel = (key: number) => new Date(key).toLocaleDateString("en-IN", { month: "short", year: "numeric", timeZone: "UTC" });

/** 1 → "1st", 13 → "13th", 22 → "22nd". */
export function ordinal(n: number): string {
  const r = Math.round(n);
  const teen = r % 100 >= 11 && r % 100 <= 13;
  return `${r}${teen ? "th" : ["th", "st", "nd", "rd"][r % 10] ?? "th"}`;
}

/** "is-up" / "is-down" for a signed value. */
export const tone = (value: number | null | undefined) => (!finite(value) || value === 0 ? "" : value > 0 ? "is-up" : "is-down");

// ------------------------------------------------------------------ sorting

export type ColumnKey =
  | "name"
  | "industry"
  | "marketCap"
  | "pe"
  | "pb"
  | "ebitEv"
  | "fcfYield"
  | "dividendYield"
  | "roce"
  | "roe"
  | "debtEquity"
  | "fscore"
  | "peVsHistory"
  | "ttmGrowth"
  | "ret1y"
  | "score"
  | "screens"
  | "support";

/** The value a column sorts on (null sorts last either way). */
export const SORT_VALUE: Record<ColumnKey, (row: ValueRow) => number | string | null> = {
  name: (r) => r.symbol,
  industry: (r) => r.industry || r.sector,
  marketCap: (r) => r.marketCap,
  pe: (r) => r.pe,
  pb: (r) => r.pb,
  ebitEv: (r) => r.ebitEv,
  fcfYield: (r) => r.fcfYield,
  dividendYield: (r) => r.dividendYield,
  roce: (r) => r.roce3y,
  roe: (r) => r.roe3y,
  debtEquity: (r) => r.debtEquity,
  fscore: (r) => r.fscore,
  peVsHistory: (r) => r.peVsHistory,
  ttmGrowth: (r) => r.ttmGrowth,
  ret1y: (r) => r.ret1y,
  score: (r) => r.scores.total,
  // More strategies first; the score breaks ties.
  screens: (r) => r.strategies.length + (r.scores.total ?? 0) / 10,
  // The nearest support's distance (Dip finder); no dip sorts last.
  support: (r) => nearestDistance(r.dip),
};

/** Last close against the nearest support (the smallest |distance|), or null without a dip or supports. */
export function nearestDistance(dip: ValueDip | null | undefined): number | null {
  if (!dip?.supports?.length) return null;
  return dip.supports.reduce((best, level) => (Math.abs(level.distance) < Math.abs(best) ? level.distance : best), dip.supports[0].distance);
}

/** Text columns start A→Z; numbers start high→low, except distances, where nearest first is the useful start. */
export const TEXT_COLUMNS: ReadonlySet<ColumnKey> = new Set(["name", "industry"]);
export const ASCENDING_FIRST: ReadonlySet<ColumnKey> = new Set([...TEXT_COLUMNS, "support"]);

export interface Sort {
  key: ColumnKey;
  /** 1 ascending, −1 descending. */
  dir: 1 | -1;
}

export function sortRows(rows: readonly ValueRow[], sort: Sort): ValueRow[] {
  const get = SORT_VALUE[sort.key];
  return rows
    .map((row, index) => ({ row, index, value: get(row) }))
    .sort((a, b) => {
      const x = a.value;
      const y = b.value;
      if (x === null && y === null) return a.index - b.index;
      if (x === null) return 1;
      if (y === null) return -1;
      const order = typeof x === "string" && typeof y === "string" ? x.localeCompare(y) : x < y ? -1 : x > y ? 1 : 0;
      return order * sort.dir || a.index - b.index;
    })
    .map((entry) => entry.row);
}

/** Clicking a column: the same one flips, a new one starts in its natural direction. */
export const nextSort = (current: Sort, key: ColumnKey): Sort =>
  current.key === key ? { key, dir: current.dir === 1 ? -1 : 1 } : { key, dir: ASCENDING_FIRST.has(key) ? 1 : -1 };

// ------------------------------------------------------------------ explore filters

export type SizeBand = "" | "L" | "M" | "S";
export const SIZE_BANDS: Array<{ id: Exclude<SizeBand, "">; label: string }> = [
  { id: "L", label: "Large (≥ ₹20,000 cr)" },
  { id: "M", label: "Mid (₹5,000–20,000 cr)" },
  { id: "S", label: "Small (< ₹5,000 cr)" },
];
export const sizeOf = (row: ValueRow): Exclude<SizeBand, ""> => (row.marketCap >= 20_000 ? "L" : row.marketCap >= 5_000 ? "M" : "S");

export interface ExploreFilters {
  query: string;
  sector: string;
  size: SizeBand;
  kind: "" | "nonfin" | "fin";
  /** Every one of these must pick the stock. */
  strategies: ValueStrategy[];
  hideFlagged: boolean;
  /** A theme's id (Themes tab → Explore): only its members. */
  theme: string;
  /** Dip finder (issue #113): "" every company, "any" any in a dip, else that dip state only. */
  dip: DipFilter;
}

export type DipFilter = "" | "any" | ValueDip["state"];
export const DIP_FILTERS: Array<{ id: Exclude<DipFilter, "">; label: string }> = [
  { id: "any", label: "In a dip (any state)" },
  { id: "turning", label: "Turning up at support" },
  { id: "at_support", label: "At support" },
  { id: "pullback", label: "Pullback above support" },
  { id: "broken", label: "Broken support" },
  { id: "knife", label: "Falling knife" },
];

export const DEFAULT_FILTERS: ExploreFilters = { query: "", sector: "", size: "", kind: "", strategies: [], hideFlagged: true, theme: "", dip: "" };

/** `themeSymbols`: the chosen theme's members (ignored when no theme is chosen). */
export function filterRows(rows: readonly ValueRow[], filters: ExploreFilters, themeSymbols?: ReadonlySet<string> | null): ValueRow[] {
  const query = filters.query.trim().toLowerCase();
  const theme = filters.theme ? (themeSymbols ?? new Set<string>()) : null;
  return rows.filter(
    (row) =>
      (!query || row.symbol.toLowerCase().includes(query) || row.name.toLowerCase().includes(query)) &&
      (!theme || theme.has(row.symbol)) &&
      (!filters.sector || row.sector === filters.sector) &&
      (!filters.size || sizeOf(row) === filters.size) &&
      (!filters.kind || (filters.kind === "fin") === row.financial) &&
      (!filters.hideFlagged || row.passes) &&
      (!filters.dip || (row.dip ? filters.dip === "any" || row.dip.state === filters.dip : false)) &&
      filters.strategies.every((strategy) => row.strategies.includes(strategy)),
  );
}

export const sectorsOf = (rows: readonly ValueRow[]) => [...new Set(rows.map((row) => row.sector).filter(Boolean))].sort();

// ------------------------------------------------------------------ plan

/** Each sector's share of the portfolio, largest first. */
export function sectorExposure(holdings: ReadonlyArray<{ symbol: string; weight: number }>, rowOf: (symbol: string) => ValueRow | undefined): Array<{ sector: string; weight: number }> {
  const totals = new Map<string, number>();
  for (const { symbol, weight } of holdings) {
    const sector = rowOf(symbol)?.sector || "Other";
    totals.set(sector, (totals.get(sector) ?? 0) + weight);
  }
  return [...totals].map(([sector, weight]) => ({ sector, weight })).sort((a, b) => b.weight - a.weight || a.sector.localeCompare(b.sector));
}

/** The sector cap the model portfolio keeps to. */
export const SECTOR_CAP = 0.25;

/** The hindsight chart's caption, from the numbers: whether the basket lagged or led and fell harder or softer. Never a backtest. */
export function hindsightCaption(stats: ValueBasketStats): string {
  const parts: string[] = [];
  if (stats.ret3y !== null && stats.benchRet3y !== null) {
    const gap = stats.ret3y - stats.benchRet3y;
    parts.push(
      Math.abs(gap) < 0.01
        ? `kept pace with NIFTY 500 over 3 years (${pct(stats.ret3y, 0, true)} vs ${pct(stats.benchRet3y, 0, true)})`
        : `${gap < 0 ? "lagged" : "beat"} NIFTY 500 over 3 years (${pct(stats.ret3y, 0, true)} vs ${pct(stats.benchRet3y, 0, true)})`,
    );
  }
  if (stats.maxDrawdown3y !== null && stats.benchMaxDrawdown3y !== null) {
    const harder = stats.maxDrawdown3y < stats.benchMaxDrawdown3y - 0.005;
    const softer = stats.maxDrawdown3y > stats.benchMaxDrawdown3y + 0.005;
    parts.push(
      `${harder ? "fell harder" : softer ? "fell less" : "fell about as far"} in their worst stretch (${pct(stats.maxDrawdown3y, 0)} vs ${pct(stats.benchMaxDrawdown3y, 0)})`,
    );
  }
  const lagged = stats.ret3y !== null && stats.benchRet3y !== null && stats.ret3y < stats.benchRet3y;
  const beat = stats.ret3y !== null && stats.benchRet3y !== null && stats.ret3y > stats.benchRet3y;
  const harder = stats.maxDrawdown3y !== null && stats.benchMaxDrawdown3y !== null && stats.maxDrawdown3y < stats.benchMaxDrawdown3y - 0.005;
  const softer = stats.maxDrawdown3y !== null && stats.benchMaxDrawdown3y !== null && stats.maxDrawdown3y > stats.benchMaxDrawdown3y + 0.005;
  // "but" when the two halves pull apart (beat but fell harder; lagged but fell less).
  const joint = (beat && harder) || (lagged && softer) ? " but " : " and ";
  const what = parts.length ? `Today's picks ${parts.join(joint)}. ` : "";
  return (
    `${what}These are today's picks run back in time, so this is not a backtest of the method: it shows how the stocks move together.` +
    (lagged ? " Lagging the market is partly why they are cheap now; expect deeper falls than the index when foreign investors sell." : "")
  );
}
