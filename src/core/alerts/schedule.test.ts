import { describe, expect, it } from "vitest";
import { alertPhase } from "./schedule";

// IST wall-clock time on a date → epoch ms.
const ist = (date: string, hh: number, mm: number) => Date.parse(`${date}T00:00:00Z`) + (hh * 60 + mm - 330) * 60_000;
const key = (date: string) => Date.parse(`${date}T00:00:00Z`);
// A calendar with Monday 7 Dec a trading day and Tuesday 8 Dec a holiday.
const calendar = new Set([key("2026-12-04"), key("2026-12-07"), key("2026-12-09")]);

describe("alertPhase", () => {
  it("checks alerts only during market hours on a trading day", () => {
    expect(alertPhase(ist("2026-12-07", 9, 14), calendar).alerts).toBe(false);
    expect(alertPhase(ist("2026-12-07", 9, 15), calendar)).toMatchObject({ alerts: true, reason: null, tradingDay: true });
    expect(alertPhase(ist("2026-12-07", 15, 30), calendar).alerts).toBe(true);
    const after = alertPhase(ist("2026-12-07", 15, 31), calendar);
    expect(after.alerts).toBe(false);
    expect(after.reason).toMatch(/Outside market hours/);
  });

  it("skips the hub's holidays and weekends", () => {
    const holiday = alertPhase(ist("2026-12-08", 11, 0), calendar);
    expect(holiday).toMatchObject({ alerts: false, brief: false, tradingDay: false });
    expect(holiday.reason).toMatch(/holiday/);
    // Without the calendar only weekends are off, and it says so.
    expect(alertPhase(ist("2026-12-08", 11, 0), null).alerts).toBe(true);
    const saturday = alertPhase(ist("2026-12-05", 11, 0), null);
    expect(saturday.alerts).toBe(false);
    expect(saturday.reason).toMatch(/calendar isn't available/);
  });

  it("sends the brief from 08:45 until the open, on trading days only", () => {
    expect(alertPhase(ist("2026-12-07", 8, 44), calendar).brief).toBe(false);
    expect(alertPhase(ist("2026-12-07", 8, 45), calendar).brief).toBe(true);
    expect(alertPhase(ist("2026-12-07", 9, 14), calendar).brief).toBe(true);
    expect(alertPhase(ist("2026-12-07", 9, 15), calendar).brief).toBe(false);
    expect(alertPhase(ist("2026-12-08", 8, 50), calendar).brief).toBe(false);
  });

  it("checks at any time with the test switch, but keeps the brief's window", () => {
    const night = alertPhase(ist("2026-12-05", 23, 0), calendar, { anyTime: true });
    expect(night.alerts).toBe(true);
    expect(night.brief).toBe(false);
  });
});
