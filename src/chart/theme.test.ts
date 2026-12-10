import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { CHART_THEMES, DARK_THEME, LIGHT_THEME, contrastRatio, parseColor, seriesColor, SERIES_MIN_CONTRAST, withFontFamily, type ChartTheme } from "./theme";
import { DRAWING_COLORS, PALETTE_COLORS } from "./drawings";
import { SMC_COLORS } from "@/core/indicators/smc";
import { themeTokens } from "@/test/themeTokens";

const tokens = themeTokens();

/** Every hex colour in the indicator sources: line colours, fills, SMC and pattern annotations. */
function indicatorColors(): string[] {
  const dir = path.resolve(__dirname, "../core/indicators");
  const found = new Set<string>();
  for (const file of ["indicators.ts", "patterns.ts", "smc.ts"]) {
    for (const match of readFileSync(path.join(dir, file), "utf8").matchAll(/#[0-9a-fA-F]{6}\b/g)) found.add(match[0].toLowerCase());
  }
  return [...found];
}

describe("chart themes mirror the CSS tokens", () => {
  const cases: Array<[string, ChartTheme, Record<string, string>]> = [
    ["dark", DARK_THEME, tokens.dark],
    ["light", LIGHT_THEME, { ...tokens.dark, ...tokens.light }],
  ];
  it.each(cases)("%s: canvas, text, hairlines and candles use the theme's tokens", (_name, theme, css) => {
    expect(theme.background).toBe(css["--bg"]);
    expect(theme.textStrong).toBe(css["--text"]);
    expect(theme.axisBorder).toBe(css["--border"]);
    expect(theme.up).toBe(css["--pos"]);
    expect(theme.down).toBe(css["--neg"]);
    expect(theme.lastPrice).toBe(css["--accent"]);
  });

  it.each(cases)("%s: the last-price tag reads, and vertical grid lines are fainter than horizontal ones", (_name, theme) => {
    expect(contrastRatio(theme.lastPriceText, theme.lastPrice)).toBeGreaterThanOrEqual(4.5);
    expect(parseColor(theme.gridVertical)![3]).toBeLessThan(parseColor(theme.grid)![3]);
  });

  it("has the same fields in both themes", () => {
    expect(Object.keys(LIGHT_THEME).sort()).toEqual(Object.keys(DARK_THEME).sort());
    expect(CHART_THEMES.dark).toBe(DARK_THEME);
    expect(CHART_THEMES.light).toBe(LIGHT_THEME);
  });
});

describe("withFontFamily", () => {
  it("swaps the family, keeps the size, and returns the same object for the same inputs", () => {
    const themed = withFontFamily(DARK_THEME, '__Inter_abc, "__Inter_Fallback_abc", sans-serif');
    expect(themed.font).toBe('11px __Inter_abc, "__Inter_Fallback_abc", sans-serif');
    expect(themed.up).toBe(DARK_THEME.up);
    expect(withFontFamily(DARK_THEME, '__Inter_abc, "__Inter_Fallback_abc", sans-serif')).toBe(themed);
    expect(withFontFamily(LIGHT_THEME, "Inter").scheme).toBe("light");
    expect(withFontFamily(DARK_THEME, "  ")).toBe(DARK_THEME);
  });
});

describe("light chart contrast", () => {
  const bg = LIGHT_THEME.background;
  it("candles and lines keep ≥ 3:1 on the canvas", () => {
    for (const key of ["up", "down", "line", "selection", "measure", "alert", "support", "cone", "corporateAction", "neutralTag"] as const) {
      expect(contrastRatio(LIGHT_THEME[key], bg), key).toBeGreaterThanOrEqual(3);
    }
  });
  it("axis text is ≥ 4.5:1 on the canvas and on the crosshair label", () => {
    expect(contrastRatio(LIGHT_THEME.text, bg)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(LIGHT_THEME.textStrong, bg)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(LIGHT_THEME.textStrong, LIGHT_THEME.crosshairLabel)).toBeGreaterThanOrEqual(4.5);
  });
  it("tag text reads on the up / down / neutral tags", () => {
    for (const key of ["up", "down", "neutralTag"] as const) {
      expect(contrastRatio(LIGHT_THEME.tagText, LIGHT_THEME[key]), key).toBeGreaterThanOrEqual(4.5);
    }
    expect(contrastRatio(LIGHT_THEME.alertText, LIGHT_THEME.alert)).toBeGreaterThanOrEqual(3);
    for (const theme of [LIGHT_THEME, DARK_THEME]) expect(contrastRatio(theme.supportText, theme.support), theme.scheme).toBeGreaterThanOrEqual(4.5);
  });
});

describe("seriesColor", () => {
  const identity = [...DRAWING_COLORS, ...PALETTE_COLORS, ...Object.values(SMC_COLORS), ...indicatorColors()];

  it("leaves every colour alone in the dark theme (saved drawings paint as before)", () => {
    for (const color of identity) expect(seriesColor(DARK_THEME, color)).toBe(color);
    expect(seriesColor(DARK_THEME, "rgba(1, 2, 3, 0.5)")).toBe("rgba(1, 2, 3, 0.5)");
  });

  it("gives every drawing, palette, SMC and indicator colour ≥ 3:1 on the light canvas", () => {
    expect(identity.length).toBeGreaterThan(20);
    for (const color of identity) {
      const painted = seriesColor(LIGHT_THEME, color);
      expect(contrastRatio(painted, LIGHT_THEME.background), `${color} → ${painted}`).toBeGreaterThanOrEqual(SERIES_MIN_CONTRAST);
    }
  });

  it("keeps colours that already contrast, and the hue of those it darkens", () => {
    expect(seriesColor(LIGHT_THEME, "#2962ff")).toBe("#2962ff");
    const amber = seriesColor(LIGHT_THEME, "#f5b544");
    expect(amber).not.toBe("#f5b544");
    const [r, g, b] = parseColor(amber)!;
    expect(r).toBeGreaterThan(g); // still orange-ish: red > green > blue
    expect(g).toBeGreaterThan(b);
  });

  it("turns near-white neutrals (default text colour, white) into the strong text colour", () => {
    expect(seriesColor(LIGHT_THEME, "#e6e9f0")).toBe(LIGHT_THEME.textStrong);
    expect(seriesColor(LIGHT_THEME, "#ffffff")).toBe(LIGHT_THEME.textStrong);
  });

  it("keeps alpha, and passes through what it can't parse", () => {
    const painted = seriesColor(LIGHT_THEME, "rgba(245, 181, 68, 0.4)");
    expect(painted).toMatch(/^rgba\(\d+, \d+, \d+, 0\.4\)$/);
    expect(seriesColor(LIGHT_THEME, "tomato")).toBe("tomato");
  });
});

describe("parseColor / contrastRatio", () => {
  it("parses hex and rgb forms", () => {
    expect(parseColor("#fff")).toEqual([255, 255, 255, 1]);
    expect(parseColor("#00000080")).toEqual([0, 0, 0, 128 / 255]);
    expect(parseColor("rgb(1, 2, 3)")).toEqual([1, 2, 3, 1]);
    expect(parseColor("var(--x)")).toBeNull();
  });
  it("matches WCAG's black-on-white 21:1", () => {
    expect(contrastRatio("#000000", "#ffffff")).toBeCloseTo(21, 5);
    expect(Number.isNaN(contrastRatio("nope", "#fff"))).toBe(true);
  });
});
