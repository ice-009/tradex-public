import { dayLabel } from "@/core/reference/timeMachine";
import type { DailyBar } from "@/core/types";
import type { Features } from "./features";

// The jump check (issue #121): what kind of move was a stock's latest session?
// A big up-day is not one thing. On the whole NSE cash market, 2010–2026
// (delisted stocks included; docs/research/dips.md on branch feat/dip-finder,
// the maintainer's big-up-days/ scripts), a +4–10% day trailed the market on
// average, but it split sharply by kind:
//
//   breakout        near the 52-week high, above the 200-day, volume ≥ 3×,
//                   closed near the high: +1.2 / +2.7 / +4.3% vs the market
//                   at 20 / 60 / 120 sessions (monthly t +5.7 at 120)
//   results jump    on results with volume ≥ 3×: +1.1 / +2.1 / +3.3%
//   bounce          below the 200-day on low volume: −2.3 / −6.3 / −9.6%
//
// This module labels one session and gives the numbers behind the label and
// the study's line for it. Pure: daily bars (oldest first) and results dates
// in, a JumpCheck out. The definitions are the study's, so the app agrees
// with it:
//
//   liquid          median traded value of the 60 sessions before ≥ ₹5 cr
//                   (at least 40 of them) and price ≥ ₹20
//   volume ratio    volume ÷ the median volume of the 20 sessions before
//                   (at least 15 of them)
//   close location  (close − low) ÷ (high − low); 0.5 when high = low
//   near the high   close within 5% of the highest close of the 252 sessions
//                   before (at least 200 of them); a new high counts
//   trend           close above its 200-session simple average (the study
//                   averaged log prices, a geometric mean: the two differ by
//                   a fraction of a percent, and only for a close sitting on
//                   the average)
//   results         a results board meeting 0–3 calendar days before
//
// The order of the checks is the label's priority: a breakout that is also on
// results is a breakout. A move that is big but none of these is "none".
// `breakoutRule` and `bounceRule` are the study's portfolio rules exactly
// (+4% to +10%, liquid), used by the "Breakout on volume" screen and the Lab.
//
// Information, not advice: the evidence is an average over thousands of past
// days, not a forecast for this one.

export type JumpLabel = "breakout" | "results_jump" | "bounce" | "low_volume_pop" | "faded" | "big_drop" | "none";

export type JumpTone = "positive" | "caution" | "neutral" | "none";

/** What the classifier reads about a session. NaN where the history is too short to say. */
export interface JumpInputs {
  /** The session (day key). */
  date: number;
  close: number;
  /** % change from the previous close. */
  changePct: number;
  /** Volume ÷ the median volume of the 20 sessions before. */
  volRatio: number;
  /** (close − low) ÷ (high − low). */
  closeLocation: number;
  /** Highest close of the 252 sessions before. */
  high52Close: number;
  /** 200-session simple average of closes, today included. */
  sma200: number;
  /** Median traded value of the 60 sessions before, ₹ crore. */
  medianValueCr: number;
  /** A results board meeting 0–3 days before the session. */
  onResults: boolean;
}

export interface JumpCheck {
  label: JumpLabel;
  tone: JumpTone;
  /** Short chip text ("Breakout"); "" for none. */
  title: string;
  /** The session it describes (day key). */
  date: number;
  changePct: number;
  /** null when unknown (too little history). */
  volRatio: number | null;
  closeLocation: number;
  /** Close ÷ the 52-week closing high − 1, %: 0 or more is a new high. null when unknown. */
  fromHighPct: number | null;
  /** Close above its 200-session average; null when unknown. */
  above200: boolean | null;
  onResults: boolean;
  /** In the study's universe (₹5 cr a day, price ≥ ₹20); null when unknown. */
  liquid: boolean | null;
  /** The numbers behind the label, in one line. */
  reason: string;
  /** What the study found for days like it, in one line; "" for none. */
  evidence: string;
}

/** A big move: at least this many % either way. */
export const JUMP_PCT = 4;
/** The study's portfolio rules stop at +10%: bigger days did worse on average. */
export const JUMP_MAX_PCT = 10;
export const HIGH_VOLUME_X = 3;
export const LOW_VOLUME_X = 1.5;
export const STRONG_CLOSE = 0.8;
export const WEAK_CLOSE = 0.5;
/** "Near the high": within 5% of the 52-week closing high. */
export const NEAR_HIGH = 0.95;
export const MIN_VALUE_CR = 5;
export const MIN_PRICE = 20;
/** Results board meeting this many calendar days before the session, at most. */
export const RESULTS_DAYS = 3;

