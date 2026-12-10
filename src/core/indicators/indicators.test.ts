import { describe, expect, it } from "vitest";
import type { Bar } from "@/core/types";
import { INDICATORS, resolveParams } from "./indicators";
import { anchoredVwap } from "./anchoredVwap";
import { volumeProfile, volumeProfileAnnotations } from "./volumeProfile";
import { alignCloses, pctChange, rebaseIndex, rebased } from "./compare";

// Known values for the chart's main indicators (issue #164). Each case is
// either a published worked example (StockCharts' RSI table) or a series whose
// answer follows by hand (a straight line, a constant, two short sessions).

const DAY = 864e5;
const IST_NOON = 6.5 * 3_600_000; // 12:00 IST in UTC ms after midnight UTC

function bar(time: number, open: number, high: number, low: number, close: number, volume = 0): Bar {
  return { time, open, high, low, close, volume };
}

const fromCloses = (closes: number[]) => closes.map((c, i) => bar(i * DAY, c, c, c, c, 1000));

function calc(type: string, bars: Bar[], params: Record<string, number> = {}) {
  const def = INDICATORS[type];
  return def.calc(bars, resolveParams(def, params));
}

describe("RSI (Wilder) — StockCharts' worked example", () => {
  // chartschool.stockcharts.com, "Relative Strength Index (RSI)", calculation table (14 periods).
  // The table rounds its averages (first RSI 70.53); unrounded, Wilder's averages give 70.46, 66.25…
  const closes = [
    44.34, 44.09, 44.15, 43.61, 44.33, 44.83, 45.1, 45.42, 45.84, 46.08, 45.89, 46.03, 45.61, 46.28, 46.28, 46.0, 46.03, 46.41, 46.22, 45.64,
  ];
  it("matches the published values", () => {
    const { rsi } = calc("rsi", fromCloses(closes), { length: 14 });
    expect(Number.isNaN(rsi[13])).toBe(true);
    expect(rsi[14]).toBeCloseTo(70.464, 2);
    expect(rsi[15]).toBeCloseTo(66.25, 2);
    expect(rsi[16]).toBeCloseTo(66.481, 2);
    expect(rsi[17]).toBeCloseTo(69.347, 2);
    expect(rsi[18]).toBeCloseTo(66.295, 2);
    expect(rsi[19]).toBeCloseTo(57.915, 2);
  });
});

describe("MACD on a straight line", () => {
  // An SMA-seeded EMA of a straight line lags it by exactly (n − 1)/2 bars,
  // so MACD(12, 26) = (x − 5.5) − (x − 12.5) = 7, the signal is 7 and the histogram 0.
  const bars = fromCloses(Array.from({ length: 60 }, (_, i) => 100 + i));
  it("is 7 with a flat signal and no histogram", () => {
    const { macd, signal, hist } = calc("macd", bars);
    expect(Number.isNaN(macd[24])).toBe(true);
    expect(macd[25]).toBeCloseTo(7, 9);
    expect(macd[59]).toBeCloseTo(7, 9);
    expect(Number.isNaN(signal[32])).toBe(true);
    expect(signal[33]).toBeCloseTo(7, 9);
    expect(hist[59]).toBeCloseTo(0, 9);
  });
});

describe("Bollinger Bands", () => {
  it("collapse onto a constant price", () => {
    const { upper, basis, lower } = calc("bb", fromCloses(Array(25).fill(50)));
    expect(basis[24]).toBe(50);
    expect(upper[24]).toBe(50);
    expect(lower[24]).toBe(50);
  });
  it("are SMA ± 2 population σ", () => {
    // Closes 2, 4, 4, 4, 5, 5, 7, 9: mean 5, population σ 2.
    const { upper, basis, lower } = calc("bb", fromCloses([2, 4, 4, 4, 5, 5, 7, 9]), { length: 8, mult: 2 });
    expect(basis[7]).toBeCloseTo(5, 12);
    expect(upper[7]).toBeCloseTo(9, 12);
    expect(lower[7]).toBeCloseTo(1, 12);
  });
});

describe("ATR (Wilder)", () => {
  // True ranges 2, 3 (gap up: high − previous close), 4, 2; ATR(2) seeds with SMA(2, 3) = 2.5,
  // then (2.5 + 4) / 2 = 3.25 and (3.25 + 2) / 2 = 2.625.
  const bars = [bar(0, 10, 11, 9, 10), bar(DAY, 12, 13, 12, 12.5), bar(2 * DAY, 12, 13, 9, 10), bar(3 * DAY, 10, 11, 9, 10)];
  it("is the RMA of the true range", () => {
    const { atr } = calc("atr", bars, { length: 2 });
    expect(Number.isNaN(atr[0])).toBe(true);
    expect(atr[1]).toBeCloseTo(2.5, 12);
    expect(atr[2]).toBeCloseTo(3.25, 12);
    expect(atr[3]).toBeCloseTo(2.625, 12);
  });
});

