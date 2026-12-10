import { describe, expect, it } from "vitest";
import { createIndicatorConfig } from "@/core/indicators/indicators";
import { AUTO_PATTERNS_ID, autoPatternsLayer, chartIndicators, isMovingAverage, overlaysOn } from "./overlayModel";

const ema = { ...createIndicatorConfig("ema"), id: "ema-1" };
const rsi = { ...createIndicatorConfig("rsi"), id: "rsi-1" };
const all = { showMAs: true, chartLevels: true, chartPatterns: false };

describe("chartIndicators", () => {
  it("adds the S/R layer by default (zones on, patterns off) and keeps the layout's indicators", () => {
    const shown = chartIndicators([ema, rsi], all);
    expect(shown.map((config) => config.id)).toEqual(["ema-1", "rsi-1", AUTO_PATTERNS_ID]);
    expect(shown[2].params).toMatchObject({ showLevels: 1, showPatterns: 0 });
  });

  it("hides the moving averages, without removing them or touching other indicators", () => {
    const shown = chartIndicators([ema, rsi], { ...all, showMAs: false });
    expect(shown.find((config) => config.id === "ema-1")?.hidden).toBe(true);
    expect(shown.find((config) => config.id === "rsi-1")?.hidden).toBeUndefined();
    expect(ema.hidden).toBeUndefined();
  });

  it("drops the automatic layer when both halves are off, or the user added the indicator", () => {
    expect(chartIndicators([ema], { ...all, chartLevels: false }).map((config) => config.id)).toEqual(["ema-1"]);
    const own = createIndicatorConfig("patterns");
    expect(chartIndicators([own], { ...all, chartPatterns: true }).map((config) => config.id)).toEqual([own.id]);
  });
});

describe("autoPatternsLayer", () => {
  it("returns the same object for the same switches (the engine keeps its cache)", () => {
    expect(autoPatternsLayer([], true, true)).toBe(autoPatternsLayer([], true, true));
    expect(autoPatternsLayer([], false, true)?.params).toMatchObject({ showLevels: 0, showPatterns: 1 });
  });
});

describe("helpers", () => {
  it("knows the moving averages", () => {
    expect(isMovingAverage(ema)).toBe(true);
    expect(isMovingAverage(rsi)).toBe(false);
  });
  it("counts the switches that are on and usable", () => {
    const toggle = () => {};
    expect(overlaysOn([
      { key: "a", label: "A", checked: true, onToggle: toggle },
      { key: "b", label: "B", checked: false, onToggle: toggle },
      { key: "c", label: "C", checked: true, disabled: true, onToggle: toggle },
    ])).toBe(1);
  });
});