export const VOLUME_WINDOW = { length: 20, min: 15 } as const;
export const VALUE_WINDOW = { length: 60, min: 40 } as const;
export const HIGH_WINDOW = { length: 252, min: 200 } as const;
const SMA_LENGTH = 200;
const DAY_MS = 86_400_000;

/** Median of the finite values of get(j) for j in [max(from, end − length), end); NaN with fewer than `min`. */
export function priorMedian(get: (j: number) => number, from: number, end: number, length: number, min: number): number {
  const values: number[] = [];
  for (let j = Math.max(from, end - length); j < end; j += 1) {
    const value = get(j);
    if (Number.isFinite(value)) values.push(value);
  }
  if (values.length < min) return NaN;
  values.sort((a, b) => a - b);
  const mid = values.length >> 1;
  return values.length % 2 ? values[mid] : (values[mid - 1] + values[mid]) / 2;
}

/**
 * priorMedian over a whole series at once, for finite values: out[j] = the median of
 * src[j − length … j − 1] for j ≥ length (NaN before). One sorted window slid along the
 * series (a binary search and a shift per bar) instead of a sort per bar; the window holds
 * the same values in the same order as priorMedian's sorted copy, so the medians are equal.
 */
export function slidingMedians(src: ArrayLike<number>, length: number): Float64Array {
  const total = src.length;
  const out = new Float64Array(total).fill(NaN);
  if (total <= length) return out;
  const window = new Float64Array(length);
  for (let j = 0; j < length; j += 1) window[j] = src[j];
  window.sort();
  const mid = length >> 1;
  /** First position whose value is ≥ value. */
  const lowerBound = (value: number) => {
    let lo = 0;
    let hi = length;
    while (lo < hi) {
      const m = (lo + hi) >> 1;
      if (window[m] < value) lo = m + 1;
      else hi = m;
    }
    return lo;
  };
  for (let j = length; ; j += 1) {
    out[j] = length % 2 ? window[mid] : (window[mid - 1] + window[mid]) / 2;
    if (j + 1 >= total) break;
    // Slide: drop src[j − length], add src[j].
    const gone = lowerBound(src[j - length]);
    window.copyWithin(gone, gone + 1, length);
    const value = src[j];
    let at = 0;
    let hi = length - 1;
    while (at < hi) {
      const m = (at + hi) >> 1;
      if (window[m] < value) at = m + 1;
      else hi = m;
    }
    window.copyWithin(at + 1, at, length - 1);
    window[at] = value;
  }
  return out;
}

/** Highest of get(j) for j in [max(from, end − length), end); NaN with fewer than `min` sessions. */
export function priorMax(get: (j: number) => number, from: number, end: number, length: number, min: number): number {
  const start = Math.max(from, end - length);
  if (end - start < min) return NaN;
  let best = -Infinity;
  for (let j = start; j < end; j += 1) best = Math.max(best, get(j));
  return best;
}

/** True when a results board meeting fell 0–RESULTS_DAYS calendar days before `day`. */
export function onResultsDay(day: number, resultsDays: readonly number[] | undefined): boolean {
  if (!resultsDays?.length) return false;
  return resultsDays.some((date) => day - date >= 0 && day - date <= RESULTS_DAYS * DAY_MS);
}

/** The inputs at bar i of `bars` (oldest first), from bars[0 … i] only; null without a previous close. */
export function jumpInputsAt(bars: readonly DailyBar[], i: number, resultsDays?: readonly number[]): JumpInputs | null {
  const bar = bars[i];
  const prev = bars[i - 1];
  if (!bar || !prev || !(prev.c > 0)) return null;
  let sma200 = NaN;
  if (i >= SMA_LENGTH - 1) {
    let sum = 0;
    for (let j = i - SMA_LENGTH + 1; j <= i; j += 1) sum += bars[j].c;
    sma200 = sum / SMA_LENGTH;
  }
  const medianVolume = priorMedian((j) => bars[j].v, 0, i, VOLUME_WINDOW.length, VOLUME_WINDOW.min);
  return {
    date: bar.t,
    close: bar.c,
    changePct: (bar.c / prev.c - 1) * 100,
    volRatio: medianVolume > 0 ? bar.v / medianVolume : NaN,
    closeLocation: bar.h > bar.l ? (bar.c - bar.l) / (bar.h - bar.l) : 0.5,
    high52Close: priorMax((j) => bars[j].c, 0, i, HIGH_WINDOW.length, HIGH_WINDOW.min),
    sma200,
    medianValueCr: priorMedian((j) => (bars[j].c * bars[j].v) / 1e7, 0, i, VALUE_WINDOW.length, VALUE_WINDOW.min),
    onResults: onResultsDay(bar.t, resultsDays),
  };
}