describe("Donchian Channels", () => {
  const bars = [bar(0, 5, 6, 4, 5), bar(DAY, 5, 9, 5, 8), bar(2 * DAY, 8, 8, 2, 3), bar(3 * DAY, 3, 4, 3, 4)];
  it("are the highest high and lowest low of n bars", () => {
    const { upper, basis, lower } = calc("donchian", bars, { length: 3 });
    expect(Number.isNaN(upper[1])).toBe(true);
    expect([upper[2], lower[2], basis[2]]).toEqual([9, 2, 5.5]);
    expect([upper[3], lower[3], basis[3]]).toEqual([9, 2, 5.5]);
  });
});

describe("Ichimoku on a rising staircase", () => {
  // Bar i: low i, high i + 1. Mid(n) at bar i = (i + 1 + i − n + 1) / 2 = i + 1 − n/2.
  const bars = Array.from({ length: 80 }, (_, i) => bar(i * DAY, i + 0.5, i + 1, i, i + 0.5));
  it("has the conversion, base and spans of the midpoints", () => {
    const { conversion, base, spanA, spanB, lagging } = calc("ichimoku", bars);
    expect(conversion[70]).toBeCloseTo(70 + 1 - 4.5, 12);
    expect(base[70]).toBeCloseTo(70 + 1 - 13, 12);
    expect(spanA[70]).toBeCloseTo((66.5 + 58) / 2, 12);
    expect(spanB[70]).toBeCloseTo(70 + 1 - 26, 12);
    expect(lagging[70]).toBe(70.5);
    expect(Number.isNaN(spanB[50])).toBe(true);
  });
  it("plots the spans 25 bars ahead and the lagging span 25 behind", () => {
    const def = INDICATORS.ichimoku;
    const params = resolveParams(def, {});
    const offsets = Object.fromEntries(def.outputs.map((output) => [output.key, output.offset?.(params) ?? 0]));
    expect(offsets).toMatchObject({ spanA: 25, spanB: 25, lagging: -25, conversion: 0 });
  });
});

describe("Supertrend", () => {
  // ATR(1) is each bar's true range and the factor 1, so the bands are hl2 ± TR. Worked by hand, bar by bar.
  const bars = [bar(0, 10, 11, 9, 10), bar(DAY, 11, 15, 11, 14), bar(2 * DAY, 14, 16, 14, 15), bar(3 * DAY, 15, 15, 9, 9)];
  it("flips up on a close through the upper band and back down through the lower one", () => {
    const { up, down } = calc("supertrend", bars, { period: 1, factor: 1 });
    // Bar 0: down, line = upper band 10 + 2 = 12.
    expect(down[0]).toBe(12);
    expect(Number.isNaN(up[0])).toBe(true);
    // Bar 1: TR = 15 − 10 = 5, mid 13 → basic lower 8, basic upper 18; final upper stays 12 (18 > 12, prev close 10 ≤ 12);
    // close 14 > 12 → up trend; final lower = max-ratchet(8 vs 8) = 8.
    expect(up[1]).toBe(8);
    // Bar 2: TR 2, mid 15 → basic lower 13 > 8 → 13; still up.
    expect(up[2]).toBe(13);
    // Bar 3: TR = max(6, |15 − 15|, |9 − 15|) = 6, mid 12 → basic lower 6 < 13 and prev close 15 ≥ 13 → lower stays 13;
    // close 9 < 13 → down trend. Bar 2 had reset the upper band to its basic 17 (prev close 14 > 12);
    // bar 3's basic upper 18 is not below 17 and prev close 15 is not above it, so it stays 17.
    expect(down[3]).toBe(17);
    expect(Number.isNaN(up[3])).toBe(true);
  });
});

describe("VWAP (session)", () => {
  // Two IST days: day 1 hlc3 10 (vol 100) and 13 (vol 300) → (1000 + 3900) / 400 = 12.25; day 2 resets.
  const day1 = 20_000 * DAY + IST_NOON;
  const bars = [
    bar(day1 - 3_600_000, 10, 11, 9, 10, 100),
    bar(day1, 12, 14, 12, 13, 300),
    bar(day1 + DAY, 20, 21, 19, 20, 50),
  ];
  it("weights hlc3 by volume and resets each session", () => {
    const { vwap } = calc("vwap", bars);
    expect(vwap[0]).toBeCloseTo(10, 12);
    expect(vwap[1]).toBeCloseTo(12.25, 12);
    expect(vwap[2]).toBeCloseTo(20, 12);
  });
});

