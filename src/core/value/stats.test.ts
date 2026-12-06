import { describe, expect, it } from "vitest";
import { compound, covariance, fmin, mean, median, nansum, nullable, percentRank, quantile, rank, std } from "./stats";

// The helpers behave like the pandas/numpy calls the Python reference used.

describe("value stats helpers", () => {
  it("skips missing values like pandas", () => {
    expect(mean([1, NaN, 3])).toBe(2);
    expect(mean([NaN])).toBeNaN();
    expect(nansum([1, NaN, 2])).toBe(3);
    expect(median([3, NaN, 1, 2])).toBe(2);
    expect(median([4, 1, 3, 2])).toBe(2.5);
  });

  it("uses the right degrees of freedom", () => {
    expect(std([1, 2, 3, 4], 1)).toBeCloseTo(1.2909944, 6);
    expect(std([1, 2, 3, 4], 0)).toBeCloseTo(1.1180340, 6);
    expect(std([5], 1)).toBeNaN();
    expect(covariance([1, 2, 3, NaN], [2, 4, 6, 100])).toBeCloseTo(2, 10);
  });

  it("interpolates quantiles linearly", () => {
    expect(quantile([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 0.9)).toBeCloseTo(9.1, 10);
    expect(quantile([NaN], 0.5)).toBeNaN();
  });

  it("ranks with ties averaged, missing left missing", () => {
    expect(rank([10, 20, 20, NaN, 5])).toEqual([2, 3.5, 3.5, NaN, 1]);
    expect(percentRank([10, 20, 20, NaN, 5])).toEqual([0.5, 0.875, 0.875, NaN, 0.25]);
    expect(percentRank([10, 20, 30], false)).toEqual([1, 2 / 3, 1 / 3]);
  });

  it("fmin, compound and nullable", () => {
    expect(fmin(NaN, 2)).toBe(2);
    expect(fmin(1, NaN)).toBe(1);
    expect(fmin(3, 2)).toBe(2);
    expect(compound([0.1, NaN, 0.1])).toBeCloseTo(0.21, 10);
    expect(nullable(NaN)).toBeNull();
    expect(nullable(Infinity)).toBeNull();
    expect(nullable(1.23456, 2)).toBe(1.23);
  });
});
