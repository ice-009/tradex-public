import "server-only";

import type { OptionConeResponse } from "@/contracts/api";
import { DAY_MS, istParts } from "@/core/market/session";
import { expiryVols, sessionsBetween, type ExpiryVol } from "@/core/options/expectedMove";
import { resultsMoveView, type ResultsMoveView } from "@/core/options/resultsMove";
import { throughDay } from "@/core/options/summary";
import { dayLabel, isoDay } from "@/core/reference/timeMachine";
import { optionHistory } from "@/server/providers/options";
import { calendarBetween, resultsOf } from "@/server/providers/referenceHistory";
import { optionUnderlying } from "@/server/services/options";
import { dailyCandlesThrough, dayNotes, type PastDay } from "@/server/services/timeMachine";
import { log } from "@/server/log";

// The chart's expected-move cones and results move (issue #37). For one
// underlying, as of today or the Time Machine's day:
//
//   /v1/options/summary (3 weeks up to the day) → the newest option day's IV per expiry
//   /v1/calendar (the option day → the last expiry) → which days have bars
//   /v1/results-calendar?symbol (3 years back → the last expiry) + daily closes
//       → the move options price for the next results and what past results did
//
// Point in time: the summaries are asked up to the day and cut at it
// (`throughDay`); past results moves read bars and results dates up to the day
// only. Upcoming results dates aren't stored with the day they were announced,
// so a past day shows none (as the Time Machine's results panel). The trading
// calendar after a past day is the one the hub knows now (NSE publishes its
// holidays a year ahead; an unscheduled closure would show).

/** How far back the newest option day is looked for. */
const LOOK_BACK_DAYS = 21;
/** Results history read for the last eight quarters (and the session before the oldest). */
const RESULTS_YEARS = 3;

export async function coneFor(rawSymbol: string, past: PastDay | null, today = istParts().day): Promise<OptionConeResponse> {
  const asOf = past ? { asOf: dayNotes(past) } : {};
  const symbol = optionUnderlying(rawSymbol);
  if (!symbol) return { status: "empty", symbol: rawSymbol, message: `${rawSymbol} has no NSE options.`, ...asOf };
  const through = past?.day ?? today;
  const answer = await optionHistory(symbol, isoDay(through - LOOK_BACK_DAYS * DAY_MS), isoDay(through), Boolean(past));
  if (!answer.ok) return { status: "unavailable", symbol, reason: answer.reason, message: answer.message, ...asOf };
  const day = throughDay(answer.value.days ?? [], through).at(-1);
  if (!day) return { status: "empty", symbol, message: `No option summaries for ${symbol} in the three weeks up to ${dayLabel(through)}: it has no listed options, or none were stored.`, ...asOf };
  const expiries = expiryVols(day);
  if (!expiries.length) return { status: "empty", symbol, message: `${symbol}'s options on ${dayLabel(day.day)} have no usable ATM IV or straddle.`, ...asOf };

  const lastExpiry = expiries[expiries.length - 1].expiryDay;
  const [calendar, results] = await Promise.all([
    calendarBetween(day.day - 7 * DAY_MS, lastExpiry),
    day.kind === "stock" ? resultsFor(symbol, day.day, through, lastExpiry, expiries, past !== null) : Promise.resolve(null),
  ]);
  const notes: string[] = [];
  if (!calendar) notes.push("The exchange calendar couldn't be read from the Market Data Hub: bars are placed on weekdays, holidays aren't skipped.");
  if (past && day.kind === "stock") notes.push("Upcoming results dates aren't known as of a past day (the hub doesn't store when they were announced).");
  if (expiries.some((expiry) => expiry.source === "straddle")) notes.push("An expiry without an ATM IV uses the IV its ATM straddle implies.");
  return {
    status: "ready",
    symbol,
    kind: day.kind,
    day: day.day,
    date: day.date,
    spot: day.spot,
    expiries,
    sessions: calendar ?? sessionsBetween(null, day.day - 7 * DAY_MS, lastExpiry),
    calendar: Boolean(calendar),
    results,
    notes,
    ...asOf,
  };
}

/** The results move for the next results before `lastExpiry` (none as of a past day: upcoming dates aren't point in time). */
async function resultsFor(symbol: string, optionDay: number, through: number, lastExpiry: number, expiries: readonly ExpiryVol[], past: boolean): Promise<ResultsMoveView | null> {
  try {
    const from = through - RESULTS_YEARS * 365 * DAY_MS;
    const known = await resultsOf(symbol, from, past ? through : lastExpiry);
    const events = (known ?? []).filter((event) => event.date <= (past ? through : lastExpiry)).map((event) => ({ day: event.date, purpose: event.purpose }));
    if (!events.some((event) => event.day > optionDay && event.day < lastExpiry)) return null;
    const candles = await dailyCandlesThrough(through, symbol, from - 14 * DAY_MS);
    const bars = candles.map((candle) => ({ t: Date.parse(candle.date), c: candle.close }));
    return resultsMoveView({ expiries, optionDay, through, events, bars });
  } catch (error) {
    log.warn("results move for the chart failed", { symbol, error: (error as Error).message });
    return null;
  }
}
