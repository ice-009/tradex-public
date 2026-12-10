import { useSyncExternalStore } from "react";
import type { Tool } from "@/chart/types";
import { DEFAULT_CORRELATION_SETTINGS } from "@/core/risk/sizing";
import type { ValueProfileId } from "@/core/value/types";
import { DEFAULT_THEME_CHOICE, isThemeChoice, UI_PREFS_KEY, type ThemeChoice } from "./themeBoot";

// Small UI-preference store for the drawing/chart chrome (kept apart from the
// terminal store): hide-all-drawings, crosshair sync, and the tool last used in
// each left-toolbar flyout group, the colour theme. Persisted to localStorage
// (the theme is also read from there by the boot script in themeBoot.ts).

export interface UIPrefs {
  hideDrawings: boolean;
  syncCrosshair: boolean;
  groupTools: Record<string, Tool>;
  /** Indicator types starred in the Indicators dialog (#164): listed first. */
  favoriteIndicators: string[];
  /** Draw the screener's entry/stop/target zones on charts of stocks with a setup. */
  showPlans: boolean;
  /** Draw a stock's support levels when it was opened from the Value panel's Dip finder (issue #113). */
  showSupports: boolean;
  /**
   * The chart's Overlays menu (#160), remembered here: the two nearest support /
   * resistance zones (on by default), automatic chart patterns (off by default: less
   * clutter) and the moving-average indicators (on; off hides them without removing them).
   * Volume is a per-chart setting in the layout (CellState.showVolume).
   */
  chartLevels: boolean;
  chartPatterns: boolean;
  showMAs: boolean;
  /** Draw options-implied expected-move cones (and the results move) on charts of underlyings with options (issue #37). */
  showCones: boolean;
  /** Position sizing (setup card): trading capital in ₹ and the most one trade may lose, % of capital. */
  capital: number;
  riskPct: number;
  /** Daily plan: most trades open at once, and the cap on total open notional as a multiple of capital. */
  maxOpen: number;
  maxLeverage: number;
  /** Correlation-aware sizing (issue #40, off by default): cut ideas whose cluster's correlated risk would pass maxCorrRisk × the risk per trade; ρ ≥ corrThreshold links two positions. */
  corrSizing: boolean;
  maxCorrRisk: number;
  corrThreshold: number;
  /** Value panel (issue #105): the long-term capital its model portfolio is sized for (₹, apart from the trading capital above), and the risk profile. */
  valueCapital: number;
  valueProfile: ValueProfileId;
  /** Colour theme: "system" follows the OS (prefers-color-scheme). See themeBoot.ts. */
  theme: ThemeChoice;
}

const STORAGE_KEY = UI_PREFS_KEY;
const DEFAULTS: UIPrefs = { hideDrawings: false, syncCrosshair: true, groupTools: {}, favoriteIndicators: [], showPlans: true, showSupports: true, showCones: false, chartLevels: true, chartPatterns: false, showMAs: true, capital: 500_000, riskPct: 1, maxOpen: 5, maxLeverage: 4, corrSizing: false, maxCorrRisk: DEFAULT_CORRELATION_SETTINGS.maxCorrelatedRisk, corrThreshold: DEFAULT_CORRELATION_SETTINGS.threshold, valueCapital: 500_000, valueProfile: "balanced", theme: DEFAULT_THEME_CHOICE };

let prefs: UIPrefs | null = null;
const listeners = new Set<() => void>();

function load(): UIPrefs {
  if (typeof window === "undefined") return DEFAULTS;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULTS;
    const saved = JSON.parse(raw) as Partial<UIPrefs> & { autoPatterns?: boolean };
    // Before #160 one switch ("autoPatterns") drew patterns and S/R zones together: someone
    // who had turned it off keeps the zones off. Patterns start off for everyone.
    const { autoPatterns, ...rest } = saved;
    if (autoPatterns === false && rest.chartLevels === undefined) rest.chartLevels = false;
    return { ...DEFAULTS, ...rest, groupTools: { ...(rest.groupTools ?? {}) }, favoriteIndicators: Array.isArray(rest.favoriteIndicators) ? rest.favoriteIndicators.filter((type) => typeof type === "string") : [], theme: isThemeChoice(saved.theme) ? saved.theme : DEFAULT_THEME_CHOICE };
  } catch {
    return DEFAULTS;
  }
}

export function getPrefs(): UIPrefs {
  if (!prefs) prefs = load();
  return prefs;
}

function setPrefs(updater: (current: UIPrefs) => UIPrefs) {
  const next = updater(getPrefs());
  if (next === prefs) return;
  prefs = next;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // storage blocked: prefs still apply for this session
  }
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function usePrefs<T>(selector: (current: UIPrefs) => T): T {
  return useSyncExternalStore(
    subscribe,
    () => selector(getPrefs()),
    () => selector(DEFAULTS),
  );
}

export function setHideDrawings(hide: boolean) {
  setPrefs((current) => (current.hideDrawings === hide ? current : { ...current, hideDrawings: hide }));
}

export function toggleSyncCrosshair() {
  setPrefs((current) => ({ ...current, syncCrosshair: !current.syncCrosshair }));
}

export function toggleFavoriteIndicator(type: string) {
  setPrefs((current) => ({
    ...current,
    favoriteIndicators: current.favoriteIndicators.includes(type) ? current.favoriteIndicators.filter((entry) => entry !== type) : [...current.favoriteIndicators, type],
  }));
}

export function setGroupTool(group: string, tool: Tool) {
  setPrefs((current) =>
    current.groupTools[group] === tool ? current : { ...current, groupTools: { ...current.groupTools, [group]: tool } },
  );
}

export function toggleShowPlans() {
  setPrefs((current) => ({ ...current, showPlans: !current.showPlans }));
}

export function toggleShowSupports() {
  setPrefs((current) => ({ ...current, showSupports: !current.showSupports }));
}

export function setSizing(patch: Partial<Pick<UIPrefs, "capital" | "riskPct" | "maxOpen" | "maxLeverage">>) {
  setPrefs((current) => ({ ...current, ...patch }));
}

/** Flip one of the chart's overlay switches (the Overlays menu, #160). */
export function toggleChartOverlay(key: "chartLevels" | "chartPatterns" | "showMAs" | "showPlans" | "showSupports" | "showCones") {
  setPrefs((current) => ({ ...current, [key]: !current[key] }));
}

export function toggleShowCones() {
  setPrefs((current) => ({ ...current, showCones: !current.showCones }));
}

export function setCorrelationSizing(patch: Partial<Pick<UIPrefs, "corrSizing" | "maxCorrRisk" | "corrThreshold">>) {
  setPrefs((current) => ({ ...current, ...patch }));
}

export function setTheme(theme: ThemeChoice) {
  setPrefs((current) => (current.theme === theme ? current : { ...current, theme }));
}

export function setValuePlan(patch: Partial<Pick<UIPrefs, "valueCapital" | "valueProfile">>) {
  setPrefs((current) => ({ ...current, ...patch }));
}
