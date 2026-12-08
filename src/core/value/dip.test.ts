import { describe, expect, it } from "vitest";
import { breakoutLevel, buildDip, clusterLevels, DIP_MIN_BARS, lastSession, pivotHighs, pivotLows, rupees, supportLevels, volumeDryUp } from "./dip";
import type { Close } from "./inputs";

// The Dip finder's pure parts (issue #113) on synthetic series whose pivots,
// averages and breakouts are known by construction.

const DAY = 86_400_000;
const START = Date.UTC(2023, 0, 2);

/** Bars from closes: high/low 0.5% around the close, volume 1,000 unless given. */
function bars(closes: readonly number[], extra: (i: number) => Partial<Close> = () => ({})): Close[] {
  return closes.map((c, i) => ({ t: START + i * DAY, c, h: c * 1.005, l: c * 0.995, v: 1_000, ...extra(i) }));
}
const flat = (count: number, value: number) => Array.from({ length: count }, () => value);
const ramp = (count: number, from: number, to: number) => Array.from({ length: count }, (_, i) => from + ((to - from) * (i + 1)) / count);

describe("pivots and clusters", () => {
  it("finds the lowest point within ±5 sessions, once for a flat bottom, and only when confirmed", () => {
    const values = [10, 9, 8, 7, 6, 5, 6, 7, 8, 9, 10, 9, 8, 7, 6, 6, 7, 8, 9, 10, 11, 9];
    expect(pivotLows(values)).toEqual([5, 14]);
    expect(pivotHighs(values)).toEqual([10]);
    // The last 5 values can't be a pivot yet.
    expect(pivotLows([5, 6, 7, 8, 9, 10, 9, 8, 7, 6, 5])).toEqual([]);
  });

  it("clusters prices within 2% of the cluster's lowest, greedily from the bottom", () => {
    // 101.5 is more than 2% over 99: a cluster of its own.
    expect(clusterLevels([100, 100.9, 130, 99, 131, 150, 101.5])).toEqual([
      { price: (99 + 100 + 100.9) / 3, touches: 3 },
      { price: 101.5, touches: 1 },
      { price: 130.5, touches: 2 },
      { price: 150, touches: 1 },
    ]);
  });
});

describe("support levels", () => {
  // Two dips to ~100 (pivot lows a year apart), a rally to 140, then a pullback to 102.
  const path = [...flat(40, 120), ...ramp(20, 120, 100), ...ramp(30, 100, 125), ...flat(150, 125), ...ramp(20, 125, 100.5), ...ramp(60, 100.5, 140), ...flat(60, 140), ...ramp(40, 140, 102)];

  it("finds the swing-low cluster with its touches; the averages, ~19% over the price, are out of range", () => {
    const levels = supportLevels(bars(path));
    expect(levels).toHaveLength(1);
    const swing = levels[0];
    expect(swing).toMatchObject({ kind: "swing_low", touches: 2 });
    expect(swing.price).toBeCloseTo(((100 + 100.5) / 2) * 0.995, 6);
    expect(swing.distance).toBeCloseTo(102 / swing.price - 1, 6);
  });

  it("keeps the nearest 4 within −10% … +15%, nearest first", () => {
    // Three swing-low clusters (two touches each) at 100, 110 and 120 under a price of 125, plus the averages.
    const leg = (low: number) => [...ramp(15, 130, low), ...ramp(15, low, 130)];
    const series = [...flat(100, 130), ...leg(100), ...leg(110), ...leg(120), ...leg(100), ...leg(110), ...leg(120), ...flat(40, 130), ...ramp(10, 130, 125)];
    const levels = supportLevels(bars(series));
    expect(levels.length).toBe(4);
    const distances = levels.map((level) => Math.abs(level.distance));
    expect(distances).toEqual([...distances].sort((a, b) => a - b));
    for (const level of levels) expect(level.distance).toBeGreaterThanOrEqual(-0.1);
    for (const level of levels) expect(level.distance).toBeLessThanOrEqual(0.15);
    expect(levels.filter((level) => level.kind === "swing_low").map((level) => Math.round(level.price))).toContain(119);
  });

  it("drops a single low and levels outside −10% … +15%", () => {
    // One pivot low at 80 (no second touch), far below anyway.
    const levels = supportLevels(bars([...flat(300, 120), ...ramp(10, 120, 80), ...ramp(10, 80, 120), ...flat(30, 120)]));
    expect(levels.some((level) => level.kind === "swing_low")).toBe(false);
  });

  it("finds the old high a stock broke out of after a base, not a run of new highs", () => {
    // A year under 120 (high at session 100), a breakout to 150, back to 123.
    const closes = [...ramp(100, 100, 120), ...flat(200, 110), ...ramp(30, 110, 150), ...ramp(20, 150, 123)];
    const breakout = breakoutLevel(closes)!;
    expect(breakout.price).toBe(120);
    expect(closes[breakout.at - 1]).toBeLessThanOrEqual(120);
    expect(closes[breakout.at]).toBeGreaterThan(120);
    expect(supportLevels(bars(closes)).find((level) => level.kind === "breakout")).toMatchObject({ price: 120, distance: 123 / 120 - 1 });
    // A steady climb: every new high is a step, not a breakout.
    expect(breakoutLevel(ramp(400, 100, 200))).toBeNull();
  });
});

