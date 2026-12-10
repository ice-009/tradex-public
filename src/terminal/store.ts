import { useSyncExternalStore } from "react";
import { INTERVAL_META, type ChartInterval } from "@/core/market/intervals";
import type { ChartType, Drawing, ScaleMode, Tool } from "@/chart/types";
import type { IndicatorConfig } from "@/core/types";
import type { ChartEngine } from "@/chart/engine";
import { INDICATORS, createIndicatorConfig } from "@/core/indicators/indicators";
import { PRESET_MAP, buildIndicators } from "./presets";
import { DEFAULT_VIEWS, migrateLastViews, migrateSidePanel, migrateView, tabOf, type DockTab, type DockView, type MarketTab, type SidePanel } from "./shellModel";

export type { MarketTab, SidePanel } from "./shellModel";

// Terminal UI state: a tiny external store (useSyncExternalStore) persisted to
// localStorage. Drawings are keyed by symbol so every chart of that symbol —
// in any layout cell, at any timeframe — shows the same lines.

export type LayoutId = "1" | "2v" | "2h" | "3" | "4";

export const LAYOUTS: Array<{ id: LayoutId; label: string; cells: number }> = [
  { id: "1", label: "Single chart", cells: 1 },
  { id: "2v", label: "2 charts side by side", cells: 2 },
  { id: "2h", label: "2 charts stacked", cells: 2 },
  { id: "3", label: "1 large + 2 small", cells: 3 },
  { id: "4", label: "2 × 2 grid", cells: 4 },
];

export interface CellState {
  symbol: string;
  interval: ChartInterval;
  chartType: ChartType;
  scaleMode: ScaleMode;
  showVolume: boolean;
  indicators: IndicatorConfig[];
  /** Compare overlay (#164): another symbol drawn as a % line on this chart; off (null) by default. */
  compare?: string | null;
}

/** A user-saved snapshot of the chart grid (layout + all 4 cells). Drawings are per symbol and not part of it. */
export interface SavedLayout {
  id: string;
  name: string;
  createdAt: number;
  layout: LayoutId;
  cells: CellState[];
}

export interface ScreenerPrefs {
  open: boolean;
  universe: string;
  /** "all" = every setup merged per stock, else a screen group (btst / swing / positional). */
  group: string;
  screenId: string;
  height: number;
  /** Panel fills the center column (charts hidden), like a maximized bottom panel. */
  maximized: boolean;
  /**
   * The open sub-view of the bottom dock (#159): Trade › Today (plan), Positions, Intraday (flow),
   * Journal; Scan › Setups (screener), Compare, Day high/low; Research › Value, Backtest, Lab.
   */
  view: DockView;
  /** The last sub-view opened in each dock tab: a tab reopens where you left it. */
  lastViews: Record<DockTab, DockView>;
  /** Day high/low feed filters. */
  hl: { kind: "all" | "high" | "low"; segment: "both" | "cash" | "fut"; listOnly: boolean; from930: boolean; latestOnly: boolean };
  showInfo: boolean;
  sector: string;
  minRR: number;
  watchlistOnly: boolean;
  /** Flash live BTST setups (toast, tone, notification) from 3:10 to 3:25 PM. */
  btstAlerts: boolean;
  /** Explore: also list screens with no edge in the 5-year evidence (hidden by default). */
  showAllScreens: boolean;
}

export interface WatchList {
  id: string;
  name: string;
  symbols: string[];
}

/** A price alert as the browser kept it before alerts moved to the server (issue #35); read once to move them. */
export interface PriceAlert {
  id: string;
  symbol: string;
  price: number;
  direction: "above" | "below";
  label: string;
  createdAt: number;
  triggeredAt: number | null;
  /** Price that triggered it. */
  triggeredPrice?: number;
}

export type WatchlistSortKey = "manual" | "symbol" | "ltp" | "ch" | "chp";

/** Panel sizes the user dragged (TradingView-style splitters). */
export interface PanelSizes {
  /** Watchlist sidebar width, px. */
  sidebarWidth: number;
  /** Share of the sidebar height given to the symbol list (rest: setup card + details). */
  sidebarSplit: number;
  /** Multi-chart layouts: share of width for the left column, of height for the top row. */
  gridCol: number;
  gridRow: number;
}

