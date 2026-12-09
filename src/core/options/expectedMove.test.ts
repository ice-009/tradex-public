import { describe, expect, it } from "vitest";
import { DAY_MS } from "@/core/market/session";
import { coneBand, coneGeometry, expectedMove, expiryVol, expiryVols, moveFraction, movePctText, sessionsBetween, sigmaFromStraddle, type ExpiryVol } from "./expectedMove";
import type { OptionLeg } from "./summary";

const day = (iso: string) => Date.parse(`${iso}T00:00:00Z`);
/** An IST wall-clock time as UTC ms. */
const ist = (iso: string, hhmm: string) => Date.parse(`${iso}T${hhmm}:00+05:30`);

/** Weekdays from 2026-11-01 to 2027-01-31 without the 24 Nov 2026 holiday (Guru Nanak Jayanti) and 25 Dec. */
const CALENDAR = sessionsBetween(null, day("2026-10-31"), day("2027-01-31")).filter((d) => d !== day("2026-11-24") && d !== day("2026-12-25"));

const leg = (patch: Partial<OptionLeg>): OptionLeg => ({
  expiry: "2025-10-28",
  expiryDay: day("2025-10-28"),
  days: 27,
  forward: 1377.4,
  atmStrike: 1380,
  straddle: 53.35,
  expectedMovePct: 3.873,
  atmIv: 0.1789,
  callIv: null,
  putIv: null,
  cpSpread: null,
  iv25Put: null,
  iv25Call: null,
  skew25: null,
  maxPain: null,
  callWall: null,
  callWallOi: null,
  putWall: null,
  putWallOi: null,
  callOi: 0,
  putOi: 0,
  pcrOi: null,
  strikes: 40,
  liquidStrikes: 40,
  flags: [],
  ...patch,
});

const vol = (expiry: string, iv: number, days = 30): ExpiryVol => ({ expiry, expiryDay: day(expiry), days, iv, source: "atm_iv", straddlePct: null, flags: [] });

describe("expected move: ±1σ = S·IV·√(T/365)", () => {
  it("prices 20% IV over 30 calendar days at ±5.73%", () => {
    const move = expectedMove(1000, 0.2, 30);
    expect(move.k).toBeCloseTo(0.0573382, 6);
    expect(move.pct1).toBeCloseTo(5.73382, 4);
    expect(move.pct2).toBeCloseTo(11.46764, 4);
    expect(move.abs1).toBeCloseTo(57.3382, 3);
    expect(move.low2).toBeCloseTo(1000 - 114.6764, 3);
    expect(move.high1).toBeCloseTo(1057.3382, 3);
  });

  it("RELIANCE on 1 Oct 2025 (the hub's example): 17.89% ATM IV over 27 days on 1,368.70 is ±₹66.60", () => {
    expect(expectedMove(1368.7, 0.1789, 27).abs1).toBeCloseTo(66.5969, 3);
  });

  it("is zero at or before T = 0", () => {
    expect(moveFraction(0.3, 0)).toBe(0);
    expect(moveFraction(0.3, -1)).toBe(0);
    expect(expectedMove(100, 0.3, 0).abs2).toBe(0);
  });

  it("backs σ out of the ATM straddle when the IV is missing (≈ the hub's own ATM IV)", () => {
    // 53.35 / (1377.4 · √(2/π) · √(27/365)) = 0.17848; the hub's ATM IV that day was 0.1789.
    expect(sigmaFromStraddle(53.35, 1377.4, 27)).toBeCloseTo(0.178484, 5);
    expect(sigmaFromStraddle(null, 1377.4, 27)).toBeNull();
    expect(sigmaFromStraddle(53.35, 1377.4, 0)).toBeNull();
    expect(expiryVol(leg({}))).toMatchObject({ iv: 0.1789, source: "atm_iv" });
    expect(expiryVol(leg({ atmIv: null }))).toMatchObject({ source: "straddle" });
    expect(expiryVol(leg({ atmIv: null }))!.iv).toBeCloseTo(0.178484, 5);
    expect(expiryVol(leg({ atmIv: null, straddle: null }))).toBeNull();
    expect(expiryVol(leg({}))!.straddlePct).toBeCloseTo(3.8733, 3);
  });

  it("lists the near and next expiries nearest first, each once", () => {
    const near = leg({ expiry: "2025-10-28", expiryDay: day("2025-10-28") });
    const next = leg({ expiry: "2025-11-25", expiryDay: day("2025-11-25"), atmIv: 0.2, days: 55 });
    expect(expiryVols({ near: next, next: near }).map((entry) => entry.expiry)).toEqual(["2025-10-28", "2025-11-25"]);
    expect(expiryVols({ near, next: near })).toHaveLength(1);
    expect(expiryVols({ near: null, next: null })).toEqual([]);
  });

  it("formats the move", () => {
    expect(movePctText(4.123)).toBe("±4.1%");
    expect(coneBand(100, 0.25)).toEqual({ up1: 125, down1: 75, up2: 150, down2: 50 });
  });
});

describe("trading days between two days", () => {
  it("uses the calendar where it reaches and weekdays beyond it", () => {
    const calendar = [day("2026-11-16"), day("2026-11-17"), day("2026-11-19")]; // 18 Nov a holiday
    expect(sessionsBetween(calendar, day("2026-11-13"), day("2026-11-23")).map((d) => new Date(d).toISOString().slice(0, 10))).toEqual([
      "2026-11-16",
      "2026-11-17",
      "2026-11-19",
      "2026-11-20",
      "2026-11-23",
    ]);
    expect(sessionsBetween(null, day("2026-11-13"), day("2026-11-17"))).toEqual([day("2026-11-16"), day("2026-11-17")]);
  });
});

