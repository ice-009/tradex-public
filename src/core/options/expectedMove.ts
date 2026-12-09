import { DAY_MS, IST_OFFSET_MS, SESSION_CLOSE_MIN, SESSION_OPEN_MIN, isWeekday } from "@/core/market/session";
import type { OptionDay, OptionLeg } from "./summary";

// Expected-move cones (issue #37): how far the options market prices the
// underlying to move by each listed expiry, drawn on the chart as a cone from
// the last bar.
//
//   ±1σ = S · IV · √(T / 365)        ±2σ = twice that
//
// Conventions (the same as the hub's Black-76 IVs, market-data-hub#30):
// - T is in CALENDAR days, ACT/365, close to close: a weekend or a holiday
//   adds its days of variance even though no bar is drawn for it, so a cone
//   steps wider across a weekend on a daily chart. Intraday, T runs from the
//   end of the anchor bar to the end of each later bar (15:30 IST on the
//   expiry day), in fractional calendar days.
// - IV is the expiry's ATM IV (a decimal). Without one, it comes from the ATM
//   straddle: a straddle is worth about √(2/π)·σ√T·F, so σ = straddle /
//   (F · √(2/π) · √(T/365)), with the leg's own T (days from its trade day).
// - The move is linear in S (S·(1 ± kσ√T)), as traders quote it, not
//   lognormal. On a one- or two-month horizon the difference is a few tenths
//   of a percent at 2σ.
// - Only the expiries the hub's daily summary carries are drawn: the first two
//   after the trade day (`near`, `next`; for indices, the weeklies).
//
// Positions on the time axis come from the trading calendar (the hub's
// /v1/calendar: weekends and exchange holidays have no bar). Intraday bars are
// the regular 09:15–15:30 session cut into `barMinutes` slots from the open
// (the hub's candles), so a session has ⌈375 / barMinutes⌉ bars; special
// sessions (Muhurat trading) are laid out as regular ones.

export const YEAR_DAYS = 365;
/** √(2/π): an ATM straddle ≈ this × σ√T × F. */
export const STRADDLE_FACTOR = Math.sqrt(2 / Math.PI);
const SESSION_MINUTES = SESSION_CLOSE_MIN - SESSION_OPEN_MIN;

/** One expiry's implied volatility, ready for a cone. */
export interface ExpiryVol {
  expiry: string;
  /** Day key (UTC midnight of the IST expiry date). */
  expiryDay: number;
  /** Calendar days from the option day to expiry (the hub's `days`). */
  days: number;
  /** Annualised volatility, decimal. */
  iv: number;
  /** Where the IV came from: the hub's ATM IV, or backed out of the ATM straddle. */
  source: "atm_iv" | "straddle";
  /** The ATM straddle as a % of the forward (the move it prices to expiry), when there is one. */
  straddlePct: number | null;
  flags: string[];
}

/** σ from an ATM straddle: straddle / (F · √(2/π) · √(days/365)); null when it can't be read. */
export function sigmaFromStraddle(straddle: number | null, forward: number | null, days: number): number | null {
  if (straddle === null || forward === null || !(straddle > 0) || !(forward > 0) || !(days > 0)) return null;
  return straddle / (forward * STRADDLE_FACTOR * Math.sqrt(days / YEAR_DAYS));
}

/** One leg's IV for the cone: the ATM IV, else the straddle's; null with neither. */
export function expiryVol(leg: OptionLeg | null): ExpiryVol | null {
  if (!leg || !Number.isFinite(leg.expiryDay)) return null;
  const straddlePct = leg.straddle !== null && leg.forward !== null && leg.forward > 0 && leg.straddle > 0 ? (100 * leg.straddle) / leg.forward : null;
  const base = { expiry: leg.expiry, expiryDay: leg.expiryDay, days: leg.days, straddlePct, flags: leg.flags };
  if (leg.atmIv !== null && Number.isFinite(leg.atmIv) && leg.atmIv > 0) return { ...base, iv: leg.atmIv, source: "atm_iv" };
  const fromStraddle = sigmaFromStraddle(leg.straddle, leg.forward, leg.days);
  return fromStraddle === null ? null : { ...base, iv: fromStraddle, source: "straddle" };
}

