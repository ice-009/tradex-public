import type { Close } from "./inputs";
import { compound, covariance, mean, std } from "./stats";

// Price factors of the value screen (issue #105), ported from the research
// run's quant.py: returns, volatility, beta to NIFTY 500, distance from the
// 52-week high and the 200-day average, the 3-year drawdown and
// Blitz–Huij–Martens residual momentum.
//
// Everything is measured on one session calendar (every day any stock or the
// benchmark traded in the window, as the reference's pivot did), so windows
// mean the same thing for every stock: "the last 252 sessions" are the
// market's last 252 sessions, and a stock that didn't trade on some of them
// has gaps there.
//
//  - A stock's return on a session is its close ÷ its previous close in the
//    window − 1 (NaN on sessions it didn't trade, and on its first). Closes
//    are adjusted for splits, bonuses and demergers, so those aren't moves;
//    a move over 60% that no factor explains (a relisting, a bad print) is
//    dropped (NaN), as in the reference.
//  - A compounded return over a window needs prices on 80% of its sessions.
//  - The price path compounds the returns with gaps as no move.
//  - Residual momentum: the window is cut into 21-session blocks from its
//    start; the last 37 block returns are regressed on NIFTY 500's; the sum of
//    the residuals of the 12 blocks before the last ÷ their standard
//    deviation. Needs 500 sessions of returns.

/** Calendar days of history the price factors look at (the reference's 3.3 years). */
export const PRICE_WINDOW_DAYS = Math.floor(3.3 * 365);
/** Returns a stock needs in the window to be screened: about a year of trading. */
export const MIN_HISTORY = 260;
const MAX_MOVE = 0.6;
const BLOCK = 21;
const MAX_BLOCKS = 37;

export interface PriceFactors {
  /** Sessions with a return in the window. */
  histDays: number;
  /** Last adjusted close on or before the day. */
  last: number;
  ret6m: number;
  ret1y: number;
  mom12_1: number;
  ret3y: number;
  vol1y: number;
  beta1y: number;
  offHigh: number;
  vs200d: number;
  maxDrawdown3y: number;
  residualMomentum: number;
  /** Weekly points of the last year's price path, the first = 1. */
  spark: number[];
}

/** Every session in [from, to] on which any series has a close, ascending. */
export function sessionCalendar(series: Iterable<readonly Close[]>, from: number, to: number): number[] {
  const days = new Set<number>();
  for (const closes of series) for (const close of closes) if (close.t >= from && close.t <= to) days.add(close.t);
  return [...days].sort((a, b) => a - b);
}

/** A stock's daily returns on the calendar (NaN: no trade that session, its first in the window, or an unexplained move over 60%). */
export function dailyReturns(closes: readonly Close[], calendar: readonly number[]): number[] {
  const at = new Map<number, number>();
  for (const close of closes) if (close.c > 0) at.set(close.t, close.c);
  const out = new Array<number>(calendar.length).fill(NaN);
  let previous = NaN;
  for (let i = 0; i < calendar.length; i += 1) {
    const close = at.get(calendar[i]);
    if (close === undefined) continue;
    const move = close / previous - 1;
    out[i] = Math.abs(move) > MAX_MOVE ? NaN : move;
    previous = close;
  }
  return out;
}

/** The benchmark's returns on the calendar, a missing day carried forward (no move), as pandas' pct_change pads. */
export function benchmarkReturns(closes: readonly Close[], calendar: readonly number[]): number[] {
  const at = new Map(closes.map((close) => [close.t, close.c]));
  let level = NaN;
  return calendar.map((day) => {
    const close = at.get(day);
    if (close === undefined) return Number.isNaN(level) ? NaN : 0;
    const move = close / level - 1;
    level = close;
    return move;
  });
}

const tail = <T>(values: readonly T[], count: number): T[] => values.slice(Math.max(0, values.length - count));

/** Compounded return of a window, NaN when fewer than 80% of its sessions have a return. */
function windowReturn(returns: readonly number[]): number {
  const count = returns.filter((value) => Number.isFinite(value)).length;
  return returns.length && count >= 0.8 * returns.length ? compound(returns) : NaN;
}

