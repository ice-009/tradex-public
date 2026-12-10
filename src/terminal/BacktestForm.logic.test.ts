import { describe, expect, it } from "vitest";
import { firstClause, periodTrack, toggleSorted } from "./BacktestForm.logic";

const DAY = 86_400_000;
const stored = { from: 100 * DAY, to: 200 * DAY };

describe("period track", () => {
  it("uses stored endpoints for an unrestricted period", () => {
    expect(periodTrack(stored, {from: null, to: null})).toMatchObject({
      stored: {left: 0, width: 100}, selected: {left: 0, width: 100}, archive: false,
    });
  });
  it("keeps selected and stored periods on the same axis", () => {
    expect(periodTrack(stored, {from: 0, to: 150 * DAY})).toMatchObject({
      from: 0, to: 200 * DAY, stored: {left: 50, width: 50}, selected: {left: 0, width: 75}, archive: true,
    });
  });
  it("handles missing history and zero-duration ranges", () => {
    expect(periodTrack(null, {from: null, to: null})).toBeNull();
    const track = periodTrack(null, {from: DAY, to: DAY})!;
    expect(Number.isFinite(track.selected.width)).toBe(true);
    expect(track.stored).toBeNull();
  });
});

describe("compact form labels", () => {
  it("keeps a long signal summary within the text budget", () => {
    const summary = "Return from 12 months ago to 1 month ago, skipping the last month (higher values rank first).";
    expect(firstClause(summary).split(/\s+/).length).toBeLessThanOrEqual(10);
    expect(firstClause(summary)).not.toContain("higher");
  });
  it("preserves horizon ordering after selection changes", () => {
    const horizons = [1, 10, 21];
    expect(toggleSorted(horizons, 5)).toEqual([1, 5, 10, 21]);
    expect(toggleSorted(horizons, 10)).toEqual([1, 21]);
    expect(horizons).toEqual([1, 10, 21]);
  });
});
