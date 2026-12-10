import { describe, expect, it } from "vitest";
import { clockLabel, cumulative, entryMoment, entryTime, gapPct, liveLine, rewardRisk, signedPct, spanLabel } from "./planFormat";

const YEAR = 365.25 * 86_400_000;

describe("plan formatting", () => {
  it("labels the evidence span", () => {
    expect(spanLabel({ from: 0, to: 5 * YEAR })).toBe("5y");
    expect(spanLabel({ from: 0, to: 2.2 * YEAR })).toBe("2y");
    expect(spanLabel({ from: 0, to: 0.5 * YEAR })).toBe("6m");
  });
  it("reads a fill time in IST, or 3:25 PM when it isn't known", () => {
    const day = Date.parse("2026-11-10T00:00:00Z");
    expect(entryMoment("2026-11-10", "15:20")).toEqual({ at: day + (15 * 60 + 20 - 330) * 60_000, timed: true });
    expect(entryMoment("2026-11-10", "")).toEqual({ at: day + (15 * 60 + 25 - 330) * 60_000, timed: false });
    expect(entryTime("2026-11-10", day, 42)).toBe(42);
    expect(entryTime("2026-11-09", day, 42)).toBe(day - 86_400_000 + (15 * 60 + 25 - 330) * 60_000);
  });
  it("formats clock times and signed percentages", () => {
    expect(clockLabel(15 * 60 + 15)).toBe("3:15 PM");
    expect(clockLabel(9 * 60 + 5)).toBe("9:05 AM");
    expect(clockLabel(12 * 60)).toBe("12:00 PM");
    expect(signedPct(6)).toBe("+6.0%");
    expect(signedPct(-1.24)).toBe("−1.2%");
  });
  it("measures NIFTY against its 200-day average", () => {
    expect(gapPct(110, 100)).toBeCloseTo(10);
    expect(gapPct(undefined, 100)).toBeNull();
    expect(gapPct(100, null)).toBeNull();
  });
  it("works out reward to risk only with a target above a stop below", () => {
    expect(rewardRisk(100, 95, 110)).toBe(2);
    expect(rewardRisk(100, 95, null)).toBeNull();
    expect(rewardRisk(100, 100, 110)).toBeNull();
  });
  it("adds up R in order", () => {
    expect(cumulative([1, -0.5, 0.25])).toEqual([1, 0.5, 0.75]);
    expect(cumulative([])).toEqual([]);
  });
  it("prefers the live record, then your own trades of a setup", () => {
    const trades = { journal: { byScreen: { a: { trades: 3, wins: 2, avgNetR: 0.1 } } } } as never;
    expect(liveLine("a", { a: { trades: 6, winShare: 4 / 6 } } as never, trades)).toBe("live 4/6");
    expect(liveLine("a", null, trades)).toBe("you 2/3");
    expect(liveLine("b", null, trades)).toBeNull();
  });
});
