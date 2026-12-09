import { useSyncExternalStore } from "react";
import type { ValueRow } from "@/core/value/types";
import { openIdea } from "./ideaActions";
import { isPhoneWidth } from "./breakpoints";
import { getState, updateScreener } from "./store";
import { chartSupportLines, type ChartSupportLine } from "./valueDipModel";

// The support levels the chart draws for a stock opened from the Value
// panel's Dip finder (issue #113): the Dips tab's cards and the stock drawer
// put the stock on the active chart with its supports; the chart cell showing
// that symbol draws them (ChartCell.tsx) until another symbol is opened there.
// Never saved: they are the screen's levels for its day, not drawings.

export interface ChartSupports {
  symbol: string;
  lines: ChartSupportLine[];
}

let current: ChartSupports | null = null;
const listeners = new Set<() => void>();

function set(next: ChartSupports | null) {
  if (next === current) return;
  current = next;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export const getChartSupports = () => current;

export function useChartSupports(): ChartSupports | null {
  return useSyncExternalStore(subscribe, getChartSupports, () => null);
}

/** Forget the supports (another symbol was opened on the chart that showed them). */
export function clearChartSupports() {
  set(null);
}

/**
 * Put a stock on the active chart (daily), with its support levels when it is
 * in a dip. The Value panel opens maximized over the charts: it steps back to
 * its docked height so the chart (and the levels) can be seen. On a phone an
 * open panel always covers the chart, so there it closes.
 */
export function openOnChart(row: Pick<ValueRow, "symbol" | "dip">) {
  openIdea(row.symbol);
  if (isPhoneWidth()) updateScreener({ open: false, maximized: false });
  else if (getState().screener.maximized) updateScreener({ maximized: false });
  const lines = chartSupportLines(row.dip?.supports ?? []);
  set(lines.length ? { symbol: row.symbol, lines } : null);
}