/** The price path (start = 1) from daily returns, gaps as no move. */
export function pricePath(returns: readonly number[]): number[] {
  const out: number[] = [];
  let level = 1;
  for (const value of returns) {
    if (Number.isFinite(value)) level *= 1 + value;
    out.push(level);
  }
  return out;
}

/** Worst fall from a running peak (≤ 0). */
export function maxDrawdown(path: readonly number[]): number {
  let peak = -Infinity;
  let worst = 0;
  for (const value of path) {
    peak = Math.max(peak, value);
    worst = Math.min(worst, value / peak - 1);
  }
  return path.length ? worst : NaN;
}

/** Compounded returns of consecutive blocks of `size` sessions from the start (the last may be shorter); NaN as no move. */
function blockReturns(returns: readonly number[], size: number): number[] {
  const out: number[] = [];
  for (let start = 0; start < returns.length; start += size) out.push(compound(returns.slice(start, start + size).map((value) => (Number.isFinite(value) ? value : 0))));
  return out;
}

/** Blitz–Huij–Martens residual momentum (see the file comment). */
export function residualMomentum(returns: readonly number[], market: readonly number[]): number {
  const stock = tail(blockReturns(returns, BLOCK), MAX_BLOCKS);
  const index = tail(blockReturns(market, BLOCK), MAX_BLOCKS);
  if (stock.length < 14) return NaN;
  const mx = mean(index);
  const my = mean(stock);
  let sxx = 0;
  let sxy = 0;
  for (let i = 0; i < index.length; i += 1) {
    sxx += (index[i] - mx) ** 2;
    sxy += (index[i] - mx) * (stock[i] - my);
  }
  const slope = sxx > 0 ? sxy / sxx : 0;
  const intercept = my - slope * mx;
  const residuals = stock.map((value, i) => value - intercept - slope * index[i]);
  const formation = residuals.slice(-13, -1);
  return formation.reduce((sum, value) => sum + value, 0) / (std(formation, 0) + 1e-9);
}

/** Every 5th point of the last 252 sessions' price path, counted back from the last, rescaled so the first is 1. */
export function sparkline(returns: readonly number[]): number[] {
  const path = pricePath(tail(returns, 252));
  const points: number[] = [];
  for (let i = path.length - 1; i >= 0; i -= 5) points.unshift(path[i]);
  const first = points[0];
  return first ? points.map((value) => value / first) : [];
}

/** One stock's price factors on the calendar, or null with under MIN_HISTORY returns. */
export function priceFactors(returns: readonly number[], market: readonly number[], last: number): PriceFactors | null {
  const histDays = returns.filter((value) => Number.isFinite(value)).length;
  if (histDays < MIN_HISTORY) return null;
  const year = tail(returns, 252);
  const marketYear = tail(market, 252);
  let overlap = 0;
  for (let i = 0; i < year.length; i += 1) if (Number.isFinite(year[i]) && Number.isFinite(marketYear[i])) overlap += 1;
  const marketVariance = std(
    marketYear.filter((_, i) => Number.isFinite(year[i]) && Number.isFinite(marketYear[i])),
    1,
  ) ** 2;
  const path = pricePath(returns);
  const now = path.at(-1)!;
  return {
    histDays,
    last,
    ret6m: windowReturn(tail(returns, 126)),
    ret1y: windowReturn(year),
    mom12_1: windowReturn(returns.slice(Math.max(0, returns.length - 252), Math.max(0, returns.length - 21))),
    ret3y: histDays >= 700 ? windowReturn(tail(returns, 756)) : NaN,
    vol1y: std(year, 1) * Math.sqrt(252),
    beta1y: overlap > 150 ? covariance(year, marketYear) / marketVariance : NaN,
    offHigh: now / Math.max(...tail(path, 252)) - 1,
    vs200d: now / mean(tail(path, 200)) - 1,
    maxDrawdown3y: maxDrawdown(tail(path, 756)),
    residualMomentum: histDays >= 500 ? residualMomentum(returns, market) : NaN,
    spark: sparkline(returns),
  };
}
