import type { Close, IndexValuationSeries } from "./inputs";
import { maxDrawdown } from "./priceFactors";
import { median } from "./stats";
import type { FactorReturn, IndexValuation } from "./types";

// The Market tab of the value screen (issue #105), ported from the research
// run's notes.py and factors.py:
//
//  - Index valuations: an NSE index's P/E on the day against its own last 10
//    years (NSE's daily index file, so from 2012 at the earliest): the median
//    and the percentile (share of days with a lower P/E, 0–100). Needs a P/E
//    within a week of the day and 250 days of P/E in the window.
//  - Factor returns: an index's annualised price return over 1, 3, 5 and 10
//    years (null when its history doesn't reach back that far) and its worst
//    drawdown over 5 years. Price indices: dividends are not included.

/** Indices whose P/E the Market tab places in their 10-year range (NSE's names). */
export const VALUATION_INDICES: readonly string[] = ["Nifty 50", "Nifty Next 50", "Nifty Midcap 150", "Nifty Smallcap 100", "Nifty Smallcap 250", "Nifty Bank", "Nifty Private Bank", "Nifty PSU Bank", "Nifty Financial Services", "Nifty IT", "Nifty FMCG", "Nifty Auto", "Nifty Pharma", "NIFTY500 Value 50"];
/** Factor and size indices whose returns the Market tab compares (NSE's names). */
export const FACTOR_INDICES: readonly string[] = ["Nifty 500", "Nifty 50", "Nifty Midcap 150", "Nifty Smallcap 250", "NIFTY500 Value 50", "NIFTY100 Quality 30", "NIFTY200 Quality 30", "NIFTY Midcap150 Quality 50", "Nifty200 Momentum 30", "Nifty Alpha 50", "Nifty Low Volatility 50", "NIFTY Alpha Quality Value Low-Volatility 30"];

const DAY_MS = 86_400_000;
const WINDOW_MS = 10 * 365 * DAY_MS;
const MAX_STALE_MS = 7 * DAY_MS;
const MIN_POINTS = 250;
const YEARS = [1, 3, 5, 10] as const;

/** The same calendar date `years` earlier (29 Feb → 28 Feb), as pandas' DateOffset. */
export function yearsBefore(day: number, years: number): number {
  const date = new Date(day);
  const target = new Date(Date.UTC(date.getUTCFullYear() - years, date.getUTCMonth(), 1));
  const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  return Date.UTC(target.getUTCFullYear(), target.getUTCMonth(), Math.min(date.getUTCDate(), lastDay));
}

/** An index's P/E on `asOf` against its last 10 years; null when the data can't say. */
export function indexValuation(series: IndexValuationSeries, asOf: number): IndexValuation | null {
  const points: Array<{ day: number; pe: number; pb: number | null; dy: number | null }> = [];
  series.days.forEach((day, i) => {
    const pe = series.pe[i];
    if (day <= asOf && pe !== null && pe !== undefined && pe > 0) points.push({ day, pe, pb: series.pb[i] ?? null, dy: series.dy[i] ?? null });
  });
  points.sort((a, b) => a.day - b.day);
  const now = points.at(-1);
  if (!now || asOf - now.day > MAX_STALE_MS) return null;
  const window = points.filter((point) => point.day >= now.day - WINDOW_MS);
  if (window.length < MIN_POINTS) return null;
  const cheaper = window.filter((point) => point.pe < now.pe).length;
  return {
    name: series.name,
    pe: now.pe,
    pb: now.pb,
    // NSE prints the dividend yield in percent.
    dividendYield: now.dy === null ? null : now.dy / 100,
    medianPe10y: median(window.map((point) => point.pe)),
    percentile: Math.round((100 * cheaper) / window.length),
    since: window[0].day,
  };
}

/** Last close on or before `day` in ascending closes, or null. */
function closeBefore(closes: readonly Close[], day: number): number | null {
  let found: number | null = null;
  for (const close of closes) {
    if (close.t > day) break;
    found = close.c;
  }
  return found;
}

/** An index's annualised returns and 5-year drawdown up to `asOf`; null without closes. */
export function factorReturn(name: string, all: readonly Close[], asOf: number): FactorReturn | null {
  const closes = all.filter((close) => close.t <= asOf && close.c > 0);
  const last = closes.at(-1);
  if (!last) return null;
  const annualised = (years: number) => {
    const start = closeBefore(closes, yearsBefore(last.t, years));
    return start ? (last.c / start) ** (1 / years) - 1 : null;
  };
  const [ret1y, ret3y, ret5y, ret10y] = YEARS.map(annualised);
  const fiveYears = closes.filter((close) => close.t >= yearsBefore(last.t, 5)).map((close) => close.c);
  return { name, ret1y, ret3y, ret5y, ret10y, maxDrawdown5y: fiveYears.length > 1 ? maxDrawdown(fiveYears) : null };
}
