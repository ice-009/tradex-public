import type { IndexValuation, ValueCompany, ValueList, ValueRow, ValueTheme } from "@/core/value/types";
import { crore, num, pct } from "./valueModel";

// The Value panel's derived views (issue #105, round 2): today's best ideas,
// the market's temperature, the value map's groups and quadrants, the sector
// grid, themes, the compare table and the drawer's statement history. Pure (no
// React), tested in valueInsights.test.ts. Round-2 fields may be missing from
// an older screen (or null): everything here reads them defensively.

const finite = (value: number | null | undefined): value is number => value !== null && value !== undefined && Number.isFinite(value);

/** The median of the finite values, or null when there are none. */
export function median(values: ReadonlyArray<number | null | undefined>): number | null {
  const sorted = values.filter(finite).sort((a, b) => a - b);
  if (!sorted.length) return null;
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

// ------------------------------------------------------------------ best ideas

/** Lists an idea may come from: not "cyclical" — the screen itself calls those the likeliest value traps. */
const IDEA_LISTS: readonly ValueList[] = ["core", "small", "fin", "hist"];
/** Warnings that keep a company out of the headline ideas (they stay visible in Explore and the lists). */
const IDEA_WARNINGS: readonly ValueRow["flags"][number][] = ["earnings_spike", "one_off_profit", "unexplained_drop", "thin_data"];

/**
 * Today's best ideas for the Overview: companies that pass the red flags, sit
 * on a non-cyclical shortlist, carry no profit-quality warning and are picked
 * by at least one strategy; highest composite score first, at most one per
 * industry so the cards aren't six steel makers. Commodity names and peak-cycle
 * profits are left to the Cyclicals list rather than headlined.
 */
export function bestIdeas(rows: readonly ValueRow[], count = 6): ValueRow[] {
  const candidates = rows
    .filter(
      (row) =>
        row.passes &&
        !row.cyclical &&
        row.lists.some((list) => IDEA_LISTS.includes(list)) &&
        !row.flags.some((flag) => IDEA_WARNINGS.includes(flag)) &&
        row.strategies.length > 0 &&
        finite(row.scores.total),
    )
    .sort((a, b) => b.scores.total! - a.scores.total! || b.strategies.length - a.strategies.length || a.symbol.localeCompare(b.symbol));
  const out: ValueRow[] = [];
  const industries = new Set<string>();
  for (const row of candidates) {
    const industry = row.industry || row.sector;
    if (industries.has(industry)) continue;
    industries.add(industry);
    out.push(row);
    if (out.length === count) return out;
  }
  // Too few industries: fill with the next best regardless.
  for (const row of candidates) {
    if (out.length === count) break;
    if (!out.includes(row)) out.push(row);
  }
  return out;
}

/** The line an idea leads with: the engine's first thesis line, else one built from the numbers. */
export function ideaLine(row: ValueRow): string {
  const thesis = row.thesis?.find((line) => line.trim());
  if (thesis) return thesis;
  const parts: string[] = [];
  if (finite(row.pe) && finite(row.peVsHistory) && finite(row.peHistory) && row.peVsHistory < 0.95) {
    parts.push(`P/E ${num(row.pe)}, ${pct(1 - row.peVsHistory)} under its usual ${num(row.peHistory)}`);
  } else if (finite(row.pe)) {
    parts.push(`P/E ${num(row.pe)}`);
  }
  if (row.financial) {
    if (finite(row.roe3y)) parts.push(`ROE ${pct(row.roe3y)}`);
    if (finite(row.pb)) parts.push(`P/B ${num(row.pb, 2)}`);
  } else {
    if (finite(row.roce3y)) parts.push(`ROCE ${pct(row.roce3y)}`);
    if (finite(row.fcfYield) && row.fcfYield > 0) parts.push(`FCF yield ${pct(row.fcfYield, 1)}`);
  }
  if (finite(row.fscore) && row.fscore >= 7) parts.push(`F-score ${Math.round(row.fscore)}`);
  return parts.join(" · ");
}

// ------------------------------------------------------------------ market temperature

/** The indices the Overview reads the market's temperature from, in order; within a slot, the first name found wins. */
export const TEMPERATURE_INDICES: ReadonlyArray<{ label: string; names: RegExp[] }> = [
  { label: "Nifty 50", names: [/^nifty 50$/i] },
  { label: "Nifty Bank", names: [/^nifty bank$/i] },
  { label: "Smallcaps", names: [/^nifty smallcap 250$/i, /^nifty smallcap 100$/i] },
];

export function temperatureIndices(indices: readonly IndexValuation[]): IndexValuation[] {
  return TEMPERATURE_INDICES.flatMap(({ names }) => {
    for (const name of names) {
      const found = indices.find((index) => name.test(index.name.trim()));
      if (found) return [found];
    }
    return [];
  });
}

/** A P/E percentile (0 = cheapest in 10 years) in words. */
export function temperatureWord(percentile: number | null | undefined): string {
  if (!finite(percentile)) return "no history";
  if (percentile <= 20) return "cheap for its decade";
  if (percentile <= 40) return "cheaper than usual";
  if (percentile < 60) return "about usual";
  if (percentile < 80) return "dearer than usual";
  return "dear for its decade";
}

// ------------------------------------------------------------------ the value map

/** Colour groups on the map: three validated hues and a neutral grey (a scatter takes at most three hues). */
export type MapGroup = "core" | "small" | "fin" | "other";
export const MAP_GROUPS: Record<MapGroup, string> = {
  core: "Large caps list",
  small: "Mid & small list",
  fin: "Financials list",
  other: "Other scored",
};
export const MAP_GROUP_ORDER: MapGroup[] = ["core", "small", "fin", "other"];

export function mapGroupOf(row: ValueRow): MapGroup {
  if (row.lists.includes("core")) return "core";
  if (row.lists.includes("small")) return "small";
  if (row.lists.includes("fin")) return "fin";
  return "other";
}

export type Quadrant = "cheap_good" | "good" | "cheap" | "neither";
export const QUADRANTS: Record<Quadrant, { label: string; explain: string }> = {
  cheap_good: { label: "Cheap & good", explain: "Top half on value and on quality: where the screen looks first." },
  good: { label: "Good, not cheap", explain: "Strong businesses the market already prices fully." },
  cheap: { label: "Cheap, weaker", explain: "Low prices on weaker businesses: the classic value traps live here." },
  neither: { label: "Neither", explain: "Bottom half on both value and quality." },
};

/** Which quadrant a company sits in (scores split at 0.5); null without both scores. */
export function quadrantOf(row: ValueRow): Quadrant | null {
  const { value, quality } = row.scores;
  if (!finite(value) || !finite(quality)) return null;
  return value >= 0.5 ? (quality >= 0.5 ? "cheap_good" : "cheap") : quality >= 0.5 ? "good" : "neither";
}

/** Bubble radius for a market cap: area grows with the cap, between `min` and `max` px. */
export function bubbleRadius(marketCap: number, maxMarketCap: number, min = 3, max = 16): number {
  if (!(maxMarketCap > 0) || !(marketCap > 0)) return min;
  return min + (max - min) * Math.sqrt(Math.min(1, marketCap / maxMarketCap));
}

/** The point nearest to (x, y) within `reach` px, or −1. */
export function nearestPoint(points: ReadonlyArray<{ x: number; y: number }>, x: number, y: number, reach = 24): number {
  let best = -1;
  let bestDist = reach * reach;
  points.forEach((point, index) => {
    const d = (point.x - x) ** 2 + (point.y - y) ** 2;
    if (d <= bestDist) {
      best = index;
      bestDist = d;
    }
  });
  return best;
}

// ------------------------------------------------------------------ sector grid

export interface SectorCell {
  sector: string;
  count: number;
  passing: number;
  value: number | null;
  quality: number | null;
  ret1y: number | null;
  pe: number | null;
}

/** Each sector's medians (sectors with at least `minCount` scored companies), cheapest (highest median value score) first. */
export function sectorGrid(rows: readonly ValueRow[], minCount = 3): SectorCell[] {
  const groups = new Map<string, ValueRow[]>();
  for (const row of rows) {
    const sector = row.sector || "Other";
    groups.set(sector, [...(groups.get(sector) ?? []), row]);
  }
  return [...groups]
    .filter(([, members]) => members.length >= minCount)
    .map(([sector, members]) => ({
      sector,
      count: members.length,
      passing: members.filter((row) => row.passes).length,
      value: median(members.map((row) => row.scores.value)),
      quality: median(members.map((row) => row.scores.quality)),
      ret1y: median(members.map((row) => row.ret1y)),
      pe: median(members.map((row) => (finite(row.pe) && row.pe > 0 ? row.pe : null))),
    }))
    .sort((a, b) => (b.value ?? -1) - (a.value ?? -1) || a.sector.localeCompare(b.sector));
}

// ------------------------------------------------------------------ themes

export interface ThemeView {
  theme: ValueTheme;
  /** Scored members, best composite first. */
  members: ValueRow[];
  passing: number;
}

export function themeViews(themes: readonly ValueTheme[] | undefined, rowOf: (symbol: string) => ValueRow | undefined): ThemeView[] {
  return (themes ?? []).map((theme) => {
    const members = theme.symbols
      .map(rowOf)
      .filter((row): row is ValueRow => Boolean(row))
      .sort((a, b) => (b.scores.total ?? -1) - (a.scores.total ?? -1) || a.symbol.localeCompare(b.symbol));
    return { theme, members, passing: members.filter((row) => row.passes).length };
  });
}

// ------------------------------------------------------------------ compare

export interface CompareMetric {
  key: string;
  label: string;
  title?: string;
  get: (row: ValueRow) => number | null;
  format: (value: number | null) => string;
  /** Which end is better (the cell is marked); null = neither. */
  better: "high" | "low" | null;
}

const posPe = (value: number | null) => (finite(value) && value > 0 ? value : null);

export const COMPARE_METRICS: CompareMetric[] = [
  { key: "marketCap", label: "Market cap", get: (r) => r.marketCap, format: (v) => (finite(v) ? `₹${crore(v)}` : "–"), better: null },
  { key: "pe", label: "P/E", get: (r) => posPe(r.pe), format: (v) => num(v), better: "low" },
  { key: "peClean", label: "P/E ex one-offs", title: "P/E on TTM profit without unusual items", get: (r) => posPe(r.peClean ?? null), format: (v) => num(v), better: "low" },
  { key: "peVsHistory", label: "P/E vs own", title: "Below 1 = cheaper than its usual P/E", get: (r) => r.peVsHistory, format: (v) => num(v, 2), better: "low" },
  { key: "pb", label: "P/B", get: (r) => r.pb, format: (v) => num(v, 2), better: "low" },
  { key: "ebitEv", label: "EBIT/EV", get: (r) => r.ebitEv, format: (v) => pct(v, 1), better: "high" },
  { key: "fcfYield", label: "FCF yield", get: (r) => r.fcfYield, format: (v) => pct(v, 1), better: "high" },
  { key: "shareholderYield", label: "Shareholder yield", title: "Dividends + net buybacks ÷ market cap", get: (r) => r.shareholderYield ?? null, format: (v) => pct(v, 1), better: "high" },
  { key: "roce3y", label: "ROCE 3y", get: (r) => r.roce3y, format: (v) => pct(v), better: "high" },
  { key: "roe3y", label: "ROE 3y", get: (r) => r.roe3y, format: (v) => pct(v), better: "high" },
  { key: "debtEquity", label: "Debt/equity", get: (r) => r.debtEquity, format: (v) => num(v, 2), better: "low" },
  { key: "fscore", label: "F-score", get: (r) => r.fscore, format: (v) => (finite(v) ? String(Math.round(v)) : "–"), better: "high" },
  { key: "revenueCagr", label: "Revenue CAGR", get: (r) => r.revenueCagr, format: (v) => pct(v, 0, true), better: "high" },
  { key: "quarterProfitYoy", label: "Last quarter profit YoY", get: (r) => r.quarterProfitYoy ?? null, format: (v) => pct(v, 0, true), better: "high" },
  { key: "ret1y", label: "1y return", get: (r) => r.ret1y, format: (v) => pct(v, 0, true), better: null },
  { key: "maxDrawdown3y", label: "Worst fall, 3y", get: (r) => r.maxDrawdown3y, format: (v) => pct(v), better: "high" },
  { key: "deliveryPct", label: "Delivery %", title: "Share of traded volume taken into demat, last 60 sessions", get: (r) => r.deliveryPct ?? null, format: (v) => pct(v), better: null },
];

/** The column indices holding the best value of a metric (ties all win); empty when fewer than two have a value. */
export function bestColumns(rows: readonly ValueRow[], metric: CompareMetric): Set<number> {
  if (!metric.better) return new Set();
  const values = rows.map((row) => metric.get(row));
  const present = values.filter(finite);
  if (present.length < 2) return new Set();
  const target = metric.better === "high" ? Math.max(...present) : Math.min(...present);
  return new Set(values.flatMap((value, index) => (value === target ? [index] : [])));
}

/** Pin or unpin a symbol for Compare (at most `max`, oldest dropped first). */
export function togglePin(pinned: readonly string[], symbol: string, max = 4): string[] {
  if (pinned.includes(symbol)) return pinned.filter((s) => s !== symbol);
  return [...pinned, symbol].slice(-max);
}

// ------------------------------------------------------------------ statement history

const DAY_MS = 86_400_000;

/** Each quarter's net profit against the same quarter a year earlier (oldest first); null where the earlier quarter is missing or not a profit. */
export function quarterlyYoy(quarterly: ValueCompany["quarterly"]): Array<{ end: number; netIncome: number | null; yoy: number | null }> {
  const sorted = [...quarterly].sort((a, b) => a.end - b.end);
  return sorted.map((quarter) => {
    const prior = sorted.find((q) => Math.abs(q.end - (quarter.end - 365 * DAY_MS)) <= 20 * DAY_MS);
    const yoy = finite(quarter.netIncome) && prior && finite(prior.netIncome) && prior.netIncome > 0 ? quarter.netIncome / prior.netIncome - 1 : null;
    return { end: quarter.end, netIncome: quarter.netIncome, yoy };
  });
}

/** A fiscal year's label by the year it ends in: 31 Mar 2026 → "FY26"; a calendar-year company's 31 Dec 2025 → "FY25". */
export function fiscalYearLabel(end: number): string {
  return `FY${String(new Date(end).getUTCFullYear() % 100).padStart(2, "0")}`;
}

/** Indian fiscal quarter label for a quarter end: 30 Sep 2026 → "Q2 FY27". */
export function fiscalQuarterLabel(end: number): string {
  const date = new Date(end);
  const month = date.getUTCMonth();
  const q = month <= 2 ? 4 : month <= 5 ? 1 : month <= 8 ? 2 : 3;
  const fy = month <= 2 ? date.getUTCFullYear() : date.getUTCFullYear() + 1;
  return `Q${q} FY${String(fy % 100).padStart(2, "0")}`;
}

/** ₹ crore with a real minus sign, for chart labels: 2,27,364 → "2.27 L cr", 12,345 → "12,345 cr", −45 → "−45 cr". */
export function croreShort(value: number | null | undefined): string {
  if (!finite(value)) return "–";
  const sign = value < 0 ? "−" : "";
  const abs = Math.abs(value);
  if (abs >= 100_000) return `${sign}${(abs / 100_000).toFixed(2)} L cr`;
  return `${sign}${Math.round(abs).toLocaleString("en-IN")} cr`;
}

// ------------------------------------------------------------------ lists at a glance

/** Each shortlist's size and its best few names. */
export function listLeaders(rows: readonly ValueRow[], lists: readonly ValueList[], top = 3): Array<{ list: ValueList; count: number; leaders: ValueRow[] }> {
  return lists.map((list) => {
    const members = rows.filter((row) => row.lists.includes(list)).sort((a, b) => (b.scores.total ?? -1) - (a.scores.total ?? -1));
    return { list, count: members.length, leaders: members.slice(0, top) };
  });
}