describe("anchored VWAP", () => {
  const bars = [bar(0, 1, 1, 1, 1, 5), bar(DAY, 10, 11, 9, 10, 100), bar(2 * DAY, 12, 14, 12, 13, 300), bar(3 * DAY, 20, 21, 19, 20, 50)];
  it("starts at the anchor and never resets", () => {
    const line = anchoredVwap(bars, 1);
    expect(Number.isNaN(line[0])).toBe(true);
    expect(line[1]).toBeCloseTo(10, 12);
    expect(line[2]).toBeCloseTo(12.25, 12);
    expect(line[3]).toBeCloseTo((1000 + 3900 + 1000) / 450, 12);
  });
  it("falls back to the average typical price without volume (an index)", () => {
    const flat = bars.map((entry) => ({ ...entry, volume: 0 }));
    expect(anchoredVwap(flat, 1)[2]).toBeCloseTo((10 + 13) / 2, 12);
  });
});

describe("volume profile", () => {
  // Rows of 1 between 0 and 4. Bar A covers 0–2 (vol 200, up), bar B 1–2 (vol 300, down), bar C 3–4 (vol 50).
  const bars = [bar(0, 0.5, 2, 0, 1.5, 200), bar(DAY, 2, 2, 1, 1, 300), bar(2 * DAY, 3, 4, 3, 4, 50)];
  const profile = volumeProfile(bars, 0, 2, 4, 70)!;
  it("spreads each bar's volume over the rows it covers", () => {
    expect(profile.rows.map((row) => row.volume)).toEqual([100, 400, 0, 50]);
    expect(profile.rows.map((row) => row.up)).toEqual([100, 100, 0, 50]);
    expect(profile.total).toBe(550);
  });
  it("finds the point of control and the 70% value area", () => {
    expect(profile.poc).toBe(1);
    // 400 / 550 = 73% ≥ 70%: the POC row alone is the value area.
    expect([profile.vaLow, profile.vaHigh]).toEqual([1, 1]);
    const wider = volumeProfile(bars, 0, 2, 4, 90)!;
    expect([wider.vaLow, wider.vaHigh]).toEqual([0, 1]);
  });
  it("only counts the bars in view, and none without volume", () => {
    expect(volumeProfile(bars, 2, 2, 4)!.total).toBe(50);
    expect(volumeProfile(bars.map((entry) => ({ ...entry, volume: 0 })), 0, 2, 4)).toBeNull();
  });
  it("draws rows against the right edge, the longest at the chosen width", () => {
    const ann = volumeProfileAnnotations(profile, 0, 100, 25);
    expect(ann.boxes).toHaveLength(3);
    const poc = ann.boxes.find((box) => box.tooltip?.startsWith("Point of control"))!;
    expect(poc.x1).toBeCloseTo(75, 9);
    expect(poc.x2).toBeNull();
  });
});

describe("compare overlay", () => {
  const main = [bar(0, 0, 0, 0, 100), bar(DAY, 0, 0, 0, 110), bar(2 * DAY, 0, 0, 0, 121), bar(5 * DAY, 0, 0, 0, 100)];
  const other = [bar(0, 0, 0, 0, 50), bar(2 * DAY, 0, 0, 0, 60)];
  const aligned = alignCloses(main, other, DAY);
  it("lines the other closes up by time, leaving long gaps empty", () => {
    expect(aligned[0]).toBe(50);
    expect(aligned[1]).toBe(50); // the day after, within one bar
    expect(aligned[2]).toBe(60);
    expect(Number.isNaN(aligned[3])).toBe(true); // three days later: a gap, not a flat copy
  });
  it("rebases onto the chart's close at the first bar in view", () => {
    expect(rebaseIndex(main, aligned, 0, 3)).toBe(0);
    expect(rebased(aligned, 0, 100, 2)).toBeCloseTo(120, 12);
    expect(pctChange(aligned, 0, 2)).toBeCloseTo(20, 12);
    expect(pctChange(main.map((entry) => entry.close), 0, 2)).toBeCloseTo(21, 12);
    expect(rebaseIndex(main, aligned, 3, 3)).toBe(-1);
  });
});
