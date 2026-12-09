import { MONTHS } from "@/core/format";
import { DAY_MS } from "@/core/market/session";
import { STRADDLE_FACTOR, YEAR_DAYS, type ExpiryVol } from "./expectedMove";

// The move options price in for a company's results, next to the moves its
// results actually brought (issue #37).
//
// Implied: results are a jump on one day on top of the stock's ordinary
// variance. An expiry that spans the results carries the jump's variance e²
// in its total variance σ²T; one that doesn't, carries only the ordinary
// rate. So, with T in years (calendar days / 365, as the hub's IVs):
//   - results between the near and the next expiry: the near expiry gives the
//     ordinary rate, and e² = (σ_next² − σ_near²) · T_next;
//   - results before the near expiry (both span them): two equations,
//     σ₁²T₁ = b²T₁ + e² and σ₂²T₂ = b²T₂ + e², give
//     b² = (σ₂²T₂ − σ₁²T₁) / (T₂ − T₁) and e² = (σ₁² − b²) · T₁.
// The move is e (1σ of the jump, in % of the price). When the term structure
// prices no jump (e² ≤ 0, or a base variance ≤ 0), the fallback is the
// straddle of the expiry that spans the results: its whole move to expiry,
// ordinary days included, so an upper bound (`method: "straddle"`).
//
// Actual: each past results date's close before → close after: the last
// session before the board-meeting day to the first session after it, so
// results out during market hours or after the close are both inside. A
// meeting the hub lists on two dates close together (moved) counts once, on
// the later date. Moves use split-adjusted daily closes.

/** How far apart two listed results dates must be to be two results (closer: one meeting, moved). */
const SAME_RESULTS_DAYS = 21;
/** The sessions around a results day may be at most this far from it (a gap in the bars otherwise). */
const MAX_GAP_DAYS = 7;
export const RESULTS_HISTORY = 8;

export interface ImpliedEventMove {
  /** 1σ of the results-day move, % of the price. */
  pct: number;
  method: "term" | "straddle";
  /** The expiry whose price carries the results. */
  expiry: string;
  /** The ordinary (non-event) volatility the term structure implies; null for the straddle fallback. */
  baseIv: number | null;
}

/** The move the options of `optionDay` price for results on `eventDay` (both day keys); null when no listed expiry spans it. */
export function impliedEventMove(expiries: readonly ExpiryVol[], optionDay: number, eventDay: number): ImpliedEventMove | null {
  if (!(eventDay > optionDay)) return null;
  const sorted = [...expiries].sort((a, b) => a.expiryDay - b.expiryDay);
  // An expiry spans the results when it settles after the results day (an expiry on that day settles at its close).
  const i = sorted.findIndex((expiry) => expiry.expiryDay > eventDay);
  if (i < 0) return null;
  const spanning = sorted[i];
  const years = (expiry: ExpiryVol) => expiry.days / YEAR_DAYS;
  let term: { e2: number; base2: number } | null = null;
  if (i >= 1) {
    const before = sorted[i - 1];
    term = { e2: (spanning.iv ** 2 - before.iv ** 2) * years(spanning), base2: before.iv ** 2 };
  } else if (sorted[1] && years(sorted[1]) > years(spanning)) {
    const [t1, t2] = [years(spanning), years(sorted[1])];
    const base2 = (sorted[1].iv ** 2 * t2 - spanning.iv ** 2 * t1) / (t2 - t1);
    term = { e2: (spanning.iv ** 2 - base2) * t1, base2 };
  }
  if (term && term.e2 > 0 && term.base2 > 0) return { pct: 100 * Math.sqrt(term.e2), method: "term", expiry: spanning.expiry, baseIv: Math.sqrt(term.base2) };
  const straddleSigma = spanning.straddlePct !== null ? spanning.straddlePct / STRADDLE_FACTOR : 100 * spanning.iv * Math.sqrt(years(spanning));
  return Number.isFinite(straddleSigma) && straddleSigma > 0 ? { pct: straddleSigma, method: "straddle", expiry: spanning.expiry, baseIv: null } : null;
}

export interface PastResultsMove {
  /** The results (board-meeting) day. */
  day: number;
  beforeDay: number;
  afterDay: number;
  closeBefore: number;
  closeAfter: number;
  /** Signed close-to-close move, %. */
  pct: number;
}

/** A listed results date per results: dates closer than three weeks are one meeting, kept on the later date. */
export function distinctResults(days: readonly number[]): number[] {
  const sorted = [...new Set(days)].filter(Number.isFinite).sort((a, b) => a - b);
  const out: number[] = [];
  for (const day of sorted) {
    if (out.length && day - out[out.length - 1] < SAME_RESULTS_DAYS * DAY_MS) out[out.length - 1] = day;
    else out.push(day);
  }
  return out;
}

