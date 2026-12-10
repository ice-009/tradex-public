import { describe, expect, it } from "vitest";
import { priceRangeLayout } from "./rangeLayout";

describe("priceRangeLayout", () => {
  it("puts the stop left of the entry and the target right, in R", () => {
    const layout = priceRangeLayout({ stop: 90, entry: 100, target: 120 })!;
    expect(layout.rr).toBe(2);
    expect(layout.stop).toBe(0);
    expect(layout.entry).toBeCloseTo(1 / 3, 3);
    expect(layout.target).toBe(1);
    expect(layout.rewardEnd).toBe(1);
  });
  it("draws a short the same way round", () => {
    const layout = priceRangeLayout({ stop: 110, entry: 100, target: 80 })!;
    expect(layout.rr).toBe(2);
    expect(layout.stop).toBe(0);
    expect(layout.target).toBe(1);
  });
  it("is open-ended to 2R without a target", () => {
    const layout = priceRangeLayout({ stop: 95, entry: 100, target: null, last: 102.5 })!;
    expect(layout.rr).toBeNull();
    expect(layout.target).toBeNull();
    expect(layout.entry).toBeCloseTo(1 / 3, 3);
    expect(layout.last).toBe(0.5);
  });
  it("widens the scale for a last price past the stop", () => {
    const layout = priceRangeLayout({ stop: 90, entry: 100, target: 110, last: 85 })!;
    // −1.5R (the last price) to +1R (the target): the stop sits a fifth of the way along.
    expect(layout.last).toBe(0);
    expect(layout.stop).toBe(0.2);
  });
  it("has no layout without risk", () => {
    expect(priceRangeLayout({ stop: 100, entry: 100, target: 120 })).toBeNull();
  });
});
