"use client";

import "./supports.css";
import "./chart.css";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChartEngine } from "@/chart/engine";
import { INDICATORS, indicatorTitle } from "@/core/indicators/indicators";
import { formatCompact, formatCrosshairTime, formatPrice, formatValue } from "@/core/format";
import type { CompareOverlay, LegendState } from "@/chart/types";
import type { Bar, IndicatorConfig } from "@/core/types";
import {
  EMPTY_DRAWINGS,
  engines,
  removeIndicator,
  setActiveCell,
  setTool,
  toggleLinkSymbols,
  updateCell,
  updateIndicator,
  useTerminal,
} from "./store";
import { commitDrawings, redoDrawings, undoDrawings } from "./drawingHistory";
import { publishCrosshair, subscribeCrosshair } from "./crosshairSync";
import { toggleChartOverlay, toggleSyncCrosshair, usePrefs } from "./uiPrefs";
import { clearChartSupports, getChartSupports, useChartSupports } from "./chartSupports";
import { readTheme, useResolvedTheme } from "./ThemeController";
import { CHART_THEMES, withFontFamily } from "@/chart/theme";
import { GROUP_LABEL, focusedHit, useIdea, useScreenerFeed } from "@/client/screenerFeed";
import { SymbolJumpChip } from "./JumpChip";
import { DrawingProperties } from "./DrawingProperties";
import { CHART_INTERVAL_CONFIG, INTERVAL_META } from "@/core/market/intervals";
import { olderRequest } from "@/core/market/olderBars";
import { applyTick, fetchHistory, liveHub } from "@/client/marketData";
import { useAlerts } from "@/client/alertsFeed";
import { timeMachine, useAsOfKey } from "@/client/timeMachine";
import { replayBusy, replayState, setReplayBars, useReplay } from "@/client/replay";
import { revealLimit, revealed } from "@/core/reference/replay";
import { Icons } from "./icons";
import { useTerminalUI } from "./ui";
import { IndicatorSettings } from "./IndicatorSettings";
import { useOptionCone } from "@/client/optionsFeed";
import { coneChart } from "./coneOverlay";
import { ResultsMoveCard } from "./ResultsMoveCard";
import { ChartOverlays } from "./ChartOverlays";
import { AUTO_PATTERNS_ID, chartIndicators, isMovingAverage, type OverlayItem } from "./overlayModel";

interface Selection {
  id: string;
  left: number;
  top: number;
}

const PROPS_WIDTH = 380; // approximate floating toolbar width, for initial placement

/** The kit's UI font as the canvas must name it (next/font generates Inter's family name). */
function uiFontFamily(): string {
  if (typeof document === "undefined") return "";
  return getComputedStyle(document.body).fontFamily;
}

function isTypingTarget(target: EventTarget | null) {
  const element = target as HTMLElement | null;
  return Boolean(element && (element.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(element.tagName)));
}

interface LoadStatus {
  loading: boolean;
  error: string | null;
  source: "broker" | "sample" | null;
  reason: string | null;
  /** Time Machine: what differs from the live chart (prices not adjusted as then…). */
  asOfNotes?: string[];
}

