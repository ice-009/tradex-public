import { describe, expect, it } from "vitest";
import { INDICATOR_LIST } from "@/core/indicators/indicators";
import { DIALOG_TOOLS, indicatorGroups, indicatorMatches, toolMatches } from "./indicatorSearch";

const byType = (type: string) => INDICATOR_LIST.find((def) => def.type === type)!;

describe("indicator search", () => {
  it("matches every word against the name, type, description and category", () => {
    expect(indicatorMatches(byType("rsi"), "rsi")).toBe(true);
    expect(indicatorMatches(byType("rsi"), "relative strength")).toBe(true);
    expect(indicatorMatches(byType("bb"), "volatility bollinger")).toBe(true);
    expect(indicatorMatches(byType("bb"), "bollinger momentum")).toBe(false);
    expect(indicatorMatches(byType("vprofile"), "volume profile")).toBe(true);
    expect(indicatorMatches(byType("supertrend"), "india")).toBe(true);
  });

  it("finds a short name passed in", () => {
    expect(indicatorMatches(byType("donchian"), "dc", "DC 20")).toBe(true);
  });

  it("finds the compare and anchored-VWAP tools", () => {
    expect(DIALOG_TOOLS.filter((tool) => toolMatches(tool, "vwap")).map((tool) => tool.id)).toEqual(["avwap"]);
    expect(DIALOG_TOOLS.filter((tool) => toolMatches(tool, "compare")).map((tool) => tool.id)).toEqual(["compare"]);
  });
});

describe("indicator groups", () => {
  it("lists favourites first, in the order starred, and only once", () => {
    const groups = indicatorGroups(INDICATOR_LIST, "", ["macd", "rsi"]);
    expect(groups[0].title).toBe("Favourites");
    expect(groups[0].items.map((def) => def.type)).toEqual(["macd", "rsi"]);
    const momentum = groups.find((group) => group.title === "Momentum")!;
    expect(momentum.items.some((def) => def.type === "rsi")).toBe(false);
  });

  it("drops empty groups and unknown favourites", () => {
    const groups = indicatorGroups(INDICATOR_LIST, "ichimoku", ["gone", "rsi"]);
    expect(groups.map((group) => group.title)).toEqual(["Trend"]);
  });
});
