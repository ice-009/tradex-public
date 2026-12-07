import { describe, expect, it } from "vitest";
import { DAY_MS } from "@/core/market/session";
import type { ExpiryVol } from "./expectedMove";
import { distinctResults, impliedEventMove, moveStats, pastResultsMoves, resultsMoveText, resultsMoveView, type PastResultsMove } from "./resultsMove";

const day = (iso: string) => Date.parse(`${iso}T00:00:00Z`);
const OPTION_DAY = day("2026-11-13");

const vol = (expiry: string, iv: number, straddlePct: number | null = null): ExpiryVol => ({
  expiry,
  expiryDay: day(expiry),
  days: (day(expiry) - OPTION_DAY) / DAY_MS,
  iv,
  source: "atm_iv",
  straddlePct,
  flags: [],
});

// Near expiry 23 Nov (10 days), next 21 Dec (38 days).
const NEAR = "2026-11-23";
const NEXT = "2026-12-21";

describe("the move options price for results", () => {
  it("results between the near and the next expiry: e² = (σ_next² − σ_near²) · T_next", () => {
    const move = impliedEventMove([vol(NEAR, 0.3), vol(NEXT, 0.4)], OPTION_DAY, day("2026-12-04"))!;
    // √((0.16 − 0.09) × 38/365) = 8.5368%
    expect(move.method).toBe("term");
    expect(move.expiry).toBe(NEXT);
    expect(move.pct).toBeCloseTo(8.53679, 4);
    expect(move.baseIv).toBeCloseTo(0.3, 10);
  });

  it("results before the near expiry (both span them): solved from the two expiries", () => {
    const move = impliedEventMove([vol(NEAR, 0.5), vol(NEXT, 0.35)], OPTION_DAY, day("2026-11-18"))!;
    // b² = (0.35²·38 − 0.5²·10)/(28·365)… → b = 27.742%, e = 6.8853%
    expect(move.method).toBe("term");
    expect(move.expiry).toBe(NEAR);
    expect(move.pct).toBeCloseTo(6.88528, 4);
    expect(move.baseIv).toBeCloseTo(0.277424, 5);
  });

  it("recovers a known jump: 25% ordinary vol plus a 6% results move priced into both expiries", () => {
    const [t1, t2] = [10 / 365, 38 / 365];
    const near = Math.sqrt(0.25 ** 2 + 0.06 ** 2 / t1);
    const next = Math.sqrt(0.25 ** 2 + 0.06 ** 2 / t2);
    const move = impliedEventMove([vol(NEAR, near), vol(NEXT, next)], OPTION_DAY, day("2026-11-20"))!;
    expect(move.pct).toBeCloseTo(6, 10);
    expect(move.baseIv).toBeCloseTo(0.25, 10);
    // Results after the near expiry, priced only into the next one.
    const later = impliedEventMove([vol(NEAR, 0.25), vol(NEXT, next)], OPTION_DAY, day("2026-12-01"))!;
    expect(later.pct).toBeCloseTo(6, 10);
  });

  it("falls back to the spanning expiry's straddle when the term structure prices no jump", () => {
    const move = impliedEventMove([vol(NEAR, 0.4), vol(NEXT, 0.3, 4.0)], OPTION_DAY, day("2026-12-04"))!;
    expect(move.method).toBe("straddle");
    expect(move.expiry).toBe(NEXT);
    expect(move.pct).toBeCloseTo(4.0 / Math.sqrt(2 / Math.PI), 10);
    // Without a straddle: σ√T of that expiry.
    const bare = impliedEventMove([vol(NEAR, 0.4), vol(NEXT, 0.3)], OPTION_DAY, day("2026-12-04"))!;
    expect(bare.pct).toBeCloseTo(30 * Math.sqrt(38 / 365), 10);
  });

  it("nothing for results after the last expiry, on or before the option day, or on an expiry day's own close", () => {
    expect(impliedEventMove([vol(NEAR, 0.3), vol(NEXT, 0.4)], OPTION_DAY, day("2026-12-21"))).toBeNull();
    expect(impliedEventMove([vol(NEAR, 0.3), vol(NEXT, 0.4)], OPTION_DAY, OPTION_DAY)).toBeNull();
    // Results on the near expiry day: only the next expiry spans them.
    expect(impliedEventMove([vol(NEAR, 0.3), vol(NEXT, 0.4)], OPTION_DAY, day(NEAR))!.expiry).toBe(NEXT);
  });
});

/** Weekday bars with closes given per day; others flat at 100. */
function bars(from: string, to: string, closes: Record<string, number>) {
  const out: Array<{ t: number; c: number }> = [];
  for (let t = day(from); t <= day(to); t += DAY_MS) {
    const weekday = new Date(t).getUTCDay();
    if (weekday === 0 || weekday === 6) continue;
    out.push({ t, c: closes[new Date(t).toISOString().slice(0, 10)] ?? 100 });
  }
  return out;
}

