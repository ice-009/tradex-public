export type ThemeScheme = "dark" | "light";

export interface ChartTheme {
  scheme: ThemeScheme;
  background: string;
  /** Horizontal grid lines (at the price ticks). */
  grid: string;
  /** Vertical grid lines (at the time ticks): fainter than the horizontal ones. */
  gridVertical: string;
  text: string;
  textStrong: string;
  axisBorder: string;
  crosshair: string;
  crosshairLabel: string;
  up: string;
  down: string;
  upVolume: string;
  downVolume: string;
  line: string;
  areaTop: string;
  areaBottom: string;
  selection: string;
  /** The last-price line and its axis tag (the theme accent, --accent), with the tag's text colour. */
  lastPrice: string;
  lastPriceText: string;
  /** Text on a solid up / down / series-coloured tag (price tags, position and range labels). */
  tagText: string;
  /** Tag behind the entry of a position tool. */
  neutralTag: string;
  /** Price alert lines and their axis tag (with its text colour). */
  alert: string;
  alertText: string;
  /** Support levels from the Dip finder (issue #113) and their axis tag (with its text colour). */
  support: string;
  supportText: string;
  /** Faint vertical line at each intraday session start. */
  sessionBreak: string;
  /** Split / bonus / dividend markers. */
  corporateAction: string;
  /** Dashed reference levels in oscillator panes (RSI 30 / 70 …). */
  paneLevel: string;
  /** The measuring tools (date range, date & price range) and their handles. */
  measure: string;
  /** Expected-move cones (edges, labels; fills are this at low alpha). */
  cone: string;
  font: string;
}

// Mirrors the design tokens in src/app/globals.css: the canvas is --bg, axis text is
// --text-muted / --text, hairlines are --border, candles use --pos / --neg, the
// last price is --accent. The grid is barely there (vertical lines fainter still)
// and volume and session breaks are quiet, so price action and levels carry the
// contrast (#160). theme.test.ts checks the shared values against globals.css for
// both themes.
export const DARK_THEME: ChartTheme = {
  scheme: "dark",
  background: "#0f1216",
  grid: "rgba(255, 255, 255, 0.03)",
  gridVertical: "rgba(255, 255, 255, 0.018)",
  text: "#8b929d",
  textStrong: "#e2e5ea",
  axisBorder: "#22262d",
  crosshair: "rgba(160, 166, 176, 0.45)",
  crosshairLabel: "#2c323c",
  up: "#26a69a",
  down: "#ef5350",
  upVolume: "rgba(38, 166, 154, 0.22)",
  downVolume: "rgba(239, 83, 80, 0.22)",
  line: "#4c8dff",
  areaTop: "rgba(76, 141, 255, 0.22)",
  areaBottom: "rgba(76, 141, 255, 0.01)",
  selection: "#4c8dff",
  lastPrice: "#2563eb",
  lastPriceText: "#ffffff",
  tagText: "#ffffff",
  neutralTag: "#3a4256",
  alert: "#f7a600",
  alertText: "#1b1300",
  support: "#4fc3f7",
  supportText: "#04202e",
  sessionBreak: "rgba(160, 166, 176, 0.16)",
  corporateAction: "#b39ddb",
  paneLevel: "rgba(138, 147, 166, 0.35)",
  measure: "#2962ff",
  cone: "#8c9eff",
  font: '11px Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
};

// The light chart is paper (--bg) with a recessive grid and crosshair. Candles use the
// light --pos / --neg (≥ 4.5:1 on the canvas); everything that identifies a series goes
// through seriesColor() below so it keeps ≥ 3:1 on white.
export const LIGHT_THEME: ChartTheme = {
  scheme: "light",
  background: "#fdfcfa",
  grid: "rgba(28, 31, 36, 0.05)",
  gridVertical: "rgba(28, 31, 36, 0.03)",
  text: "#5b616a",
  textStrong: "#1c1f24",
  axisBorder: "#dedbd3",
  crosshair: "rgba(71, 77, 86, 0.45)",
  crosshairLabel: "#e5e3dd",
  up: "#007a68",
  down: "#c62f37",
  upVolume: "rgba(0, 122, 104, 0.16)",
  downVolume: "rgba(198, 47, 55, 0.15)",
  line: "#2962ff",
  areaTop: "rgba(41, 98, 255, 0.16)",
  areaBottom: "rgba(41, 98, 255, 0.01)",
  selection: "#2962ff",
  lastPrice: "#2563eb",
  lastPriceText: "#ffffff",
  tagText: "#ffffff",
  neutralTag: "#5a6270",
  alert: "#b06d00",
  alertText: "#ffffff",
  support: "#0277bd",
  supportText: "#ffffff",
  sessionBreak: "rgba(71, 77, 86, 0.16)",
  corporateAction: "#7a5cc0",
  paneLevel: "rgba(71, 77, 86, 0.4)",
  measure: "#2962ff",
  cone: "#4a55c8",
  font: DARK_THEME.font,
};

export const CHART_THEMES: Record<ThemeScheme, ChartTheme> = { dark: DARK_THEME, light: LIGHT_THEME };

const fontCache = new Map<string, ChartTheme>();

/**
 * The theme with its text in `family` (the kit's UI font, read from --font-ui by
 * the page: next/font gives Inter a generated family name the canvas can't guess).
 * The same object is returned for the same inputs, so `setTheme` doesn't repaint
 * for nothing. An empty family keeps the theme's own stack.
 */