export function ChartCell({ index, active, multi }: { index: number; active: boolean; multi: boolean }) {
  const cell = useTerminal((state) => state.cells[index]);
  const tool = useTerminal((state) => state.tool);
  const magnet = useTerminal((state) => state.magnet);
  const drawings = useTerminal((state) => state.drawings[state.cells[index].symbol] ?? EMPTY_DRAWINGS);
  const hideDrawings = usePrefs((prefs) => prefs.hideDrawings);
  const syncCrosshair = usePrefs((prefs) => prefs.syncCrosshair);
  const showPlans = usePrefs((prefs) => prefs.showPlans);
  const showCones = usePrefs((prefs) => prefs.showCones);
  const linkSymbols = useTerminal((state) => state.linkSymbols);
  const idea = useIdea(cell.symbol);
  const focus = useScreenerFeed((feed) => feed.focus);
  const ui = useTerminalUI();
  // The Time Machine's day: the chart reloads (ending at that day's close) when it changes.
  const asOfKey = useAsOfKey();

  const hostRef = useRef<HTMLDivElement>(null);
  const engineRef = useRef<ChartEngine | null>(null);
  const symbolRef = useRef(cell.symbol);
  const [legend, setLegend] = useState<LegendState | null>(null);
  const [status, setStatus] = useState<LoadStatus>({ loading: true, error: null, source: null, reason: null });
  const [editing, setEditing] = useState<string | null>(null);
  const [selection, setSelection] = useState<Selection | null>(null);
  const [focusRequest, setFocusRequest] = useState<{ id: string; n: number } | null>(null);
  /** The newest bar's time: the expected-move cones start there. */
  const [lastBarTime, setLastBarTime] = useState<number | null>(null);
  const hoveredRef = useRef(false);
  const syncRef = useRef(syncCrosshair);
  /** Loads older bars when the chart is scrolled to its left edge (set by the history effect). */
  const needOlderRef = useRef<(() => void) | null>(null);
  /** Replay (#32): every bar read, up to `through` (after the day shown); the engine gets only those revealed. */
  const aheadRef = useRef<{ key: string; day: number; through: number; bars: Bar[]; hasOlder: boolean; actions: Array<{ time: number; label: string; title: string }>; intraday: boolean; intervalMs: number } | null>(null);
  const activeRef = useRef(active);
  const cursor = useReplay((state) => state.cursor);

  /** Give the engine the bars up to the day shown (or the bar-by-bar cursor), and the active chart's bar times to the replay. */
  const showRevealed = useCallback((reset: boolean) => {
    const engine = engineRef.current;
    const ahead = aheadRef.current;
    const asOf = timeMachine().asOf;
    if (!engine || !ahead || !asOf) return;
    const shown = revealed(ahead.bars, revealLimit(Date.parse(`${asOf}T00:00:00Z`), replayState().cursor), (bar) => bar.time);
    engine.setData(shown, { intervalMs: ahead.intervalMs, intraday: ahead.intraday, resetView: reset });
    if (activeRef.current) setReplayBars({ times: ahead.bars.map((bar) => bar.time), intraday: ahead.intraday });
  }, []);

  useEffect(() => {
    activeRef.current = active;
    if (active && aheadRef.current) setReplayBars({ times: aheadRef.current.bars.map((bar) => bar.time), intraday: aheadRef.current.intraday });
    else if (active) setReplayBars({ times: engineRef.current?.getBars().map((bar) => bar.time) ?? [], intraday: INTERVAL_META[cell.interval].intraday });
  }, [active, cell.interval]);
  // Bar-by-bar: the cursor moved inside the next session.
  useEffect(() => {
    if (aheadRef.current) showRevealed(false);
  }, [cursor, showRevealed]);

  useEffect(() => {
    symbolRef.current = cell.symbol;
  }, [cell.symbol]);
  useEffect(() => {
    syncRef.current = syncCrosshair;
    if (!syncCrosshair) engineRef.current?.setExternalCrosshair(null);
  }, [syncCrosshair]);

  // Engine lifecycle. Must stay the first effect so the config effects below see it.
  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const placeToolbar = (id: string): Selection | null => {
      const bounds = engineRef.current?.getDrawingBounds(id);
      if (!bounds) return null;
      const center = (bounds.left + bounds.right) / 2;
      const left = Math.max(8, Math.min(center - PROPS_WIDTH / 2, bounds.plotWidth - PROPS_WIDTH - 8));
      const above = bounds.top - 50;
      const top = above >= 34 ? above : Math.min(bounds.bottom + 14, bounds.plotHeight - 44);
      return { id, left, top: Math.max(34, top) };
    };
    const engine = new ChartEngine(host, {
      onLegend: setLegend,
      onDrawingsChange: (next) => commitDrawings(symbolRef.current, next),
      onToolChange: (next) => setTool(next),
      onPointerDown: () => setActiveCell(index),
      onSelectionChange: (id, reason) => {
        setSelection(id ? placeToolbar(id) : null);
        // A freshly placed text drawing opens straight into editing.
        setFocusRequest(id && reason === "create" ? { id, n: Date.now() } : null);
      },
      onDrawingDoubleClick: (id) => setFocusRequest({ id, n: Date.now() }),
      onCrosshairMove: (time) => {
        if (syncRef.current) publishCrosshair(index, time);
      },
      onNeedOlder: () => needOlderRef.current?.(),
      onLastBar: setLastBarTime,
    });
    engine.setTheme(withFontFamily(CHART_THEMES[readTheme()], uiFontFamily()));
    engineRef.current = engine;
    engines.set(index, engine);
    const unsubscribeSync = subscribeCrosshair((source, time) => {
      if (source !== index) engine.setExternalCrosshair(syncRef.current ? time : null);
    });
    return () => {
      unsubscribeSync();
      publishCrosshair(index, null);
      engine.destroy();
      engines.delete(index);
      engineRef.current = null;
    };
  }, [index]);

  // The canvas can't read CSS variables cheaply per frame: it gets the matching chart theme and repaints.
  // Its axis labels use the kit's font: repaint once the web font has loaded.
  const scheme = useResolvedTheme();
  const [fontsReady, setFontsReady] = useState(0);
  useEffect(() => {
    let live = true;
    document.fonts?.ready.then(() => live && setFontsReady((n) => n + 1));
    return () => {
      live = false;
    };
  }, []);
  useEffect(() => engineRef.current?.setTheme(withFontFamily(CHART_THEMES[scheme], uiFontFamily())), [scheme, fontsReady]);
  useEffect(() => engineRef.current?.setChartType(cell.chartType), [cell.chartType]);
  useEffect(() => engineRef.current?.setScaleMode(cell.scaleMode), [cell.scaleMode]);
  useEffect(() => engineRef.current?.setShowVolume(cell.showVolume), [cell.showVolume]);
  // The Overlays menu's switches (#160): S/R zones and chart patterns ride along as a
  // virtual "patterns" indicator (unless the user added it themselves), and the moving
  // averages are hidden, not removed, while their switch is off.
  const chartLevels = usePrefs((prefs) => prefs.chartLevels);
  const chartPatterns = usePrefs((prefs) => prefs.chartPatterns);
  const showMAs = usePrefs((prefs) => prefs.showMAs);
  const engineIndicators = useMemo(
    () => chartIndicators(cell.indicators, { showMAs, chartLevels, chartPatterns }),
    [cell.indicators, showMAs, chartLevels, chartPatterns],
  );
  useEffect(() => engineRef.current?.setIndicators(engineIndicators), [engineIndicators]);
  useEffect(() => engineRef.current?.setDrawings(drawings), [drawings]);
  useEffect(() => engineRef.current?.setMagnet(magnet), [magnet]);
  useEffect(() => engineRef.current?.setDrawingsVisible(!hideDrawings), [hideDrawings]);

  // Compare overlay (#164): another symbol's bars at this interval, drawn as a % line. Off unless picked.
  const compareSymbol = cell.compare && cell.compare !== cell.symbol ? cell.compare : null;
  useEffect(() => {
    const engine = engineRef.current;
    if (!engine) return;
    if (!compareSymbol) {
      engine.setCompare(null);
      return;
    }
    const controller = new AbortController();
    fetchHistory(compareSymbol, cell.interval, controller.signal)
      .then((result) => {
        // The line is drawn only at this chart's bars, so in a replay it never shows a bar not yet revealed here.
        const overlay: CompareOverlay = { symbol: compareSymbol, color: COMPARE_COLOR, bars: result.bars };
        engine.setCompare(overlay);
      })
      .catch(() => {
        if (!controller.signal.aborted) engine.setCompare(null);
      });
    return () => controller.abort();
  }, [compareSymbol, cell.interval, asOfKey]);

  // Armed price alerts for this symbol (kept on the server, issue #35), drawn as dashed lines.
  const alertRules = useAlerts((state) => state.rules);
  const alertLines = useMemo(
    () => alertRules.filter((rule) => rule.kind === "price" && rule.symbol === cell.symbol && rule.triggeredAt === null).map((rule) => ({ price: rule.level, label: rule.label })),
    [alertRules, cell.symbol],
  );
  useEffect(() => engineRef.current?.setAlertLines(alertLines), [alertLines]);

  // Tell the engine where the legend sits so canvas labels stay out from under it.
  const legendRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const element = legendRef.current;
    const engine = engineRef.current;
    if (!element || !engine) return;
    const report = () => engine.setLegendBox(element.offsetWidth, element.offsetHeight);
    report();
    const observer = new ResizeObserver(report);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  // Expected-move cones (#37): the underlying's option summary, built into cones from the last bar.
  const intervalMeta = INTERVAL_META[cell.interval];
  const coneable = intervalMeta.intraday || cell.interval === "1d";
  const coneData = useOptionCone(coneable ? cell.symbol : null);
  const cone = useMemo(
    () => coneChart(coneData, { anchorTime: lastBarTime, intraday: intervalMeta.intraday, daily: cell.interval === "1d", barMinutes: intervalMeta.ms / 60_000 }),
    [coneData, lastBarTime, intervalMeta, cell.interval],
  );
  const conesOn = showCones && cone.status === "ready";
  const resultsView = conesOn && cone.status === "ready" ? cone.results : null;
  useEffect(() => engineRef.current?.setExpectedMove(conesOn && cone.status === "ready" ? cone.overlay : null), [conesOn, cone]);

  // Same for the top-right toolbar (it mounts once the first legend arrives), and the results card under it.
  const toolbarRef = useRef<HTMLDivElement>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const [cardTop, setCardTop] = useState(42);
  const hasToolbar = Boolean(legend);
  const hasCard = Boolean(resultsView);
  useEffect(() => {
    const element = toolbarRef.current;
    const engine = engineRef.current;
    if (!element || !engine) return;
    const report = () => {
      const card = cardRef.current;
      const below = element.offsetTop + element.offsetHeight + 6;
      setCardTop(below);
      engine.setToolbarBox(Math.max(element.offsetWidth, card?.offsetWidth ?? 0), card ? below - element.offsetTop + card.offsetHeight : element.offsetHeight);
    };
    report();
    const observer = new ResizeObserver(report);
    observer.observe(element);
    if (cardRef.current) observer.observe(cardRef.current);
    return () => observer.disconnect();
  }, [hasToolbar, hasCard]);

  // The screener's plan for this stock, as entry/stop/target zones (never saved as a drawing).
  const hit = idea ? focusedHit(idea, focus) : null;
  useEffect(() => {
    const engine = engineRef.current;
    if (!engine) return;
    if (!hit || !showPlans) {
      engine.setTradePlan(null);
      return;
    }
    const { plan, date, close } = hit.row;
    engine.setTradePlan({
      entry: plan.entry,
      stop: plan.stop,
      target: plan.target,
      time: date,
      label: `${GROUP_LABEL[hit.screen.group]} · ${hit.screen.name}`,
      buyStop: plan.entry > close * 1.0005,
    });
  }, [hit, showPlans]);

  // A dip's support levels (opened from the Value panel's Dip finder), until another symbol is opened here.
  const supports = useChartSupports();
  const showSupports = usePrefs((prefs) => prefs.showSupports);
  const ownSupports = supports && supports.symbol === cell.symbol ? supports : null;
  const supportLines = ownSupports && showSupports ? ownSupports.lines : null;
  useEffect(() => engineRef.current?.setSupportLines(supportLines ?? []), [supportLines]);
  const shownSymbolRef = useRef(cell.symbol);
  useEffect(() => {
    const previous = shownSymbolRef.current;
    shownSymbolRef.current = cell.symbol;
    if (previous !== cell.symbol && getChartSupports()?.symbol === previous) clearChartSupports();
  }, [cell.symbol]);

  // Undo/redo drawing edits on the active chart's symbol.
  useEffect(() => {
    if (!active) return;
    const onKey = (event: KeyboardEvent) => {
      if (isTypingTarget(event.target) || document.querySelector(".tx-modal")) return;
      const key = event.key.toLowerCase();
      if (!(event.metaKey || event.ctrlKey) || event.altKey || (key !== "z" && key !== "y")) return;
      event.preventDefault();
      if (key === "y" || event.shiftKey) redoDrawings(cell.symbol);
      else undoDrawings(cell.symbol);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [active, cell.symbol]);

  // Keyboard pan/zoom while the pointer is over this chart: ←/→ pan, ↑/↓ or +/− zoom (Shift = bigger steps).
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const engine = engineRef.current;
      if (!engine || !hoveredRef.current || event.metaKey || event.ctrlKey || event.altKey) return;
      if (isTypingTarget(event.target) || document.querySelector(".tx-modal")) return;
      const step = Math.max(1, Math.round(engine.visibleBarCount() * (event.shiftKey ? 0.5 : 0.1)));
      const zoom = event.shiftKey ? 1.5 : 1.15;
      switch (event.key) {
        case "ArrowLeft":
          engine.panBy(-step);
          break;
        case "ArrowRight":
          engine.panBy(step);
          break;
        case "ArrowUp":
        case "+":
        case "=":
          engine.zoomBy(zoom);
          break;
        case "ArrowDown":
        case "-":
        case "_":
          engine.zoomBy(1 / zoom);
          break;
        default:
          return;
      }
      event.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  // The drawing tool belongs to the active chart only.
  useEffect(() => engineRef.current?.setTool(active ? tool : "cursor"), [tool, active]);

  // History + live ticks for the current symbol/interval.
  useEffect(() => {
    const engine = engineRef.current;
    if (!engine) return;
    const { symbol, interval } = cell;
    const meta = INTERVAL_META[interval];
    const controller = new AbortController();
    let loaded = false;
    let volumeBase: number | null = null;

    const onTick = (tick: Parameters<typeof applyTick>[1]) => {
      if (!loaded) return;
      const last = engine.getLastBar();
      if (!last) return;
      const delta = volumeBase === null ? 0 : Math.max(0, tick.volume - volumeBase);
      volumeBase = tick.volume;
      const next = applyTick(last, tick, interval, delta);
      if (next) engine.updateBar(next);
    };

    // Daily, weekly and monthly charts reach back to 1994: scrolled to the left edge, the bars before are loaded.
    const unit = CHART_INTERVAL_CONFIG[interval].unit;
    let hasOlder = false;
    let loadingOlder = false;
    let actions: Array<{ time: number; label: string; title: string }> = [];
    needOlderRef.current = () => {
      if (!loaded || !hasOlder || loadingOlder || (unit !== "days" && unit !== "weeks" && unit !== "months")) return;
      const request = olderRequest(engine.getBars(), unit);
      if (!request) {
        hasOlder = false;
        return;
      }
      loadingOlder = true;
      fetchHistory(symbol, interval, controller.signal, request)
        .then((older) => {
          hasOlder = older.hasOlder && older.bars.length > 0;
          engine.prependBars(older.bars, request.to);
          const ahead = aheadRef.current;
          if (ahead) aheadRef.current = { ...ahead, hasOlder, bars: [...older.bars.filter((bar) => bar.time < request.to), ...ahead.bars.filter((bar) => bar.time >= request.to)] };
          actions = [...older.corporateActions.filter((action) => action.time < request.to), ...actions.filter((action) => action.time >= request.to)];
          engine.setCorporateActions(actions);
        })
        .catch(() => {
          hasOlder = false; // don't keep asking; reopening the chart tries again
        })
        .finally(() => {
          loadingOlder = false;
        });
    };

    // Replay (#32): bars read ahead of the day are kept here and only those up to the day (or the
    // bar-by-bar cursor) go to the engine, so indicators never see an unrevealed bar. A step inside
    // what was read ahead shows the next bars without asking the server again.
    const key = `${symbol}|${interval}`;
    const day = asOfKey ? Date.parse(`${asOfKey}T00:00:00Z`) : null;
    const ahead = aheadRef.current;
    const busy = `chart:${index}`;
    if (day !== null && ahead && ahead.key === key && day >= ahead.day && day <= ahead.through && replayState().active) {
      loaded = true;
      hasOlder = ahead.hasOlder;
      actions = ahead.actions;
      engine.setCorporateActions(actions.filter((action) => action.time <= day));
      showRevealed(false);
    } else {
      aheadRef.current = null;
      setStatus({ loading: true, error: null, source: null, reason: null });
      engine.select(null); // the floating properties toolbar would point at stale geometry
      replayBusy(busy, true);
      fetchHistory(symbol, interval, controller.signal)
        .then((result) => {
          const through = result.asOf?.aheadThrough;
          if (day !== null && through !== undefined) {
            aheadRef.current = { key, day: result.asOf!.day, through, bars: result.bars, hasOlder: result.hasOlder, actions: result.corporateActions, intraday: meta.intraday, intervalMs: meta.ms };
            engine.setCorporateActions(result.corporateActions.filter((action) => action.time <= day));
            showRevealed(true);
          } else {
            engine.setData(result.bars, { intervalMs: meta.ms, intraday: meta.intraday, resetView: true });
            engine.setCorporateActions(result.corporateActions);
            if (activeRef.current && day !== null) setReplayBars({ times: result.bars.map((bar) => bar.time), intraday: meta.intraday });
          }
          actions = result.corporateActions;
          hasOlder = result.hasOlder;
          loaded = true;
          setStatus({ loading: false, error: null, source: result.source, reason: result.reason, asOfNotes: result.asOf?.notes });
          if (result.source === "broker") {
            const latest = liveHub.getLatest(symbol);
            if (latest) onTick(latest);
          }
        })
        .catch((error: Error) => {
          if (controller.signal.aborted) return;
          engine.setData([], { intervalMs: meta.ms, intraday: meta.intraday, resetView: true });
          engine.setCorporateActions([]);
          setStatus({ loading: false, error: error.message || "Could not load chart data", source: null, reason: null });
        })
        .finally(() => replayBusy(busy, false));
    }

    const unsubscribe = liveHub.subscribe(symbol, onTick, 0);
    return () => {
      controller.abort();
      replayBusy(busy, false);
      needOlderRef.current = null;
      unsubscribe();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cell.symbol, cell.interval, asOfKey]);

  const editingConfig = editing ? cell.indicators.find((indicator) => indicator.id === editing) : null;
  const selectedDrawing = selection ? drawings.find((drawing) => drawing.id === selection.id) : undefined;
  const showProperties = Boolean(active && selection && selectedDrawing && !selectedDrawing.hidden && !hideDrawings);

  const takeSnapshot = () => {
    const engine = engineRef.current;
    if (!engine) return;
    const meta = INTERVAL_META[cell.interval];
    const last = engine.getLastBar();
    const ohlc = last
      ? `O ${formatPrice(last.open)}  H ${formatPrice(last.high)}  L ${formatPrice(last.low)}  C ${formatPrice(last.close)}   ·   `
      : "";
    const url = engine.snapshot(`${cell.symbol} · ${meta.label} · NSE`, `${ohlc}${formatCrosshairTime(Date.now(), true)} IST`);
    const stamp = new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 16).replace(/[-:]/g, "").replace("T", "-");
    const link = document.createElement("a");
    link.href = url;
    link.download = `${cell.symbol}_${cell.interval}_${stamp}.png`;
    document.body.appendChild(link);
    link.click();
    link.remove();
  };
  const bar = legend?.bar ?? null;
  const change = bar && legend?.prevClose ? bar.close - legend.prevClose : null;
  const changePct = change !== null && legend?.prevClose ? (change / legend.prevClose) * 100 : null;
  const tone = change === null ? "" : change >= 0 ? "is-up" : "is-down";

  // Legend rows show what is drawn: a moving average hidden by the Overlays switch reads as hidden.
  const shownIndicators = engineIndicators.filter((indicator) => indicator.id !== AUTO_PATTERNS_ID);
  const mainRows = shownIndicators.filter(
    (indicator) => INDICATORS[indicator.type]?.pane === "overlay" || indicator.hidden,
  );

  const renderRow = useCallback(
    (indicator: IndicatorConfig) => (
      <LegendRow
        key={indicator.id}
        indicator={indicator}
        values={legend?.values[indicator.id] ?? []}
        onToggle={() => {
          // Hidden only by the Overlays switch: the eye turns the moving averages back on.
          const stored = cell.indicators.find((candidate) => candidate.id === indicator.id);
          if (indicator.hidden && stored && !stored.hidden && isMovingAverage(stored)) toggleChartOverlay("showMAs");
          else updateIndicator(index, indicator.id, { hidden: !indicator.hidden });
        }}
        onSettings={() => setEditing(indicator.id)}
        onRemove={() => removeIndicator(index, indicator.id)}
        onGuide={INDICATORS[indicator.type]?.guide ? () => ui.openGuide(INDICATORS[indicator.type].guide as "smc") : undefined}
      />
    ),
    [index, legend, ui, cell.indicators],
  );

  const movingAverages = cell.indicators.filter(isMovingAverage).length;
  const overlayItems: OverlayItem[] = [
    { key: "levels", label: "S/R zones", checked: chartLevels, onToggle: () => toggleChartOverlay("chartLevels"), title: "The nearest support and resistance zone: hover one for how often price turned there" },
    { key: "mas", label: "Moving averages", checked: showMAs, count: movingAverages, onToggle: () => toggleChartOverlay("showMAs"), title: movingAverages ? "Show or hide the moving-average indicators (they stay in the layout)" : "No moving average on this chart: add one from Indicators" },
    { key: "volume", label: "Volume", checked: cell.showVolume, onToggle: () => updateCell(index, { showVolume: !cell.showVolume }) },
    {
      key: "plan",
      label: "Plan levels",
      checked: showPlans,
      count: idea ? idea.hits.length : undefined,
      onToggle: () => toggleChartOverlay("showPlans"),
      title: idea && hit ? `${idea.hits.map((entry) => entry.screen.name).join(" · ")}\n${showPlans ? "Hide" : "Show"} the entry / stop / target` : "Entry, stop and target when a screen has a setup on this stock",
      testId: "plan-toggle",
    },
    ...(ownSupports
      ? [{
          key: "supports",
          label: "Dip supports",
          checked: showSupports,
          count: ownSupports.lines.length,
          onToggle: () => toggleChartOverlay("showSupports"),
          title: `Support levels from the Value panel's Dip finder: ${ownSupports.lines.map((line) => line.label).join(", ")}\n${showSupports ? "Hide" : "Show"} them`,
          testId: "chart-supports",
          data: { lines: supportLines?.length ?? 0 },
        }]
      : []),
    { key: "patterns", label: "Chart patterns", checked: chartPatterns, onToggle: () => toggleChartOverlay("chartPatterns"), title: "Triangles, flags, double bottoms… with breakout, stop and target" },
    {
      key: "cones",
      label: "Expected move",
      checked: conesOn,
      disabled: cone.status === "off",
      onToggle: () => toggleChartOverlay("showCones"),
      title: cone.status === "off" ? `Expected move: ${cone.reason}` : conesOn ? "Hide the options-implied expected move" : "Show the options-implied expected move: 1σ and 2σ to each listed expiry",
      testId: "cone-toggle",
    },
  ];

  return (
    <div
      className={`tx-cell ${active && multi ? "is-active" : ""}`}
      onPointerDownCapture={() => setActiveCell(index)}
      onPointerEnter={() => {
        hoveredRef.current = true;
      }}
      onPointerLeave={() => {
        hoveredRef.current = false;
      }}
    >
      <div ref={hostRef} className="tx-canvas-host" />

      {legend && (
        <div ref={toolbarRef} className="tx-cell-actions" style={{ left: legend.plotWidth - 8 }}>
          {multi && (
            <button
              type="button"
              className={`tx-cell-action is-minor ${linkSymbols ? "is-on" : ""}`}
              title={linkSymbols ? "Symbol linked across charts (click to unlink)" : "Link the symbol across charts (each keeps its timeframe)"}
              aria-label="Link symbol"
              aria-pressed={linkSymbols}
              onClick={toggleLinkSymbols}
            >
              <Icons.link size={15} />
            </button>
          )}
          {multi && (
            <button
              type="button"
              className={`tx-cell-action is-minor ${syncCrosshair ? "is-on" : ""}`}
              title={syncCrosshair ? "Crosshair synced across charts (click to unsync)" : "Sync crosshair across charts"}
              aria-label="Sync crosshair"
              onClick={toggleSyncCrosshair}
            >
              <Icons.sync size={15} />
            </button>
          )}
          <button type="button" className="tx-cell-action is-minor" title="Take snapshot (PNG)" aria-label="Take snapshot" onClick={takeSnapshot}>
            <Icons.camera size={15} />
          </button>
        </div>
      )}

      {showProperties && selection && selectedDrawing && (
        <DrawingProperties
          key={selection.id}
          drawing={selectedDrawing}
          symbol={cell.symbol}
          position={selection}
          focusText={focusRequest?.id === selection.id ? focusRequest.n : 0}
          onClone={() => engineRef.current?.cloneSelected()}
          onDelete={() => engineRef.current?.deleteSelected()}
        />
      )}

      <div ref={legendRef} className="tx-legend" style={{ maxWidth: legend ? Math.max(120, legend.plotWidth - 16) : undefined }}>
        <div className="tx-legend-head">
          <button type="button" className="tx-legend-symbol" onClick={() => ui.openSearch()}>
            {cell.symbol}
          </button>
          <span className="tx-legend-dim">· {INTERVAL_META[cell.interval].label} · NSE</span>
          <ChartOverlays items={overlayItems} />
          <SymbolJumpChip symbol={cell.symbol} />
          {bar && (
            <span className={`tx-legend-ohlc ${tone}`}>
              <span className="lg-ohl"><em>O</em>{formatPrice(bar.open)}</span>
              <span className="lg-ohl"><em>H</em>{formatPrice(bar.high)}</span>
              <span className="lg-ohl"><em>L</em>{formatPrice(bar.low)}</span>
              <span><em className="lg-c">C</em>{formatPrice(bar.close)}</span>
              {change !== null && changePct !== null && (
                <span>
                  <span className="lg-chg-abs">
                    {change >= 0 ? "+" : ""}
                    {formatPrice(change)}{" "}
                  </span>
                  ({change >= 0 ? "+" : ""}
                  {changePct.toFixed(2)}%)
                </span>
              )}
              {cell.showVolume && bar.volume > 0 && (
                <span className="tx-legend-vol"><em>Vol</em>{formatCompact(bar.volume)}</span>
              )}
            </span>
          )}
        </div>
        {mainRows.map(renderRow)}
        {compareSymbol && <CompareRow symbol={compareSymbol} own={cell.symbol} legend={legend} onRemove={() => updateCell(index, { compare: null })} />}
        {conesOn && cone.status === "ready" && (
          <div className="tx-legend-row tx-em-legend" data-testid="cone-legend" data-cones={cone.labels.length} title={[`Options-implied 1σ move to each expiry from the ${cone.optionDate} option summary (2σ dashed): S × IV × √(calendar days / 365).`, ...cone.notes].join("\n")}>
            <span className="tx-legend-name">Expected move</span>
            {cone.labels.map((label) => (
              <span key={label.expiry} className="tx-legend-value" style={{ color: CHART_THEMES[scheme].cone }}>
                {label.text}
              </span>
            ))}
            <span className="tx-legend-dim">· options of {cone.optionDate}</span>
          </div>
        )}
      </div>

      {legend && resultsView && <ResultsMoveCard ref={cardRef} view={resultsView} top={cardTop} left={legend.plotWidth - 8} />}

      {legend?.panes.slice(1).map((pane) => {
        const indicator = cell.indicators.find((candidate) => candidate.id === pane.id);
        if (!indicator) return null;
        return (
          <div key={pane.id} className="tx-legend tx-legend-sub" style={{ top: pane.top + 4 }}>
            {renderRow(indicator)}
          </div>
        );
      })}

      {status.loading && (
        <div className="tx-cell-overlay">
          <span className="tx-spinner" />
        </div>
      )}
      {status.error && (
        <div className="tx-cell-overlay">
          <div className="tx-cell-error">{status.error}</div>
        </div>
      )}
      {Boolean(status.asOfNotes?.length) && !status.loading && (
        <div className="tx-tm-chart-note" title={status.asOfNotes!.join("\n")}>
          {status.asOfNotes![0]}
        </div>
      )}
      {status.source === "sample" && !status.loading && (
        <div className="tx-sample-badge" title={status.reason ?? undefined}>
          Sample data · connect a Market Data Hub for real prices
        </div>
      )}
      {legend?.scrolledAway && (
        <button
          type="button"
          className="tx-realtime-btn"
          style={{ left: legend.plotWidth - 40 }}
          title="Scroll to the latest bar"
          onClick={() => engineRef.current?.scrollToRealtime()}
        >
          <Icons.realtime size={14} />
        </button>
      )}

      {editingConfig && (
        <IndicatorSettings
          config={editingConfig}
          onClose={() => setEditing(null)}
          onApply={(patch) => updateIndicator(index, editingConfig.id, patch)}
        />
      )}
    </div>
  );
}

/** The compare symbol's colour on the dark canvas (pink: no default drawing or indicator uses it; the light theme darkens it). */
const COMPARE_COLOR = "#ec4899";

const signedPct = (value: number | null) => (value === null ? "—" : `${value >= 0 ? "+" : ""}${value.toFixed(2)}%`);

/** The compare overlay's legend row: both returns since the first bar in view, and a remove button. */
function CompareRow({ symbol, own, legend, onRemove }: { symbol: string; own: string; legend: LegendState | null; onRemove: () => void }) {
  const compare = legend?.compare?.symbol === symbol ? legend.compare : null;
  return (
    <div className="tx-legend-row" tabIndex={0} data-testid="compare-legend" title={`${symbol} rebased to this chart at the first bar in view: the gap between the lines is the difference in % return`}>
      <span className="tx-legend-name">vs {symbol}</span>
      <span className="tx-legend-value" style={{ color: compare?.color ?? COMPARE_COLOR }}>
        {signedPct(compare?.pct ?? null)}
      </span>
      {compare && compare.mainPct !== null && (
        <span className="tx-legend-value tx-legend-dim">
          {own} {signedPct(compare.mainPct)}
        </span>
      )}
      <span className="tx-legend-actions">
        <button type="button" onClick={onRemove} title="Remove compare" aria-label={`Remove compare ${symbol}`}>
          <Icons.x size={14} />
        </button>
      </span>
    </div>
  );
}

function LegendRow({
  indicator,
  values,
  onToggle,
  onSettings,
  onRemove,
  onGuide,
}: {
  indicator: IndicatorConfig;
  values: Array<{ label: string; color: string; value: number | null }>;
  onToggle: () => void;
  onSettings: () => void;
  onRemove: () => void;
  onGuide?: () => void;
}) {
  return (
    // Focusable so a tap on a touch screen reveals the row's buttons (there's no hover there).
    <div className={`tx-legend-row ${indicator.hidden ? "is-hidden" : ""}`} tabIndex={0}>
      <span className="tx-legend-name">{indicatorTitle(indicator)}</span>
      {!indicator.hidden &&
        values.map((entry) => (
          <span key={entry.label} className="tx-legend-value" style={{ color: entry.color }}>
            {entry.value === null ? "—" : formatValue(entry.value)}
          </span>
        ))}
      {onGuide && (
        <button type="button" className="tx-legend-learn" onClick={onGuide} title="How to read this indicator">
          Learn
        </button>
      )}
      <span className="tx-legend-actions">
        <button type="button" onClick={onToggle} title={indicator.hidden ? "Show" : "Hide"}>
          {indicator.hidden ? <Icons.eyeOff size={14} /> : <Icons.eye size={14} />}
        </button>
        <button type="button" onClick={onSettings} title="Settings">
          <Icons.gear size={14} />
        </button>
        <button type="button" onClick={onRemove} title="Remove">
          <Icons.x size={14} />
        </button>
      </span>
    </div>
  );
}