/** The day's expiries with a usable IV, nearest first, each once. */
export function expiryVols(day: Pick<OptionDay, "near" | "next">): ExpiryVol[] {
  const out: ExpiryVol[] = [];
  for (const leg of [day.near, day.next]) {
    const vol = expiryVol(leg);
    if (vol && !out.some((other) => other.expiryDay === vol.expiryDay)) out.push(vol);
  }
  return out.sort((a, b) => a.expiryDay - b.expiryDay);
}

/** The expected move over `days` calendar days at `iv`, around `spot`. */
export interface ExpectedMove {
  days: number;
  /** σ√(T/365): the 1σ move as a fraction of spot. */
  k: number;
  /** 1σ and 2σ in % of spot. */
  pct1: number;
  pct2: number;
  /** 1σ and 2σ in price (₹). */
  abs1: number;
  abs2: number;
  low1: number;
  high1: number;
  low2: number;
  high2: number;
}

/** σ√(T/365) for T calendar days (0 for T ≤ 0). */
export const moveFraction = (iv: number, days: number) => (days > 0 && iv > 0 ? iv * Math.sqrt(days / YEAR_DAYS) : 0);

export function expectedMove(spot: number, iv: number, days: number): ExpectedMove {
  const k = moveFraction(iv, days);
  const abs1 = spot * k;
  return { days, k, pct1: 100 * k, pct2: 200 * k, abs1, abs2: 2 * abs1, low1: spot - abs1, high1: spot + abs1, low2: spot - 2 * abs1, high2: spot + 2 * abs1 };
}

// ---------------------------------------------------------------- the cone on the time axis

/** The instant a session's regular hours open / close (UTC ms) for a day key. */
const openMs = (day: number) => day - IST_OFFSET_MS + SESSION_OPEN_MIN * 60_000;
const closeMs = (day: number) => day - IST_OFFSET_MS + SESSION_CLOSE_MIN * 60_000;
const dayOf = (time: number) => {
  const ist = new Date(time + IST_OFFSET_MS);
  return Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate());
};

/**
 * Trading days after `after` up to and including `through` (day keys): the
 * calendar's where it reaches, weekdays beyond its last listed day (or when
 * there is no calendar at all).
 */
export function sessionsBetween(calendar: readonly number[] | null, after: number, through: number): number[] {
  const listed = (calendar ?? []).filter((day) => day > after && day <= through);
  const covered = calendar && calendar.length ? calendar[calendar.length - 1] : after;
  const out = [...listed];
  for (let day = Math.max(after, covered) + DAY_MS; day <= through; day += DAY_MS) if (isWeekday(day)) out.push(day);
  return [...new Set(out)].sort((a, b) => a - b);
}

export interface ConeInput {
  /** The anchor bar's time: a day key for daily bars, the bar's start (UTC ms) intraday. */
  anchorTime: number;
  intraday: boolean;
  /** Intraday bar length in minutes (ignored on daily charts). */
  barMinutes: number;
  /** Trading days (day keys, ascending) covering the anchor to the last expiry; null: weekdays. */
  calendar: readonly number[] | null;
  expiries: readonly ExpiryVol[];
  /** Most points per cone edge (intraday cones over many bars are thinned; the expiry bar is always kept). */
  maxPoints?: number;
}

/** One point of a cone's edge: `offset` bars after the anchor bar, `k` = σ√(T/365) there. */
export interface ConePoint {
  offset: number;
  days: number;
  k: number;
}

export interface Cone {
  expiry: string;
  expiryDay: number;
  iv: number;
  source: ExpiryVol["source"];
  /** Bars from the anchor to the expiry's last bar. */
  offset: number;
  /** Calendar days from the anchor bar's end to the expiry's close. */
  days: number;
  /** σ√(T/365) at expiry: the 1σ move as a fraction of the anchor's close. */
  k: number;
  /** Where this cone's own fill starts (the previous expiry's offset; 0 for the first), so fills don't stack. */
  fillFrom: number;
  points: ConePoint[];
}

interface Slot {
  offset: number;
  /** When the bar ends (UTC ms). */
  end: number;
  day: number;
}