export const DEFAULT_SIZES: PanelSizes = { sidebarWidth: 330, sidebarSplit: 0.42, gridCol: 0.5, gridRow: 0.5 };

export interface TerminalState {
  layout: LayoutId;
  activeCell: number;
  cells: CellState[];
  /** Symbols of the open watchlist (kept in sync with `lists`). */
  watchlist: string[];
  lists: WatchList[];
  activeListId: string;
  watchlistSort: { key: WatchlistSortKey; dir: 1 | -1 };
  sizes: PanelSizes;
  tool: Tool;
  magnet: boolean;
  watchlistOpen: boolean;
  /** What the right sidebar shows: one of the rail's five panels. */
  sidePanel: SidePanel;
  /** The Market side panel's sub-tab: movers, sectors or the results calendar. */
  marketTab: MarketTab;
  /** Multi-chart layouts: changing the symbol in one chart changes it in all (each keeps its interval). */
  linkSymbols: boolean;
  /** Browser-only alerts from before issue #35, until they are moved to the server (then empty). */
  alerts: PriceAlert[];
  /** The full F&O list has been created and made the default once (never forced again). */
  fnoSeeded: boolean;
  /** Futures-only defaults applied once: screener on the F&O universe, high/low feed on futures. */
  futuresDefaults: boolean;
  /** The Plan tab was made the bottom panel's default once (later choices stick). */
  planIntroduced: boolean;
  drawings: Record<string, Drawing[]>;
  savedLayouts: SavedLayout[];
  screener: ScreenerPrefs;
  /** Preset whose "how to read this layout" card is showing (null = hidden). */
  layoutGuide: string | null;
}

const STORAGE_KEY = "tradex.terminal.v1";
const DEFAULT_SYMBOLS = ["NIFTY", "BANKNIFTY", "RELIANCE", "HDFCBANK"];

function defaultCell(symbol: string, interval: ChartInterval = "15m"): CellState {
  return {
    symbol,
    interval,
    chartType: "candles",
    scaleMode: "linear",
    showVolume: true,
    indicators: [],
  };
}

function defaultState(): TerminalState {
  const first = defaultCell("NIFTY");
  first.indicators = [createIndicatorConfig("ema")];
  const symbols = [...DEFAULT_SYMBOLS, "TCS", "INFY", "ICICIBANK", "SBIN", "BHARTIARTL", "ITC", "LT", "AXISBANK"];
  return {
    layout: "1",
    activeCell: 0,
    cells: [first, defaultCell("BANKNIFTY"), defaultCell("RELIANCE", "1d"), defaultCell("HDFCBANK", "1h")],
    watchlist: symbols,
    lists: [
      { id: "default", name: "Watchlist", symbols },
      { id: "shortlist", name: "Shortlist", symbols: [] },
    ],
    activeListId: "default",
    watchlistSort: { key: "manual", dir: 1 },
    sizes: { ...DEFAULT_SIZES },
    tool: "cursor",
    magnet: false,
    watchlistOpen: true,
    sidePanel: "watchlist",
    marketTab: "movers",
    linkSymbols: false,
    alerts: [],
    fnoSeeded: false,
    futuresDefaults: true,
    planIntroduced: true,
    drawings: {},
    savedLayouts: [],
    screener: {
      open: true,
      universe: "fno",
      group: "all",
      screenId: "btst-closing-strength",
      height: 340,
      maximized: false,
      view: "plan",
      lastViews: { ...DEFAULT_VIEWS },
      hl: { kind: "all", segment: "fut", listOnly: false, from930: true, latestOnly: false },
      showInfo: false,
      sector: "",
      minRR: 0,
      watchlistOnly: false,
      btstAlerts: false,
      showAllScreens: false,
    },
    layoutGuide: null,
  };
}

const LAYOUT_IDS = new Set<string>(LAYOUTS.map((entry) => entry.id));

function isSavedLayout(value: unknown): value is SavedLayout {
  const entry = value as SavedLayout | null;
  return Boolean(
    entry &&
      typeof entry.id === "string" &&
      typeof entry.name === "string" &&
      LAYOUT_IDS.has(entry.layout) &&
      Array.isArray(entry.cells) &&
      entry.cells.length === 4,
  );
}

/**
 * SMC indicators saved before the clean "present" view existed carry the old,
 * busier settings explicitly; reset those to the current defaults.
 */