describe("the dip state", () => {
  // A long, steep rise (the 200-day average rising, far under the high), then a pullback.
  const rise = ramp(400, 100, 300);
  const pulled = (to: number, sessions = 30) => [...rise, ...ramp(sessions, 300, to)];
  const ma200 = (closes: readonly number[]) => closes.slice(-200).reduce((sum, c) => sum + c, 0) / 200;

  it("is null near the high or without enough history", () => {
    expect(buildDip(bars(rise))).toBeNull();
    expect(buildDip(bars(pulled(280)))).toBeNull(); // 6.7% under the high
    expect(buildDip(bars(pulled(250).slice(-(DIP_MIN_BARS - 1))))).toBeNull();
  });

  it("is at_support within 3% above the rising 200-day average, with a note that says what breaks it", () => {
    const closes = pulled(240);
    const target = ma200(closes) * 1.015;
    const adjusted = [...closes.slice(0, -1), target];
    const dip = buildDip(bars(adjusted))!;
    expect(dip.state).toBe("at_support");
    expect(dip.trendUp).toBe(true);
    expect(dip.supports[0]).toMatchObject({ kind: "ma200", touches: 1 });
    expect(dip.supports[0].distance).toBeCloseTo(target / ma200(adjusted) - 1, 4);
    expect(dip.offHigh).toBeCloseTo(target / 300 - 1, 4);
    expect(dip.note).toMatch(/^At its rising 200-day average \(₹\d+, 1\.\d% below the price\) after a \d+% pullback; a close under ₹\d+ breaks it\.$/);
    expect(dip.turnedOn).toBeNull();
  });

  it("is turning when the last session rose ≥ 2% on ≥ 1.5× volume and closed near its high, off a support", () => {
    const closes = pulled(240);
    const before = ma200(closes);
    const last = before * 1.03;
    const series = [...closes.slice(0, -2), before, last];
    const turn = (i: number): Partial<Close> => (i === series.length - 1 ? { v: 2_000, h: last * 1.002, l: before * 0.999 } : {});
    const dip = buildDip(bars(series, turn))!;
    expect(dip.state).toBe("turning");
    expect(dip.turnedOn).toBe(START + (series.length - 1) * DAY);
    expect(dip.note).toMatch(/^Turned up 3\.0% on 2\.0× volume/);
    // The same day on ordinary volume is only at a support (or a pullback).
    expect(buildDip(bars(series, (i) => (i === series.length - 1 ? { h: last * 1.002, l: before * 0.999 } : {})))!.state).not.toBe("turning");
  });

  it("is broken more than 3% under the nearest support it held within 10 sessions", () => {
    // A sharp 6-session fall from the high, through the 50-day average.
    const series = [...ramp(300, 100, 300), ...ramp(6, 300, 268)];
    const dip = buildDip(bars(series))!;
    expect(dip.supports[0].kind).toBe("ma50");
    expect(dip.supports[0].distance).toBeLessThan(-0.03);
    expect(dip.state).toBe("broken");
    expect(dip.note).toMatch(/^Closed \d\.\d% under .* which it held \d+ sessions? ago; wait for a close back above ₹\d+\.$/);
  });

  it("is a knife ≥ 30% under the high with a falling 200-day average", () => {
    const series = [...ramp(200, 100, 200), ...ramp(200, 200, 120)];
    const dip = buildDip(bars(series))!;
    expect(dip.trendUp).toBe(false);
    expect(dip.state).toBe("knife");
    expect(dip.note).toMatch(/falling 200-day average/);
  });

  it("is a pullback when no support is close below, and counts the sessions since it was near its high", () => {
    // 30 sessions down from 400: under the 50-day average for over 10 sessions, ~4% over the 200-day.
    const series = [...ramp(400, 100, 400), ...ramp(30, 400, 358)];
    const dip = buildDip(bars(series))!;
    expect(dip.state).toBe("pullback");
    expect(dip.note).toMatch(/^\d+% under its high and not at support yet: its rising 200-day average is at ₹\d+, [3-5]\.\d% below the price\.$/);
    // Within 5% of the high until the close fell under 380.
    const lastNear = series.findLastIndex((c) => c >= 380);
    expect(dip.daysInDip).toBe(series.length - 1 - lastNear);
  });
});

describe("volume", () => {
  it("compares the last 10 sessions' volume with the 50 before", () => {
    const series = bars(flat(60, 100), (i) => ({ v: i >= 50 ? 500 : 1_000 }));
    expect(volumeDryUp(series)).toBeCloseTo(0.5, 6);
    expect(volumeDryUp(flat(60, 100).map((c, i) => ({ t: i, c })))).toBeNull();
  });

  it("measures the last session against the median of the 20 before", () => {
    const series = bars([...flat(21, 100), 103], (i) => (i === 21 ? { v: 3_000, h: 103.5, l: 99.5 } : {}));
    const turn = lastSession(series)!;
    expect(turn.change).toBeCloseTo(0.03, 6);
    expect(turn.volumeRatio).toBe(3);
    expect(turn.closeInRange).toBeCloseTo(3.5 / 4, 6);
  });
});

describe("rupees", () => {
  it("groups digits the Indian way and keeps paise under ₹100", () => {
    expect(rupees(1512.4)).toBe("₹1,512");
    expect(rupees(1234567)).toBe("₹12,34,567");
    expect(rupees(45.3)).toBe("₹45.30");
    expect(rupees(999)).toBe("₹999");
  });
});
