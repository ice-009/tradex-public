import { SESSION_CLOSE_MIN, SESSION_OPEN_MIN, istParts } from "@/core/market/session";
import { isTradingDay } from "@/core/plan/sealSchedule";

// When the server-side alerts job works (issue #35). Pure: the job in
// src/server/services/alertsJob.ts asks on every tick.
//
//   alerts   09:15–15:30 IST on a trading day: quotes from the hub are checked
//            against every user's alerts. Outside it nothing is asked of the
//            hub (no budget spent while the market is shut).
//   brief    08:45–09:15 IST on a trading day: the pre-market brief is sent,
//            once a day, to each user who turned on a delivery channel. A
//            server that is down for the whole window sends none that day
//            (a brief after the open isn't pre-market); the in-app page has it.
//
// Holidays come from the hub's trading calendar (the same one the sealed plan
// uses); without it only weekends are days off, and the job says so.

export const BRIEF_WINDOW = { from: 8 * 60 + 45, to: SESSION_OPEN_MIN } as const;

export interface AlertPhase {
  /** IST day key of `now`. */
  day: number;
  tradingDay: boolean;
  /** Check alerts now. */
  alerts: boolean;
  /** Send the pre-market brief now (if not sent yet today). */
  brief: boolean;
  /** Why alerts aren't checked, for the job's status (null when they are). */
  reason: string | null;
}

/**
 * What the job should do at `now`. `calendar` is NSE's trading days (day keys)
 * or null when the hub can't say; `anyTime` (tests only: ALERTS_ANY_TIME=1)
 * checks alerts whatever the clock says. The brief always keeps its window.
 */
export function alertPhase(now: number, calendar: ReadonlySet<number> | null, options: { anyTime?: boolean } = {}): AlertPhase {
  const { day, minutes } = istParts(now);
  const tradingDay = isTradingDay(day, calendar);
  const inSession = minutes >= SESSION_OPEN_MIN && minutes <= SESSION_CLOSE_MIN;
  const alerts = options.anyTime === true || (tradingDay && inSession);
  const brief = tradingDay && minutes >= BRIEF_WINDOW.from && minutes < BRIEF_WINDOW.to;
  const reason = alerts ? null : !tradingDay ? (calendar ? "Not a trading day (NSE holiday or weekend)." : "Weekend (the hub's holiday calendar isn't available).") : "Outside market hours (09:15–15:30 IST).";
  return { day, tradingDay, alerts, brief, reason };
}