function migrateCells(cells: CellState[]): CellState[] {
  return cells.map((cell) => ({
    ...cell,
    indicators: (cell.indicators ?? []).map((indicator) =>
      indicator.type === "smc" && indicator.params?.showHistory === undefined
        ? { ...indicator, params: createIndicatorConfig("smc").params }
        : indicator,
    ),
  }));
}

/** Lists arrived after the single watchlist: wrap an old saved watchlist into the first list. */
function migrateLists(saved: Partial<TerminalState>, fallback: TerminalState): Pick<TerminalState, "lists" | "activeListId" | "watchlist"> {
  const valid = Array.isArray(saved.lists)
    ? saved.lists.filter((list) => list && typeof list.id === "string" && typeof list.name === "string" && Array.isArray(list.symbols))
    : [];
  const lists = valid.length
    ? valid
    : [
        { id: "default", name: "Watchlist", symbols: Array.isArray(saved.watchlist) ? saved.watchlist : fallback.watchlist },
        { id: "shortlist", name: "Shortlist", symbols: [] },
      ];
  const active = lists.find((list) => list.id === saved.activeListId) ?? lists[0];
  return { lists, activeListId: active.id, watchlist: active.symbols };
}

function load(): TerminalState {
  const fallback = defaultState();
  if (typeof window === "undefined") return fallback;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return fallback;
    const saved = JSON.parse(raw) as Partial<TerminalState>;
    return migrateDock(loadSaved(saved, fallback), saved);
  } catch {
    return fallback;
  }
}

/**
 * The dock and the side rail as #159 has them: an old tab ("paper", eight tabs)
 * becomes its sub-view, and the movers / sectors / results panels become Market.
 */
function migrateDock(next: TerminalState, saved: Partial<TerminalState>): TerminalState {
  const view = migrateView(next.screener.view);
  return {
    ...next,
    ...migrateSidePanel(saved.sidePanel ?? next.sidePanel, saved.marketTab),
    screener: { ...next.screener, view, lastViews: migrateLastViews(saved.screener?.lastViews, view) },
  };
}

function loadSaved(saved: Partial<TerminalState>, fallback: TerminalState): TerminalState {
  const cells = migrateCells(
    Array.isArray(saved.cells) && saved.cells.length === 4 ? saved.cells.map((cell, i) => ({ ...fallback.cells[i], ...cell })) : fallback.cells,
  );
  return {
    ...fallback,
    ...saved,
    cells,
    tool: "cursor",
    activeCell: Math.min(Math.max(0, saved.activeCell ?? 0), 3),
    drawings: saved.drawings && typeof saved.drawings === "object" ? saved.drawings : {},
    savedLayouts: Array.isArray(saved.savedLayouts)
      ? saved.savedLayouts.filter(isSavedLayout).map((entry) => ({ ...entry, cells: migrateCells(entry.cells) }))
      : [],
    screener: { ...fallback.screener, ...(saved.screener ?? {}) },
    ...migrateLists(saved, fallback),
    sizes: { ...DEFAULT_SIZES, ...(saved.sizes ?? {}) },
    // Futures-only: move an existing setup to the F&O universe and the futures feed, once.
    ...(saved.futuresDefaults
      ? {}
      : {
          futuresDefaults: true,
          screener: { ...fallback.screener, ...(saved.screener ?? {}), universe: "fno", hl: fallback.screener.hl },
        }),
    // The daily plan arrived: open it as the bottom panel's tab once.
    ...(saved.planIntroduced
      ? {}
      : { planIntroduced: true, screener: { ...fallback.screener, ...(saved.screener ?? {}), ...(saved.futuresDefaults ? {} : { universe: "fno", hl: fallback.screener.hl }), view: "plan" as const } }),
    alerts: Array.isArray(saved.alerts) ? saved.alerts.filter((alert) => alert && typeof alert.symbol === "string" && alert.price > 0) : [],
  };
}

let state: TerminalState | null = null;
const listeners = new Set<() => void>();
let saveTimer: ReturnType<typeof setTimeout> | null = null;

export function getState(): TerminalState {
  if (!state) state = load();
  return state;
}

function persist() {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(getState()));
    } catch {
      // storage full or blocked: the session keeps working, it just won't persist
    }
  }, 300);
}

