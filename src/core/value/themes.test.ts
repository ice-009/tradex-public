import { describe, expect, it } from "vitest";
import { row } from "@/test/valueRows";
import { buildThemes, inTheme, THEME_INDICES, THEMES, type ThemeRule } from "./themes";

const DAY = 86_400_000;
const ASOF = Date.UTC(2026, 11, 2);

describe("value themes", () => {
  it("joins by industry, sector or a kept symbol", () => {
    const defence = THEMES.find((theme) => theme.id === "defence")!;
    expect(inTheme(defence, { symbol: "XYZ", industry: "Aerospace & Defense", sector: "Industrials" })).toBe(true);
    expect(inTheme(defence, { symbol: "MAZDOCK", industry: "Marine Shipping", sector: "Industrials" })).toBe(true);
    expect(inTheme(defence, { symbol: "XYZ", industry: "Marine Shipping", sector: "Industrials" })).toBe(false);
    const health = THEMES.find((theme) => theme.id === "healthcare")!;
    expect(inTheme(health, { symbol: "XYZ", industry: "Biotechnology", sector: "Healthcare" })).toBe(true);
    expect(THEMES.length).toBeGreaterThanOrEqual(10);
    expect(THEME_INDICES).toContain("Nifty India Defence");
  });

  it("lists members best first with their median score and P/E, priced by the index's 10-year percentile", () => {
    const rule: ThemeRule = { id: "t", label: "T", index: "Nifty Test", industries: ["Machinery"] };
    const rows = [row("A", { scores: { value: 0, quality: 0, trend: 0, growth: 0, total: 0.4 }, pe: 10 }), row("B", { scores: { value: 0, quality: 0, trend: 0, growth: 0, total: 0.8 }, pe: 30 }), row("C", { pe: -5 }), row("OTHER", { industry: "Banks" })];
    // 300 days of P/E 10…; today's 20 is dearer than all but itself.
    const days = Array.from({ length: 300 }, (_, i) => ASOF - (299 - i) * DAY);
    const series = { name: "Nifty Test", days, pe: days.map((_, i) => (i === 299 ? 20 : 10 + (i % 5))), pb: days.map(() => null), dy: days.map(() => null) };
    const [theme] = buildThemes(rows, [series], ASOF, [rule]);
    expect(theme.symbols).toEqual(["B", "C", "A"]);
    expect(theme.medianScore).toBeCloseTo(0.6, 12);
    expect(theme.medianPe).toBe(20);
    expect(theme.indexPercentile).toBe(100);
    expect(buildThemes(rows, [], ASOF, [rule])[0].indexPercentile).toBeNull();
  });
});
