import type { ValueFlag, ValueList, ValueRow } from "./types";

// The shortlists (issue #105), ported from the research run's report.py.
// Each is a ranked, capped list of symbols; a row's `lists` says which it is on.
//
//  - core: non-financials passing the flags, market cap ≥ ₹20,000 cr, not
//    cyclical, no earnings spike, picked by ≥ 1 strategy, P/E < 30; by total.
//  - small: the same at ₹1,500–20,000 cr with ≥ ₹3 cr traded a day.
//  - cyclical: passing non-financials in a commodity industry or with an
//    earnings spike; by total.
//  - hist: non-financials with market cap > ₹15,000 cr, ROCE 3y > 20%,
//    P/E < 0.85 × its own history and a profit, not a falling knife, a loss
//    or a spike (other flags allowed, as in the reference); cheapest against
//    history first.
//  - fin: financials passing the flags with ROE 3y ≥ 12% and a positive P/E; by total.
//
// The reference also dropped five names by hand after reading their news. A
// screen can't read news, so two warnings stand in where the numbers show
// the problem: a company with one_off_profit (unusual items > 30% of pre-tax
// profit: ASHOKA) or unexplained_drop (> 40% down in a year with residual
// momentum < −2: PGHH) is on no list. Both underperformed the universe over
// the following 3–12 months in the point-in-time check
// (docs/research/value-screen.md); they stay in Explore, flagged.

export const LIST_SIZES: Record<ValueList, number> = { core: 15, small: 20, cyclical: 12, hist: 14, fin: 14, dip: 25 };
/** Warnings that keep a company off every list (see the file comment). */
export const LIST_EXCLUDING: readonly ValueFlag[] = ["one_off_profit", "unexplained_drop"];
const LIST_ORDER: readonly ValueList[] = ["core", "small", "fin", "hist", "cyclical"];

const byTotal = (a: ValueRow, b: ValueRow) => (b.scores.total ?? -Infinity) - (a.scores.total ?? -Infinity) || a.symbol.localeCompare(b.symbol);
const lt = (value: number | null, limit: number) => value !== null && value < limit;
const gt = (value: number | null, limit: number) => value !== null && value > limit;

/** Each list's symbols, best first (`capped` false: every company that qualifies). Rows must carry unrounded numbers. */
export function buildLists(all: readonly ValueRow[], capped = true): Record<ValueList, string[]> {
  const rows = all.filter((row) => !row.flags.some((flag) => LIST_EXCLUDING.includes(flag)));
  const nonFin = rows.filter((row) => !row.financial);
  const ok = nonFin.filter((row) => row.passes);
  const spike = (row: ValueRow) => row.flags.includes("earnings_spike");
  const picked = (row: ValueRow) => row.strategies.length >= 1 && lt(row.pe, 30) && !row.cyclical && !spike(row);
  const take = (list: ValueList, candidates: ValueRow[], order = byTotal) => candidates.sort(order).slice(0, capped ? LIST_SIZES[list] : undefined).map((row) => row.symbol);
  return {
    core: take(
      "core",
      ok.filter((row) => row.marketCap >= 20_000 && picked(row)),
    ),
    small: take(
      "small",
      ok.filter((row) => row.marketCap >= 1_500 && row.marketCap < 20_000 && row.turnover >= 3 && picked(row)),
    ),
    cyclical: take(
      "cyclical",
      ok.filter((row) => row.cyclical || spike(row)),
    ),
    hist: take(
      "hist",
      nonFin.filter((row) => row.marketCap > 15_000 && gt(row.roce3y, 0.2) && lt(row.peVsHistory, 0.85) && gt(row.pe, 0) && !row.flags.some((flag) => flag === "falling_knife" || flag === "loss" || flag === "earnings_spike")),
      (a, b) => a.peVsHistory! - b.peVsHistory! || a.symbol.localeCompare(b.symbol),
    ),
    fin: take(
      "fin",
      rows.filter((row) => row.financial && row.passes && row.roe3y !== null && row.roe3y >= 0.12 && gt(row.pe, 0)),
    ),
    dip: [], // Dip finder (issue #113): filled by the engine
  };
}

/** Sets each row's `lists` from the lists' members. */
export function markLists(rows: ValueRow[], lists: Record<ValueList, string[]>): void {
  const membership = new Map<string, ValueList[]>();
  for (const list of LIST_ORDER) for (const symbol of lists[list]) membership.set(symbol, [...(membership.get(symbol) ?? []), list]);
  for (const row of rows) row.lists = membership.get(row.symbol) ?? [];
}