export function setState(updater: (current: TerminalState) => TerminalState) {
  const next = updater(getState());
  if (next === state) return;
  state = next;
  persist();
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Select a slice of terminal state. Selectors must return existing references (no new objects). */
export function useTerminal<T>(selector: (current: TerminalState) => T): T {
  return useSyncExternalStore(
    subscribe,
    () => selector(getState()),
    () => selector(getState()),
  );
}

// ------------------------------------------------------------------ actions

export function updateCell(index: number, patch: Partial<CellState>) {
  setState((current) => ({
    ...current,
    cells: current.cells.map((cell, i) => (i === index ? { ...cell, ...patch } : cell)),
  }));
}

export function updateActiveCell(patch: Partial<CellState>) {
  const state = getState();
  updateCell(state.activeCell, patch);
  if (patch.symbol && state.linkSymbols) {
    const symbol = patch.symbol;
    setState((current) => ({ ...current, cells: current.cells.map((cell) => (cell.symbol === symbol ? cell : { ...cell, symbol })) }));
  }
}

/**
 * The hub serves end-of-day data only (no broker): intraday charts can't be
 * drawn, so cells on an intraday interval switch to daily. Returns how many changed.
 */
export function adaptToEndOfDay(): number {
  const changed = getState().cells.filter((cell) => INTERVAL_META[cell.interval].intraday).length;
  if (changed) setState((current) => ({ ...current, cells: current.cells.map((cell) => (INTERVAL_META[cell.interval].intraday ? { ...cell, interval: "1d" } : cell)) }));
  return changed;
}

// ------------------------------------------------------------------ price alerts (moved to the server)

/**
 * Alerts made before they moved to the server (issue #35) were kept here. The
 * alert watcher sends the armed ones to the server once and then clears them.
 */
export function clearLegacyAlerts() {
  setState((current) => (current.alerts.length ? { ...current, alerts: [] } : current));
}

export function toggleLinkSymbols() {
  setState((current) => {
    const linkSymbols = !current.linkSymbols;
    // Linking adopts the active chart's symbol everywhere.
    const symbol = current.cells[current.activeCell].symbol;
    return { ...current, linkSymbols, cells: linkSymbols ? current.cells.map((cell) => ({ ...cell, symbol })) : current.cells };
  });
}

export function setActiveCell(index: number) {
  setState((current) => (current.activeCell === index ? current : { ...current, activeCell: index }));
}

export function setLayout(layout: LayoutId) {
  setState((current) => {
    const cells = LAYOUTS.find((entry) => entry.id === layout)?.cells ?? 1;
    return { ...current, layout, activeCell: Math.min(current.activeCell, cells - 1) };
  });
}

export function setTool(tool: Tool) {
  setState((current) => (current.tool === tool ? current : { ...current, tool }));
}

export function toggleMagnet() {
  setState((current) => ({ ...current, magnet: !current.magnet }));
}

export function toggleWatchlist() {
  setState((current) => ({ ...current, watchlistOpen: !current.watchlistOpen }));
}

export function updateScreener(patch: Partial<ScreenerPrefs>) {
  setState((current) => {
    const screener = { ...current.screener, ...patch };
    // Opening a sub-view makes it its tab's remembered one.
    if (patch.view && screener.lastViews[tabOf(patch.view)] !== patch.view) screener.lastViews = { ...screener.lastViews, [tabOf(patch.view)]: patch.view };
    return { ...current, screener };
  });
}

/** Change the open list's symbols; `watchlist` and `lists` always move together. */
function updateActiveSymbols(fn: (symbols: string[]) => string[]) {
  setState((current) => {
    const next = fn(current.watchlist);
    if (next === current.watchlist) return current;
    return {
      ...current,
      watchlist: next,
      lists: current.lists.map((list) => (list.id === current.activeListId ? { ...list, symbols: next } : list)),
    };
  });
}

export function addToWatchlist(symbol: string) {
  updateActiveSymbols((symbols) => (symbols.includes(symbol) ? symbols : [...symbols, symbol]));
}

/** Shortlisting = the open watchlist: star a stock to add it, star again to remove it. */
export function toggleShortlist(symbol: string) {
  updateActiveSymbols((symbols) => (symbols.includes(symbol) ? symbols.filter((item) => item !== symbol) : [...symbols, symbol]));
}

export function removeFromWatchlist(symbol: string) {
  updateActiveSymbols((symbols) => symbols.filter((item) => item !== symbol));
}

/** Drag-to-reorder: move `symbol` to `index` in the open list (also switches the list to manual order). */
export function moveInWatchlist(symbol: string, index: number) {
  updateActiveSymbols((symbols) => {
    const from = symbols.indexOf(symbol);
    if (from === -1) return symbols;
    const to = Math.max(0, Math.min(symbols.length - 1, index));
    if (from === to) return symbols;
    const next = symbols.slice();
    next.splice(from, 1);
    next.splice(to, 0, symbol);
    return next;
  });
  setWatchlistSort("manual");
}

export function setWatchlistSort(key: WatchlistSortKey) {
  setState((current) => {
    const { key: currentKey, dir } = current.watchlistSort;
    const next = key === "manual" ? { key, dir: 1 as const } : { key, dir: currentKey === key ? ((dir * -1) as 1 | -1) : key === "symbol" ? 1 : -1 };
    if (next.key === currentKey && next.dir === dir) return current;
    return { ...current, watchlistSort: next };
  });
}

export function switchList(id: string) {
  setState((current) => {
    const list = current.lists.find((entry) => entry.id === id);
    return !list || list.id === current.activeListId ? current : { ...current, activeListId: id, watchlist: list.symbols };
  });
}

export function createList(name: string): string | null {
  const clean = name.trim().slice(0, 40);
  if (!clean) return null;
  const id = `list-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
  setState((current) => ({ ...current, lists: [...current.lists, { id, name: clean, symbols: [] }], activeListId: id, watchlist: [] }));
  return id;
}

export function renameList(id: string, name: string) {
  const clean = name.trim().slice(0, 40);
  if (!clean) return;
  setState((current) => ({ ...current, lists: current.lists.map((list) => (list.id === id ? { ...list, name: clean } : list)) }));
}

/** Delete a list (the last one can't be deleted). */
export function deleteList(id: string) {
  setState((current) => {
    if (current.lists.length <= 1) return current;
    const lists = current.lists.filter((list) => list.id !== id);
    if (current.activeListId !== id) return { ...current, lists };
    return { ...current, lists, activeListId: lists[0].id, watchlist: lists[0].symbols };
  });
}

/** Widget bar: open a panel, or close the sidebar when that panel is already showing. */
export function openSidePanel(panel: SidePanel) {
  setState((current) =>
    current.watchlistOpen && current.sidePanel === panel
      ? { ...current, watchlistOpen: false }
      : { ...current, watchlistOpen: true, sidePanel: panel },
  );
}

/** Show the Market side panel on one of its sub-tabs (⌘K's "Sectors" etc.; never closes it). */
export function showMarketTab(tab: MarketTab) {
  setState((current) => ({ ...current, watchlistOpen: true, sidePanel: "market", marketTab: tab }));
}

export function setMarketTab(tab: MarketTab) {
  setState((current) => (current.marketTab === tab ? current : { ...current, marketTab: tab }));
}

/** Add a ready-made list (or refresh it if a list with that name exists) and open it. */
export function addPresetList(name: string, symbols: string[]) {
  setState((current) => {
    const existing = current.lists.find((list) => list.name.toLowerCase() === name.toLowerCase());
    const id = existing?.id ?? `list-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
    const lists = existing
      ? current.lists.map((list) => (list.id === id ? { ...list, symbols } : list))
      : [...current.lists, { id, name, symbols }];
    return { ...current, lists, activeListId: id, watchlist: symbols, watchlistOpen: true, sidePanel: "watchlist" };
  });
}