describe("past results moves: close before → close after", () => {
  it("takes the session before and the session after the results day", () => {
    // Thursday results: Wednesday's close → Friday's close.
    const series = bars("2026-01-01", "2026-03-31", { "2026-01-14": 200, "2026-01-16": 210 });
    const [move] = pastResultsMoves([day("2026-01-15")], series, day("2026-03-31"));
    expect(move).toEqual({ day: day("2026-01-15"), beforeDay: day("2026-01-14"), afterDay: day("2026-01-16"), closeBefore: 200, closeAfter: 210, pct: 5 });
  });

  it("a Saturday board meeting: Friday's close → Monday's close", () => {
    const series = bars("2026-01-01", "2026-03-31", { "2026-01-16": 100, "2026-01-19": 92 });
    const [move] = pastResultsMoves([day("2026-01-17")], series, day("2026-03-31"));
    expect([move.beforeDay, move.afterDay]).toEqual([day("2026-01-16"), day("2026-01-19")]);
    expect(move.pct).toBeCloseTo(-8, 10);
  });

  it("counts a meeting listed on two dates (moved) once, on the later date", () => {
    expect(distinctResults([day("2026-01-15"), day("2026-01-22"), day("2026-04-20"), day("2026-01-15")])).toEqual([day("2026-01-22"), day("2026-04-20")]);
  });

  it("needs the session after the results to be known by the day shown, and no gap in the bars", () => {
    const series = bars("2026-01-01", "2026-03-31", {});
    // The day after isn't known on the results day itself.
    expect(pastResultsMoves([day("2026-03-30")], series, day("2026-03-30"))).toEqual([]);
    // A month with no bars around it.
    const gappy = series.filter((bar) => bar.t < day("2026-02-01") || bar.t > day("2026-02-20"));
    expect(pastResultsMoves([day("2026-02-10")], gappy, day("2026-03-31"))).toEqual([]);
  });

  it("keeps the last eight", () => {
    const series = bars("2024-01-01", "2026-12-31", {});
    const quarters = Array.from({ length: 11 }, (_, i) => day("2024-01-20") + i * 91 * DAY_MS);
    const moves = pastResultsMoves(quarters, series, day("2026-12-31"));
    expect(moves).toHaveLength(8);
    expect(moves[0].day).toBe(quarters[3]);
  });

  it("summarises the sizes: range and median of the absolute moves", () => {
    const moves = [5, -2.1, 9.8, -4, 4.5, 3].map((pct) => ({ pct }) as PastResultsMove);
    expect(moveStats(moves)).toEqual({ count: 6, min: 2.1, max: 9.8, median: 4.25 });
    expect(moveStats(moves.slice(0, 3))!.median).toBe(5);
    expect(moveStats([])).toBeNull();
  });
});

describe("the results-move view", () => {
  it("reads like the issue's example", () => {
    const text = resultsMoveText(day("2027-01-12"), { pct: 6.2, method: "term", expiry: "2027-01-28", baseIv: 0.3 }, { count: 8, min: 2.1, max: 9.8, median: 4.5 });
    expect(text).toBe("Options imply ±6.2% for results on 12 Jan; the last 8 results moved 2.1–9.8% (median 4.5%).");
    expect(resultsMoveText(day("2027-01-12"), { pct: 9, method: "straddle", expiry: "2027-01-28", baseIv: null }, null)).toBe(
      "Results on 12 Jan: the 28 Jan options price ±9.0% to expiry, ordinary days included; no past results moves to compare.",
    );
  });

  it("picks the first results after the option day that an expiry spans, and the moves before them", () => {
    const series = bars("2024-06-01", "2026-11-13", { "2026-08-07": 100, "2026-08-10": 104 });
    const events = [
      { day: day("2026-08-08"), purpose: "Financial Results" }, // a Saturday: Fri 7th → Mon 10th, +4%
      { day: day("2026-12-04"), purpose: "Financial Results/Dividend" },
      { day: day("2027-02-05"), purpose: "Financial Results" },
    ];
    const view = resultsMoveView({ expiries: [vol(NEAR, 0.3), vol(NEXT, 0.4)], optionDay: OPTION_DAY, through: OPTION_DAY, events, bars: series })!;
    expect(view.day).toBe(day("2026-12-04"));
    expect(view.implied!.pct).toBeCloseTo(8.53679, 4);
    expect(view.past.map((move) => move.day)).toEqual([day("2026-08-08")]);
    expect(view.text).toBe("Options imply ±8.5% for results on 4 Dec; the last results moved 4.0%.");
    // Results after the last expiry, or none: no view.
    expect(resultsMoveView({ expiries: [vol(NEAR, 0.3)], optionDay: OPTION_DAY, through: OPTION_DAY, events, bars: series })).toBeNull();
    expect(resultsMoveView({ expiries: [], optionDay: OPTION_DAY, through: OPTION_DAY, events, bars: series })).toBeNull();
  });
});