/** The same inputs from the screener's features of a session (features.ts computes them with the helpers above). */
export function jumpInputsFrom(f: Features, onResults = false): JumpInputs {
  return {
    date: f.date,
    close: f.close,
    changePct: f.changePct,
    volRatio: f.volMedian20 > 0 ? f.volume / f.volMedian20 : NaN,
    closeLocation: f.clv,
    high52Close: f.closeHigh252Prev,
    sma200: f.sma200,
    medianValueCr: f.valueMedian60Cr,
    onResults,
  };
}

// ------------------------------------------------------------------ the rules

const isLiquid = (x: JumpInputs): boolean | null => (Number.isFinite(x.medianValueCr) ? x.medianValueCr >= MIN_VALUE_CR && x.close >= MIN_PRICE : null);
const nearHigh = (x: JumpInputs) => x.close >= NEAR_HIGH * x.high52Close;
const above200 = (x: JumpInputs): boolean | null => (Number.isFinite(x.sma200) ? x.close > x.sma200 : null);

/** The breakout label's test, without the study's universe filter. */
function breakoutDay(x: JumpInputs) {
  return x.changePct >= JUMP_PCT && x.changePct < JUMP_MAX_PCT && nearHigh(x) && above200(x) === true && x.volRatio >= HIGH_VOLUME_X && x.closeLocation >= STRONG_CLOSE;
}

/**
 * The study's breakout rule exactly: a liquid stock up 4% to 10%, closing within
 * 5% of its 52-week closing high, above its 200-day average, on ≥ 3× its median
 * volume, in the top 20% of the day's range.
 */
export function breakoutRule(x: JumpInputs | null): boolean {
  return Boolean(x && isLiquid(x) === true && breakoutDay(x));
}

/** The study's "chase the bounce" rule exactly: a liquid stock up 4% to 10%, below its 200-day average, on < 1.5× its median volume. */
export function bounceRule(x: JumpInputs | null): boolean {
  return Boolean(x && isLiquid(x) === true && x.changePct >= JUMP_PCT && x.changePct < JUMP_MAX_PCT && above200(x) === false && x.volRatio < LOW_VOLUME_X);
}

/** The label for a session, first match wins. */
export function jumpLabel(x: JumpInputs): JumpLabel {
  const up = x.changePct >= JUMP_PCT;
  if (up && breakoutDay(x)) return "breakout";
  if (up && x.onResults && x.volRatio >= HIGH_VOLUME_X) return "results_jump";
  if (up && above200(x) === false && x.volRatio < LOW_VOLUME_X) return "bounce";
  if (up && x.volRatio < LOW_VOLUME_X) return "low_volume_pop";
  if (up && x.closeLocation < WEAK_CLOSE) return "faded";
  if (x.changePct <= -JUMP_PCT) return "big_drop";
  return "none";
}

// ------------------------------------------------------------------ words

export const JUMP_TONE: Record<JumpLabel, JumpTone> = {
  breakout: "positive",
  results_jump: "positive",
  bounce: "caution",
  faded: "caution",
  big_drop: "caution",
  low_volume_pop: "neutral",
  none: "none",
};

export const JUMP_TITLE: Record<JumpLabel, string> = {
  breakout: "Breakout",
  results_jump: "Results jump",
  bounce: "Bounce",
  low_volume_pop: "Low-vol pop",
  faded: "Faded",
  big_drop: "Big drop",
  none: "",
};

const pct = (value: number, digits = 1) => `${value >= 0 ? "+" : "−"}${Math.abs(value).toFixed(digits)}%`;
const times = (value: number) => `${value.toFixed(1)}×`;

/** "−4% to −5%" bucket of a down day, with the study's 60-session excess return. */
function dropEvidence(change: number) {
  const drop = -change;
  const [range, excess] = drop < 5 ? ["4–5%", 5.2] : drop < 7 ? ["5–7%", 3.4] : drop < 10 ? ["7–10%", 6.8] : ["10% or more", 9.2];
  return `In 2010–26, drops of ${range} trailed the market by ${excess.toFixed(1)}% over the next 60 sessions.`;
}