export function setSizes(patch: Partial<PanelSizes>) {
  setState((current) => ({ ...current, sizes: { ...current.sizes, ...patch } }));
}

export function setDrawings(symbol: string, drawings: Drawing[]) {
  setState((current) => ({ ...current, drawings: { ...current.drawings, [symbol]: drawings } }));
}

export function addIndicator(index: number, type: string) {
  const cell = getState().cells[index];
  updateCell(index, { indicators: [...cell.indicators, createIndicatorConfig(type)] });
}

export function updateIndicator(index: number, id: string, patch: Partial<IndicatorConfig>) {
  const cell = getState().cells[index];
  updateCell(index, {
    indicators: cell.indicators.map((indicator) => (indicator.id === id ? { ...indicator, ...patch } : indicator)),
  });
}

export function removeIndicator(index: number, id: string) {
  const cell = getState().cells[index];
  updateCell(index, { indicators: cell.indicators.filter((indicator) => indicator.id !== id) });
}

// ------------------------------------------------------------------ layouts (presets + saved)

function newIndicatorId(type: string) {
  return `${type}-${Math.random().toString(36).slice(2, 9)}`;
}

/** Deep-copy cells, giving every indicator a fresh id so engines never confuse old and new instances. */
function cloneCells(cells: CellState[]): CellState[] {
  return cells.map((cell) => ({
    ...cell,
    indicators: (Array.isArray(cell.indicators) ? cell.indicators : [])
      .filter((indicator) => Boolean(INDICATORS[indicator.type]))
      .map((indicator) => ({
      ...indicator,
      id: newIndicatorId(indicator.type),
      params: { ...indicator.params },
      colors: { ...indicator.colors },
    })),
  }));
}

