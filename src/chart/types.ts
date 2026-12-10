// Chart-renderer types: chart styles, drawings, tools, legend state. Market data
// types (Bar, IndicatorConfig) live in src/core/types.ts.

import type { Bar } from "@/core/types";

export type ChartType = "candles" | "hollow" | "bars" | "line" | "area" | "heikin";

export const CHART_TYPES: Array<{ value: ChartType; label: string }> = [
  { value: "candles", label: "Candles" },
  { value: "hollow", label: "Hollow candles" },
  { value: "heikin", label: "Heikin Ashi" },
  { value: "bars", label: "Bars (OHLC)" },
  { value: "line", label: "Line" },
  { value: "area", label: "Area" },
];

export type ScaleMode = "linear" | "log";

/** A drawing anchor lives in (time, price) space so it survives timeframe switches. */
export interface Anchor {
  t: number;
  p: number;
}

export type DrawingType =
  | "trendline"
  | "ray"
  | "extended"
  | "arrow"
  | "hline"
  | "hray"
  | "vline"
  | "channel"
  | "rect"
  | "brush"
  | "text"
  | "callout"
  | "avwap"
  | "fib"
  | "long"
  | "short"
  | "pricerange"
  | "daterange"
  | "measure";

export type LineStyle = "solid" | "dashed" | "dotted";
export type LineExtend = "none" | "left" | "right" | "both";

export interface Drawing {
  id: string;
  type: DrawingType;
  points: Anchor[];
  color: string;
  lineWidth?: number; // px, default 2
  lineStyle?: LineStyle; // default solid
  extend?: LineExtend; // trend lines / arrows / channels
  locked?: boolean; // selectable but not movable
  hidden?: boolean;
  text?: string; // text and callout drawings
  fontSize?: number; // text and callout drawings, px
}

export type Tool = "cursor" | DrawingType;

export interface PaneLayout {
  id: string; // "main" or an indicator id
  top: number;
  height: number;
}

/** What the engine reports to the UI for the legend after every crosshair move / data change. */
export interface LegendState {
  bar: Bar | null;
  prevClose: number | null;
  panes: PaneLayout[];
  plotWidth: number;
  values: Record<string, Array<{ label: string; color: string; value: number | null }>>;
  scrolledAway: boolean;
  /** Compare overlay (#164): both symbols' % change from the first bar in view to the legend's bar. */
  compare?: { symbol: string; color: string; pct: number | null; mainPct: number | null } | null;
}

/** Another symbol drawn over the price pane as a % line (issue #164): not a drawing, never saved with drawings. */
export interface CompareOverlay {
  symbol: string;
  /** Picked for the dark canvas; the light theme paints a darker step (seriesColor). */
  color: string;
  bars: Bar[];
}

/** A screener setup drawn over the price pane: not a drawing, can't be edited, never saved. */
export interface TradePlanOverlay {
  entry: number;
  stop: number;
  target: number | null;
  /** Signal bar time; the zone starts here and runs to the right edge. */
  time: number;
  label: string;
  /** Entry waits for a break above this price (buy-stop) rather than filling at the close. */
  buyStop?: boolean;
}

/**
 * Expected-move cones (issue #37): from the anchor bar to each listed expiry,
 * in bars after the anchor and σ√(T/365) as a fraction of the anchor bar's
 * close (1σ; 2σ is twice it). Not a drawing: can't be edited, never saved.
 * Built by src/core/options/expectedMove.ts (coneGeometry).
 */
export interface ExpectedMoveOverlay {
  /** The anchor bar's time (the chart's last bar when the cones were built). */
  anchorTime: number;
  cones: Array<{
    /** The expiry as shown ("26 Nov"). */
    label: string;
    /** Bars from the anchor to the expiry's last bar. */
    offset: number;
    /** This cone's own fill starts here (the previous expiry), so fills don't stack. */
    fillFrom: number;
    /** σ√(T/365) at expiry. */
    k: number;
    points: Array<{ offset: number; k: number }>;
  }>;
}

/** A support level drawn over the price pane (the Value panel's Dip finder, issue #113): not a drawing, can't be edited, never saved. */
export interface SupportLineOverlay {
  price: number;
  /** "200-day", "Swing low ×3"…; the engine adds the price. */
  label: string;
  /** The nearest support: drawn solid and bolder. */
  nearest: boolean;
}
