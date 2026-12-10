import { describe, expect, it } from "vitest";
import { candleLeft, candleWidths, crispLine, releaseVelocity } from "./pixels";

describe("candleWidths", () => {
  it("centres the wick: body and wick differ by an even number of device pixels", () => {
    for (const dpr of [1, 1.25, 1.5, 2, 3]) {
      for (let spacing = 0.5; spacing <= 80; spacing += 0.37) {
        const { body, wick } = candleWidths(spacing, dpr);
        expect(Number.isInteger(body) && Number.isInteger(wick), `${spacing} @${dpr}`).toBe(true);
        expect(body).toBeGreaterThanOrEqual(wick);
        expect((body - wick) % 2, `${spacing} @${dpr}`).toBe(0);
      }
    }
  });

  it("is a ¾ body with a gap between neighbours, and a one-pixel wick per DPR step", () => {
    expect(candleWidths(8, 1)).toEqual({ body: 5, wick: 1 });
    expect(candleWidths(8, 2)).toEqual({ body: 12, wick: 2 });
    expect(candleWidths(4, 1)).toEqual({ body: 3, wick: 1 });
    // Neighbours never touch once there is room for a gap.
    for (let spacing = 3; spacing <= 80; spacing += 0.5) expect(candleWidths(spacing, 1).body).toBeLessThan(spacing);
  });

  it("shrinks the body to the wick when zoomed far out", () => {
    expect(candleWidths(0.5, 1)).toEqual({ body: 1, wick: 1 });
    expect(candleWidths(1, 2)).toEqual({ body: 2, wick: 2 });
  });
});

describe("candleLeft", () => {
  it("puts the body on whole device pixels around the bar's centre", () => {
    expect(candleLeft(100, 5, 1)).toBe(98);
    expect(candleLeft(100.4, 12, 2)).toBe(195);
    expect(Number.isInteger(candleLeft(33.33, 7, 1.5))).toBe(true);
  });
});

describe("crispLine", () => {
  it("lands a 1 px line on a pixel centre at 1×, on a pixel edge at 2×", () => {
    expect(crispLine(10.2, 1)).toBe(10.5);
    expect(crispLine(10.2, 2)).toBe(10);
    expect(crispLine(10.8, 2)).toBe(11);
  });
});

describe("releaseVelocity", () => {
  it("measures the last ~100 ms of a drag", () => {
    const samples = [0, 20, 40, 60, 80, 100, 120].map((t) => ({ x: t * 2, t }));
    expect(releaseVelocity(samples, 125)).toBeCloseTo(2);
  });
  it("is zero when the pointer had stopped before release, or there is one sample", () => {
    expect(releaseVelocity([{ x: 0, t: 0 }, { x: 50, t: 10 }], 200)).toBe(0);
    expect(releaseVelocity([{ x: 0, t: 0 }], 5)).toBe(0);
  });
  it("keeps the direction (negative when dragged left)", () => {
    expect(releaseVelocity([{ x: 100, t: 0 }, { x: 60, t: 40 }], 45)).toBeCloseTo(-1);
  });
});