/** Apply a built-in preset. Cells without a fixed symbol keep the active chart's symbol. */
export function applyPreset(id: string): boolean {
  const preset = PRESET_MAP[id];
  if (!preset) return false;
  setState((current) => {
    const symbol = current.cells[current.activeCell]?.symbol ?? current.cells[0].symbol;
    const cells = current.cells.map((cell, i) => {
      const spec = preset.cells[i];
      if (!spec) return cell;
      return {
        ...cell,
        symbol: spec.symbol ?? symbol,
        interval: spec.interval,
        chartType: spec.chartType ?? "candles",
        scaleMode: spec.scaleMode ?? "linear",
        showVolume: spec.showVolume ?? true,
        indicators: buildIndicators(spec.indicators),
      };
    });
    return { ...current, layout: preset.layout, activeCell: 0, cells, layoutGuide: preset.steps?.length ? preset.id : null };
  });
  return true;
}

export function setLayoutGuide(presetId: string | null) {
  setState((current) => (current.layoutGuide === presetId ? current : { ...current, layoutGuide: presetId }));
}

/** Save the current grid under a name. Saving with an existing name (case-insensitive) overwrites it. */
export function saveCurrentLayout(name: string): SavedLayout | null {
  const clean = name.trim().slice(0, 60);
  if (!clean) return null;
  const current = getState();
  const existing = current.savedLayouts.find((entry) => entry.name.toLowerCase() === clean.toLowerCase());
  const entry: SavedLayout = {
    id: existing?.id ?? `layout-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
    name: clean,
    createdAt: Date.now(),
    layout: current.layout,
    cells: cloneCells(current.cells),
  };
  setState((state) => ({
    ...state,
    savedLayouts: existing
      ? state.savedLayouts.map((item) => (item.id === existing.id ? entry : item))
      : [...state.savedLayouts, entry],
  }));
  return entry;
}

export function applySavedLayout(id: string): boolean {
  const saved = getState().savedLayouts.find((entry) => entry.id === id);
  if (!saved) return false;
  setState((current) => ({
    ...current,
    layout: saved.layout,
    activeCell: 0,
    cells: cloneCells(saved.cells.map((cell, i) => ({ ...current.cells[i], ...cell }))),
    layoutGuide: null,
  }));
  return true;
}

export function renameSavedLayout(id: string, name: string): boolean {
  const clean = name.trim().slice(0, 60);
  if (!clean) return false;
  setState((current) => ({
    ...current,
    savedLayouts: current.savedLayouts.map((entry) => (entry.id === id ? { ...entry, name: clean } : entry)),
  }));
  return true;
}

export function deleteSavedLayout(id: string) {
  setState((current) => ({ ...current, savedLayouts: current.savedLayouts.filter((entry) => entry.id !== id) }));
}

/** Reset the chart grid (layout, symbols, intervals, indicators). Watchlist, drawings and saved layouts stay. */
export function resetWorkspace() {
  const fresh = defaultState();
  setState((current) => ({ ...current, layout: fresh.layout, activeCell: 0, cells: fresh.cells, layoutGuide: null }));
}

// ------------------------------------------------------------------ engine registry

// Keyboard shortcuts (Delete, Escape) target the active cell's engine.
export const engines = new Map<number, ChartEngine>();

export const EMPTY_DRAWINGS: Drawing[] = [];