/**
 * The last `count` results moves known by `through` (a day key): results on
 * or before it whose session after is on or before it too.
 */
export function pastResultsMoves(eventDays: readonly number[], bars: ReadonlyArray<{ t: number; c: number }>, through: number, count = RESULTS_HISTORY): PastResultsMove[] {
  const sorted = [...bars].filter((bar) => bar.t <= through && bar.c > 0).sort((a, b) => a.t - b.t);
  const out: PastResultsMove[] = [];
  for (const day of distinctResults(eventDays.filter((day) => day <= through))) {
    const after = sorted.find((bar) => bar.t > day);
    const before = sorted.findLast((bar) => bar.t < day);
    if (!after || !before || day - before.t > MAX_GAP_DAYS * DAY_MS || after.t - day > MAX_GAP_DAYS * DAY_MS) continue;
    out.push({ day, beforeDay: before.t, afterDay: after.t, closeBefore: before.c, closeAfter: after.c, pct: (100 * (after.c - before.c)) / before.c });
  }
  return out.slice(-count);
}

export interface MoveStats {
  count: number;
  /** Absolute moves, %. */
  min: number;
  max: number;
  median: number;
}

export function moveStats(moves: readonly PastResultsMove[]): MoveStats | null {
  if (!moves.length) return null;
  const sizes = moves.map((move) => Math.abs(move.pct)).sort((a, b) => a - b);
  const mid = sizes.length >> 1;
  const median = sizes.length % 2 ? sizes[mid] : (sizes[mid - 1] + sizes[mid]) / 2;
  return { count: sizes.length, min: sizes[0], max: sizes[sizes.length - 1], median };
}

/** Upcoming results, what options price for them, and what past results did. */
export interface ResultsMoveView {
  /** The results day (day key) and NSE's purpose text. */
  day: number;
  purpose: string;
  implied: ImpliedEventMove | null;
  past: PastResultsMove[];
  stats: MoveStats | null;
  text: string;
}

const shortDay = (day: number) => {
  const date = new Date(day);
  return `${date.getUTCDate()} ${MONTHS[date.getUTCMonth()]}`;
};

/** "Options imply ±6.2% for results on 12 Jan; the last 8 results moved 2.1–9.8% (median 4.5%)." */
export function resultsMoveText(day: number, implied: ImpliedEventMove | null, stats: MoveStats | null): string {
  const head = implied
    ? implied.method === "term"
      ? `Options imply ±${implied.pct.toFixed(1)}% for results on ${shortDay(day)}`
      : `Results on ${shortDay(day)}: the ${shortDay(Date.parse(`${implied.expiry}T00:00:00Z`))} options price ±${implied.pct.toFixed(1)}% to expiry, ordinary days included`
    : `Results on ${shortDay(day)}: no listed expiry prices them`;
  const tail = stats
    ? stats.count === 1
      ? `; the last results moved ${stats.median.toFixed(1)}%`
      : `; the last ${stats.count} results moved ${stats.min.toFixed(1)}–${stats.max.toFixed(1)}% (median ${stats.median.toFixed(1)}%)`
    : "; no past results moves to compare";
  return `${head}${tail}.`;
}

/**
 * The results-move view for the first results after the option day that a
 * listed expiry spans (null without one). `events`: results days known for the
 * stock (past and upcoming); `bars`: its daily closes; `through`: the last day
 * whose bars may be read (today, or the Time Machine's day). Whether the
 * results are still ahead of the chart's last bar is the caller's to check.
 */
export function resultsMoveView(input: {
  expiries: readonly ExpiryVol[];
  optionDay: number;
  through: number;
  events: ReadonlyArray<{ day: number; purpose: string }>;
  bars: ReadonlyArray<{ t: number; c: number }>;
}): ResultsMoveView | null {
  if (!input.expiries.length) return null;
  const last = Math.max(...input.expiries.map((expiry) => expiry.expiryDay));
  const upcoming = [...input.events].sort((a, b) => a.day - b.day).find((event) => event.day > input.optionDay && event.day < last);
  if (!upcoming) return null;
  const implied = impliedEventMove(input.expiries, input.optionDay, upcoming.day);
  // Past results: before the upcoming one, not a listing of the same meeting under an earlier date.
  const before = input.events.map((event) => event.day).filter((day) => day <= upcoming.day - SAME_RESULTS_DAYS * DAY_MS);
  const past = pastResultsMoves(before, input.bars, input.through);
  const stats = moveStats(past);
  return { day: upcoming.day, purpose: upcoming.purpose, implied, past, stats, text: resultsMoveText(upcoming.day, implied, stats) };
}