describe("cone geometry on the time axis", () => {
  it("daily: one bar per session, weekends and holidays skipped, width from calendar days", () => {
    // Anchor Friday 13 Nov 2026; expiry Thursday 26 Nov. Sessions: 16–20, 23, 25 (24th a holiday), 26 → 8 bars, 13 days.
    const [cone] = coneGeometry({ anchorTime: day("2026-11-13"), intraday: false, barMinutes: 0, calendar: CALENDAR, expiries: [vol("2026-11-26", 0.3, 13)] });
    expect(cone.offset).toBe(8);
    expect(cone.days).toBe(13);
    expect(cone.k).toBeCloseTo(0.3 * Math.sqrt(13 / 365), 10);
    expect(cone.points[0]).toEqual({ offset: 0, days: 0, k: 0 });
    // Monday is the first bar after the anchor, three calendar days on: the weekend's variance is in it.
    expect(cone.points[1]).toMatchObject({ offset: 1, days: 3 });
    // The holiday has no bar: Monday 23rd is bar 5, Wednesday 25th bar 6 (12 days).
    expect(cone.points.map((point) => [point.offset, point.days])).toEqual([[0, 0], [1, 3], [2, 4], [3, 5], [4, 6], [5, 7], [6, 10], [7, 12], [8, 13]]);
    expect(cone.fillFrom).toBe(0);
  });

  it("daily: an expiry on a non-trading day ends on the session before it", () => {
    const [cone] = coneGeometry({ anchorTime: day("2026-11-13"), intraday: false, barMinutes: 0, calendar: CALENDAR, expiries: [vol("2026-11-24", 0.3)] });
    expect(cone.offset).toBe(6); // Mon 23 Nov
    expect(cone.days).toBe(10);
  });

  it("two expiries: the later cone's fill starts where the earlier ends; expired ones are dropped", () => {
    const cones = coneGeometry({
      anchorTime: day("2026-11-13"),
      intraday: false,
      barMinutes: 0,
      calendar: CALENDAR,
      expiries: [vol("2026-12-31", 0.25), vol("2026-11-12", 0.3), vol("2026-11-26", 0.3)],
    });
    expect(cones.map((cone) => cone.expiry)).toEqual(["2026-11-26", "2026-12-31"]);
    expect(cones[1].fillFrom).toBe(cones[0].offset);
    // 26 Nov → 31 Dec: 24 more sessions (25 Dec a holiday) → 32 bars; 48 calendar days.
    expect(cones[1].offset).toBe(32);
    expect(cones[1].days).toBe(48);
    expect(cones[1].k).toBeCloseTo(0.25 * Math.sqrt(48 / 365), 10);
  });

  it("intraday: the anchor session's remaining bars, then ⌈375 / minutes⌉ bars a session", () => {
    // 1h bars start 09:15 … 15:15 (7 a session). Anchor: Friday's 14:15 bar; one bar left (15:15, ends 15:30).
    const [cone] = coneGeometry({ anchorTime: ist("2026-11-13", "14:15"), intraday: true, barMinutes: 60, calendar: CALENDAR, expiries: [vol("2026-11-16", 0.4)] });
    expect(cone.offset).toBe(1 + 7);
    // From the anchor bar's end (15:15 Fri) to Monday's close (15:30): 3 days and 15 minutes.
    expect(cone.days).toBeCloseTo(3 + 15 / 1440, 10);
    expect(cone.points[1]).toMatchObject({ offset: 1 });
    expect(cone.points[1].days).toBeCloseTo(15 / 1440, 10);
    // Monday's first bar ends 10:15: 2 days 19 hours after Friday 15:15.
    expect(cone.points[2].days).toBeCloseTo(3 - 5 / 24, 10);
  });

  it("intraday: an expiry later the same day still gets its remaining bars", () => {
    const [cone] = coneGeometry({ anchorTime: ist("2026-11-26", "09:15"), intraday: true, barMinutes: 15, calendar: CALENDAR, expiries: [vol("2026-11-26", 0.4)] });
    expect(cone.offset).toBe(24); // 25 bars a session, the anchor is the first
    expect(cone.days).toBeCloseTo((375 - 15) / 1440, 10);
  });

  it("thins a long intraday cone but keeps the anchor and the expiry bar", () => {
    const [cone] = coneGeometry({ anchorTime: ist("2026-11-13", "15:29"), intraday: true, barMinutes: 1, calendar: CALENDAR, expiries: [vol("2026-12-31", 0.2)], maxPoints: 100 });
    expect(cone.points).toHaveLength(100);
    expect(cone.points[0].offset).toBe(0);
    expect(cone.points.at(-1)!.offset).toBe(cone.offset);
    expect(cone.offset).toBe(32 * 375);
  });

  it("nothing to draw without expiries", () => {
    expect(coneGeometry({ anchorTime: day("2026-11-13"), intraday: false, barMinutes: 0, calendar: CALENDAR, expiries: [] })).toEqual([]);
    expect(DAY_MS).toBe(86_400_000);
  });
});