function evidenceFor(label: JumpLabel, x: JumpInputs, liquid: boolean | null): string {
  const vr = Number.isFinite(x.volRatio) ? times(x.volRatio) : "unknown";
  const fromHigh = (x.close / x.high52Close - 1) * 100;
  const where = fromHigh >= 0 ? "at a new 52-week high" : `${Math.abs(fromHigh).toFixed(1)}% under the 52-week high`;
  let line: string;
  switch (label) {
    case "breakout":
      line = `Breakout on ${vr} volume ${where}: in 2010–26 these beat the market by +2.7% over 60 sessions (+1.2% over 20, +4.3% over 120).`;
      break;
    case "results_jump":
      line = `Results jump on ${vr} volume: in 2010–26 these beat the market by +2.1% over 60 sessions, but results days trailed it slightly in 2023–26 (−0.4% over 60 sessions).`;
      break;
    case "bounce":
      line = `Bounce below the 200-day on ${vr} volume: in 2010–26 these trailed the market by 6.3% over 60 sessions (9.6% over 120).`;
      break;
    case "low_volume_pop":
      line = `Up on only ${vr} volume: in 2010–26 such days trailed the market by 2.1% over 60 sessions.`;
      break;
    case "faded":
      line = `Closed at ${Math.round(x.closeLocation * 100)}% of the day's range, giving back much of the gain: in 2010–26 such days trailed the market by 1.9% over 60 sessions.`;
      break;
    case "big_drop":
      line = dropEvidence(x.changePct);
      break;
    default:
      return "";
  }
  if (label !== "big_drop" && x.changePct >= JUMP_MAX_PCT) line += " The study's days were +4% to +10%; days up 10% or more trailed the market by 3.3% over 60 sessions.";
  if (liquid === false) line += " The study covered stocks trading at least ₹5 cr a day at ₹20 or more; this one is outside it.";
  return line;
}

function reasonFor(x: JumpInputs, above: boolean | null): string {
  const parts = [`${x.changePct >= 0 ? "Up" : "Down"} ${Math.abs(x.changePct).toFixed(1)}%`];
  parts.push(Number.isFinite(x.volRatio) ? `volume ${times(x.volRatio)} its 20-day median` : "volume vs normal unknown");
  parts.push(`closed at ${Math.round(x.closeLocation * 100)}% of the day's range`);
  if (Number.isFinite(x.high52Close)) {
    const fromHigh = (x.close / x.high52Close - 1) * 100;
    parts.push(fromHigh >= 0 ? `a new 52-week closing high (${pct(fromHigh)})` : `${Math.abs(fromHigh).toFixed(1)}% under the 52-week closing high`);
  }
  if (above !== null) parts.push(above ? "above the 200-day average" : "below the 200-day average");
  if (x.onResults) parts.push("results 0–3 days before");
  return parts.join(" · ");
}

/** Label a session from its inputs, with the numbers and the study's line. */
export function classifyJump(x: JumpInputs): JumpCheck {
  const label = jumpLabel(x);
  const above = above200(x);
  const liquid = isLiquid(x);
  return {
    label,
    tone: JUMP_TONE[label],
    title: JUMP_TITLE[label],
    date: x.date,
    changePct: x.changePct,
    volRatio: Number.isFinite(x.volRatio) ? x.volRatio : null,
    closeLocation: x.closeLocation,
    fromHighPct: Number.isFinite(x.high52Close) && x.high52Close > 0 ? (x.close / x.high52Close - 1) * 100 : null,
    above200: above,
    onResults: x.onResults,
    liquid,
    reason: reasonFor(x, above),
    evidence: evidenceFor(label, x, liquid),
  };
}

/** The jump check of the last bar of `bars` (oldest first); null with fewer than two bars. */
export function jumpCheck(bars: readonly DailyBar[], resultsDays?: readonly number[]): JumpCheck | null {
  const inputs = jumpInputsAt(bars, bars.length - 1, resultsDays);
  return inputs ? classifyJump(inputs) : null;
}

/**
 * What the Signal Lab found for the two rules it tested on the F&O list, net of futures costs
 * (docs/research/jump-check.md, 2010–26): the same direction as the cash-market study, but the
 * deflated-Sharpe guard (#24) wasn't passed. Shown so the chip doesn't promise more than that.
 */
export const JUMP_LAB_NOTE: Partial<Record<JumpLabel, string>> = {
  breakout: "On F&O stocks net of futures costs, the Signal Lab saw breakouts beat the rest by +1.7% over 63 sessions, but couldn't rule out luck.",
  bounce: "On F&O stocks net of futures costs, the Signal Lab saw these bounces trail the rest by 3.7% over 63 sessions, but couldn't rule out luck.",
};

/** The chip's tooltip: the label and session, the numbers, the study's line (and the Lab's, where it tested the rule). */
export function jumpTooltip(check: JumpCheck): string {
  if (check.label === "none") return "";
  const lab = JUMP_LAB_NOTE[check.label];
  return [`${check.title} · session of ${dayLabel(check.date)}`, check.reason, check.evidence, ...(lab ? [lab] : []), "An average over past days like it, not a forecast for this one."].join("\n");
}