/**
 * Every future bar slot after the anchor up to the close of `lastDay`: daily,
 * one per trading day; intraday, the anchor session's remaining bars and then
 * ⌈375 / barMinutes⌉ per session.
 */
function futureSlots(input: ConeInput, lastDay: number): { anchorEnd: number; anchorDay: number; slots: Slot[] } {
  if (!input.intraday) {
    // A daily bar's time is its day key (UTC midnight of the IST date); dayOf keeps it.
    const anchorDay = dayOf(input.anchorTime);
    const sessions = sessionsBetween(input.calendar, anchorDay, lastDay);
    return { anchorEnd: closeMs(anchorDay), anchorDay, slots: sessions.map((day, i) => ({ offset: i + 1, end: closeMs(day), day })) };
  }
  const minutes = Math.max(1, input.barMinutes);
  const perSession = Math.ceil(SESSION_MINUTES / minutes);
  const barMs = minutes * 60_000;
  const anchorDay = dayOf(input.anchorTime);
  const open = openMs(anchorDay);
  const close = closeMs(anchorDay);
  const position = Math.max(0, Math.min(perSession - 1, Math.round((input.anchorTime - open) / barMs)));
  const anchorEnd = Math.min(close, input.anchorTime + barMs);
  const slots: Slot[] = [];
  let offset = 0;
  for (let j = position + 1; j < perSession; j += 1) slots.push({ offset: ++offset, end: Math.min(close, open + (j + 1) * barMs), day: anchorDay });
  for (const day of sessionsBetween(input.calendar, anchorDay, lastDay)) {
    for (let j = 0; j < perSession; j += 1) slots.push({ offset: ++offset, end: Math.min(closeMs(day), openMs(day) + (j + 1) * barMs), day });
  }
  return { anchorEnd, anchorDay, slots };
}

/** Keep at most `max` points, evenly spread, always the first and the last. */
function thin<T>(points: T[], max: number): T[] {
  if (points.length <= max) return points;
  const step = (points.length - 1) / (max - 1);
  const out: T[] = [];
  for (let i = 0; i < max; i += 1) out.push(points[Math.round(i * step)]);
  return out;
}

/**
 * The cones from the anchor bar to each expiry after it: bar offsets from the
 * calendar (weekends and holidays have no bar), widths from calendar time.
 * An expiry on a day the calendar doesn't trade ends on the session before it.
 * Expiries on or before the anchor (already expired) are left out.
 */
export function coneGeometry(input: ConeInput): Cone[] {
  const expiries = [...input.expiries].sort((a, b) => a.expiryDay - b.expiryDay);
  const last = expiries.at(-1);
  if (!last) return [];
  const { anchorEnd, anchorDay, slots } = futureSlots(input, last.expiryDay);
  const cones: Cone[] = [];
  let fillFrom = 0;
  for (const expiry of expiries) {
    if (expiry.expiryDay < anchorDay) continue;
    const upTo = slots.filter((slot) => slot.day <= expiry.expiryDay);
    const end = upTo.at(-1);
    if (!end) continue;
    const point = (slot: { offset: number; end: number }): ConePoint => {
      const days = (slot.end - anchorEnd) / DAY_MS;
      return { offset: slot.offset, days, k: moveFraction(expiry.iv, days) };
    };
    const points = thin([{ offset: 0, days: 0, k: 0 }, ...upTo.map(point)], Math.max(2, input.maxPoints ?? 400));
    const tip = point(end);
    cones.push({ expiry: expiry.expiry, expiryDay: expiry.expiryDay, iv: expiry.iv, source: expiry.source, offset: end.offset, days: tip.days, k: tip.k, fillFrom, points });
    fillFrom = end.offset;
  }
  return cones;
}

/** A cone point in prices around the anchor's close: the 1σ and 2σ edges. */
export function coneBand(close: number, k: number) {
  return { up1: close * (1 + k), down1: close * (1 - k), up2: close * (1 + 2 * k), down2: close * (1 - 2 * k) };
}

/** "±4.1%". */
export const movePctText = (pct: number, digits = 1) => `±${pct.toFixed(digits)}%`;