export function withFontFamily(theme: ChartTheme, family: string): ChartTheme {
  const clean = family.trim();
  if (!clean) return theme;
  const key = `${theme.scheme}|${clean}`;
  let themed = fontCache.get(key);
  if (!themed || themed.background !== theme.background) {
    themed = { ...theme, font: `${theme.font.match(/^[\d.]+px/)?.[0] ?? "11px"} ${clean}` };
    fontCache.set(key, themed);
  }
  return themed;
}

// ---------------------------------------------------------------- series colours

/** Contrast a series colour must keep against the light canvas (WCAG non-text contrast). */
export const SERIES_MIN_CONTRAST = 3;

type RGBA = [number, number, number, number];

/** #rgb, #rrggbb, #rrggbbaa, rgb() and rgba(); null for anything else (named colours, gradients). */
export function parseColor(color: string): RGBA | null {
  const value = color.trim();
  if (value.startsWith("#")) {
    let hex = value.slice(1);
    if (hex.length === 3) hex = [...hex].map((c) => c + c).join("");
    if (!/^[0-9a-f]{6}([0-9a-f]{2})?$/i.test(hex)) return null;
    const n = (i: number) => parseInt(hex.slice(i, i + 2), 16);
    return [n(0), n(2), n(4), hex.length === 8 ? n(6) / 255 : 1];
  }
  const match = /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)\s*(?:,\s*([\d.]+)\s*)?\)$/i.exec(value);
  if (!match) return null;
  return [Number(match[1]), Number(match[2]), Number(match[3]), match[4] === undefined ? 1 : Number(match[4])];
}

/** WCAG relative luminance of an sRGB colour (alpha ignored). */
export function luminance([r, g, b]: RGBA | [number, number, number]): number {
  const channel = (v: number) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

/** WCAG contrast ratio between two opaque colours (1 … 21); NaN when either can't be parsed. */
export function contrastRatio(a: string, b: string): number {
  const ca = parseColor(a);
  const cb = parseColor(b);
  if (!ca || !cb) return Number.NaN;
  const [hi, lo] = [luminance(ca), luminance(cb)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

function toHsl([r, g, b]: RGBA): [number, number, number] {
  const [rn, gn, bn] = [r / 255, g / 255, b / 255];
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  const h = max === rn ? (gn - bn) / d + (gn < bn ? 6 : 0) : max === gn ? (bn - rn) / d + 2 : (rn - gn) / d + 4;
  return [h / 6, s, l];
}

function fromHsl(h: number, s: number, l: number): [number, number, number] {
  if (s === 0) return [l * 255, l * 255, l * 255].map(Math.round) as [number, number, number];
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const hue = (t: number) => {
    const u = t < 0 ? t + 1 : t > 1 ? t - 1 : t;
    if (u < 1 / 6) return p + (q - p) * 6 * u;
    if (u < 1 / 2) return q;
    if (u < 2 / 3) return p + (q - p) * (2 / 3 - u) * 6;
    return p;
  };
  return [hue(h + 1 / 3), hue(h), hue(h - 1 / 3)].map((v) => Math.round(v * 255)) as [number, number, number];
}

const hex2 = (v: number) => v.toString(16).padStart(2, "0");

const seriesCache = new Map<string, string>();

/**
 * The colour a series, drawing or annotation is painted with in this theme.
 *
 * Colours that identify things (indicator lines, drawing colours, SMC boxes) are
 * picked for the dark canvas. On the light canvas a pale one (amber, cyan, the
 * near-white text colour) would vanish, so this is the "light-mode step": a colour
 * under SERIES_MIN_CONTRAST against the background is darkened in HSL, keeping its
 * hue and saturation, until it clears it. Near-white neutrals (the default text
 * colour, white) become the theme's strong text colour instead of a muddy grey.
 * Alpha is kept. The dark theme returns every colour unchanged, so saved drawings
 * and indicator settings keep their stored colour; only what is painted changes.
 */
export function seriesColor(theme: ChartTheme, color: string): string {
  if (theme.scheme === "dark") return color;
  const key = `${theme.background}|${color}`;
  const cached = seriesCache.get(key);
  if (cached !== undefined) return cached;
  const result = adaptToBackground(color, theme);
  seriesCache.set(key, result);
  return result;
}

function adaptToBackground(color: string, theme: ChartTheme): string {
  const rgba = parseColor(color);
  const background = parseColor(theme.background);
  if (!rgba || !background) return color;
  const alpha = rgba[3];
  const format = (rgb: [number, number, number]) =>
    alpha < 1 ? `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${alpha})` : `#${rgb.map(hex2).join("")}`;
  const ratio = (rgb: [number, number, number]) => contrastRatio(`#${rgb.map(hex2).join("")}`, theme.background);
  const rgb: [number, number, number] = [rgba[0], rgba[1], rgba[2]];
  if (ratio(rgb) >= SERIES_MIN_CONTRAST) return color;
  const [h, s, l] = toHsl(rgba);
  if (s < 0.25 && l > 0.7) {
    const strong = parseColor(theme.textStrong);
    if (strong) return format([strong[0], strong[1], strong[2]]);
  }
  for (let next = l - 0.01; next > 0; next -= 0.01) {
    const candidate = fromHsl(h, s, next);
    if (ratio(candidate) >= SERIES_MIN_CONTRAST) return format(candidate);
  }
  return format([0, 0, 0]);
}
