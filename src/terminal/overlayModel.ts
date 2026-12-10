import { createIndicatorConfig } from "@/core/indicators/indicators";
import type { IndicatorConfig } from "@/core/types";

// The chart's Overlays menu (#160): one place in the legend that turns what is drawn
// over the candles on and off, so the default chart stays clean. Pure helpers here
// (tested in overlayModel.test.ts); the menu itself is ChartOverlays.tsx and the
// switches are kept in uiPrefs (volume in the chart's layout cell).

/** Indicator types the "Moving averages" switch hides (they stay in the layout). */
export const MOVING_AVERAGE_TYPES: ReadonlySet<string> = new Set(["sma", "ema", "wma", "hma", "vwma"]);

export const isMovingAverage = (config: IndicatorConfig) => MOVING_AVERAGE_TYPES.has(config.type);

/** Fixed id of the automatic patterns / S/R layer, so the engine keeps it across renders. */
export const AUTO_PATTERNS_ID = "auto-patterns";

const AUTO_BASE = createIndicatorConfig("patterns");
const AUTO_LAYERS = new Map<string, IndicatorConfig>();

/**
 * The automatic "patterns" layer for the switches: S/R zones and chart patterns are its
 * two halves. Null when both are off, or when the user added the indicator themselves
 * (then their own settings rule). The same object comes back for the same switches.
 */
export function autoPatternsLayer(indicators: readonly IndicatorConfig[], levels: boolean, patterns: boolean): IndicatorConfig | null {
  if ((!levels && !patterns) || indicators.some((indicator) => indicator.type === "patterns")) return null;
  const key = `${levels ? 1 : 0}${patterns ? 1 : 0}`;
  let layer = AUTO_LAYERS.get(key);
  if (!layer) {
    layer = { ...AUTO_BASE, id: AUTO_PATTERNS_ID, params: { ...AUTO_BASE.params, showLevels: levels ? 1 : 0, showPatterns: patterns ? 1 : 0 } };
    AUTO_LAYERS.set(key, layer);
  }
  return layer;
}

/**
 * What the engine draws and the legend lists: the layout's indicators with the moving
 * averages hidden while their switch is off, plus the automatic layer. Unchanged input
 * gives back the same array identity only through the caller's memo; this stays pure.
 */
export function chartIndicators(
  indicators: readonly IndicatorConfig[],
  switches: { showMAs: boolean; chartLevels: boolean; chartPatterns: boolean },
): IndicatorConfig[] {
  const shown = switches.showMAs ? [...indicators] : indicators.map((indicator) => (isMovingAverage(indicator) && !indicator.hidden ? { ...indicator, hidden: true } : indicator));
  const auto = autoPatternsLayer(indicators, switches.chartLevels, switches.chartPatterns);
  return auto ? [...shown, auto] : shown;
}

/** One row of the Overlays menu. */
export interface OverlayItem {
  key: string;
  label: string;
  checked: boolean;
  onToggle: () => void;
  /** Greyed out with the reason as its tooltip (no cones for this symbol…). */
  disabled?: boolean;
  title?: string;
  /** A quiet number after the label (setups on this stock, support levels, moving averages). */
  count?: number;
  testId?: string;
  data?: Record<string, string | number>;
}

/** How many overlays are on, for the trigger's accessible description. */
export const overlaysOn = (items: readonly OverlayItem[]) => items.filter((item) => item.checked && !item.disabled).length;
