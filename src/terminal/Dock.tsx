"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { getState, openSidePanel, updateScreener, useTerminal, type SidePanel } from "./store";
import { IconButton, Tabs, cx } from "./kit";
import { DOCK_TABS, IDEA_VIEWS, badgeText, tabOf, type DockTab, type DockView } from "./shellModel";
import "./shell.css";
import { useScreenerFeed } from "@/client/screenerFeed";
import { stepIdea } from "./ideaActions";
import { Icons } from "./icons";
import { useHighLowFeed } from "@/client/highLowFeed";
import { istParts } from "@/core/market/session";
import { usePlanFeed } from "@/client/planFeed";
import { useDailyPlan } from "./usePlan";
import { useTimeMachine } from "@/client/timeMachine";
import { usePaperFeed } from "@/client/paperFeed";
import { useAlerts } from "@/client/alertsFeed";

/** The dock's three tabs: icon and tooltip. */
const TAB_META: Record<DockTab, { icon: keyof typeof Icons; title: string }> = {
  trade: { icon: "ticket", title: "Trade: today's plan ideas, your open positions, the intraday Flow board and your journal" },
  scan: { icon: "screener", title: "Scan: every screen's setups, Compare a list, and stocks at a new day high or low" },
  research: { icon: "patterns", title: "Research: the long-term Value screen, the Backtester and the Signal Lab" },
};

/**
 * Each sub-view: its name in the dock, and how ⌘K finds it (the old tab's name
 * among the keywords, so "plan", "explore" or "flow" still find it).
 */
export const DOCK_VIEWS: Record<DockView, { label: string; icon: keyof typeof Icons; keywords: string }> = {
  plan: { label: "Today", icon: "target", keywords: "plan ideas setups take lots coach" },
  positions: { label: "Positions", icon: "ticket", keywords: "open trades paper replay holdings" },
  flow: { label: "Intraday", icon: "trending", keywords: "flow board strongest weakest" },
  journal: { label: "Journal", icon: "list", keywords: "closed trades coach review" },
  screener: { label: "Setups", icon: "screener", keywords: "explore screener ideas btst swing" },
  compare: { label: "Compare", icon: "list", keywords: "rank score list" },
  highlow: { label: "Day high/low", icon: "chevronUp", keywords: "breakout new high low hi lo" },
  value: { label: "Value", icon: "star", keywords: "fundamentals long term portfolio" },
  backtest: { label: "Backtest", icon: "patterns", keywords: "equity drawdown" },
  lab: { label: "Lab", icon: "indicators", keywords: "signal research quintile" },
};

/** Research sub-views (and the Flow board) open maximized: they want the room. */
const OPENS_MAXIMIZED: readonly DockView[] = ["backtest", "lab", "value", "flow"];

/** Open a sub-view (and maximize the panel for those that want the room). */
export function openDockView(view: DockView) {
  const { open, view: current } = getState().screener;
  if (open && current === view) return;
  updateScreener({ open: true, view, ...(OPENS_MAXIMIZED.includes(view) ? { maximized: true } : {}) });
}

/** A dock tab's button: open it on its last sub-view, or close the panel when it is already open. */
export function toggleDockTab(tab: DockTab) {
  const { open, view, lastViews } = getState().screener;
  if (open && tabOf(view) === tab) updateScreener({ open: false, maximized: false });
  else openDockView(lastViews[tab]);
}

/** The counts behind the dock's badges and sub-tab counts (one place, so they agree). */
function useDockCounts() {
  const open = useTerminal((state) => state.screener.open);
  const view = useTerminal((state) => state.screener.view);
  const listSize = useTerminal((state) => state.watchlist.length);
  const hlTotals = useHighLowFeed((feed) => feed.totals);
  const hlLive = useHighLowFeed((feed) => feed.status === "live");
  const ideas = useScreenerFeed((feed) => feed.ideas.size);
  const scanError = useScreenerFeed((feed) => feed.data?.status === "error");
  const plan = useDailyPlan();
  const planned = plan?.ideas.filter((idea) => idea.size.status === "ok").length ?? 0;
  const replaying = useTimeMachine((state) => state.asOf !== null);
  const paperOpen = usePaperFeed((feed) => (feed.data ? feed.data.summary.open + feed.data.summary.pending : 0));
  const liveOpen = usePlanFeed((feed) => (feed.trades?.trades ?? []).filter((trade) => trade.status === "open").length);
  const urgent = usePlanFeed((feed) => Object.values(feed.trades?.tracks ?? {}).filter((track) => track.urgent).length);
  // In a replay, Positions shows the replay's paper trades.
  const positions = replaying ? paperOpen : liveOpen;
  const views: Partial<Record<DockView, number | null>> = {
    plan: planned || null,
    positions: positions || null,
    screener: ideas || null,
    compare: listSize,
    highlow: hlTotals.highs + hlTotals.lows || null,
  };
  return { open, view, views, planned, positions, replaying, urgent, ideas, scanError, hlLive: hlLive && open && view === "highlow" };
}

/**
 * The bottom dock (#159), always visible under the charts: three tabs, Trade,
 * Scan and Research, each with one badge ("2 open · 5 ideas"); while one is
 * open, its sub-views follow as kit Tabs with counts; then the previous / next
 * idea arrows (while a list of ideas is open or the chart is on one), maximize
 * and collapse. A tab reopens on its last sub-view, and ⌘K jumps to any of them.
 * When the row doesn't fit (a phone, an iPad, a small laptop with the sidebar
 * open), the sub-views take a row of their own above the tabs; the strips
 * scroll sideways inside themselves, so the dock never widens the page (#139).
 */
export function BottomDock() {
  const maximized = useTerminal((state) => state.screener.maximized);
  const symbol = useTerminal((state) => state.cells[state.activeCell].symbol);
  const counts = useDockCounts();
  const { open, view } = counts;
  const ideas = counts.ideas;
  const onIdea = useScreenerFeed((feed) => feed.ideas.has(symbol));
  const tabsRef = useRef<HTMLDivElement>(null);
  const dockRef = useRef<HTMLDivElement>(null);
  const stacked = useStacked(dockRef, open, view);
  const activeTab = tabOf(view);
  // The arrows step through the screener's ideas: shown while a list of them is open, or the chart is on one.
  const stepping = ideas > 0 && ((open && IDEA_VIEWS.includes(view)) || onIdea);

  // Keep the open tab in view in the scrolling strip (a phone, a count arriving).
  useEffect(() => {
    const strip = tabsRef.current;
    if (!strip) return;
    const reveal = () => {
      const tab = strip.querySelector<HTMLElement>(".tx-dock-tab.is-active");
      if (!tab) return;
      const box = strip.getBoundingClientRect();
      const at = tab.getBoundingClientRect();
      // Only this strip scrolls: scrollIntoView would also scroll the page (#139).
      if (at.left < box.left || at.right > box.right) strip.scrollBy({ left: at.left - box.left - (box.width - at.width) / 2 });
    };
    reveal();
    const observer = new ResizeObserver(reveal);
    observer.observe(strip);
    for (const tab of strip.querySelectorAll(".tx-dock-tab")) observer.observe(tab);
    return () => observer.disconnect();
  }, [open, view]);

  /** The one badge after a tab's name. */
  const badge = (tab: DockTab) => {
    if (tab === "trade") {
      const text = badgeText([
        [counts.positions, counts.replaying ? "paper" : "open"],
        [counts.planned, counts.planned === 1 ? "idea" : "ideas"],
      ]);
      return (
        <>
          {text && <span className="tx-dock-badge">{text}</span>}
          {counts.urgent > 0 && <span className="tx-dock-dot is-error" title={`${counts.urgent} open trade${counts.urgent === 1 ? " needs" : "s need"} action today`} />}
        </>
      );
    }
    if (tab === "scan")
      return (
        <>
          {counts.ideas > 0 && <span className="tx-dock-badge">{badgeText([[counts.ideas, counts.ideas === 1 ? "setup" : "setups"]])}</span>}
          {counts.scanError && <span className="tx-dock-dot is-error" title="No data" />}
          {counts.hlLive && <span className="tx-hl-live" title="Day high/low: scanning live" />}
        </>
      );
    return null;
  };

  const group = DOCK_TABS.find((tab) => tab.id === activeTab)!;
  const subItems = group.views.map((item) => ({ value: item, label: DOCK_VIEWS[item].label, count: counts.views[item] }));

  return (
    <div ref={dockRef} className={cx("tx-dock", open && "has-sub", stacked && "is-stacked")}>
      <div className="tx-dock-tabs" ref={tabsRef} role="group" aria-label="Dock">
        {DOCK_TABS.map((tab) => {
          const meta = TAB_META[tab.id];
          const Icon = Icons[meta.icon] as (props: { size?: number }) => React.ReactElement;
          const active = open && activeTab === tab.id;
          return (
            <button
              type="button"
              key={tab.id}
              className={cx("tx-dock-tab", active && "is-active")}
              aria-pressed={active}
              onClick={() => toggleDockTab(tab.id)}
              title={meta.title}
            >
              <span className="tx-dock-icon" aria-hidden="true">
                <Icon size={14} />
              </span>
              <span className="tx-dock-label">{tab.label}</span>
              {badge(tab.id)}
            </button>
          );
        })}
      </div>
      {open && (
        <>
          <span className="tx-dock-divider" aria-hidden="true" />
          <Tabs
            id={DOCK_PANEL_ID}
            label={`${group.label} views`}
            className="tx-dock-sub"
            items={subItems}
            value={view}
            onChange={(next) => openDockView(next)}
          />
        </>
      )}
      <span className="tx-tb-spacer" />
      {stepping && (
        <span className="tx-dock-steps" role="group" aria-label="Ideas">
          <IconButton size="sm" label="Previous idea" title="Previous idea ( [ )" aria-keyshortcuts="[" icon={<Icons.chevronUp size={15} style={{ transform: "rotate(-90deg)" }} />} onClick={() => stepIdea(-1)} />
          <IconButton size="sm" label="Next idea" title="Next idea ( ] )" aria-keyshortcuts="]" icon={<Icons.chevronUp size={15} style={{ transform: "rotate(90deg)" }} />} onClick={() => stepIdea(1)} />
          <span className="tx-dock-sep" />
        </span>
      )}
      {open && (
        <button
          type="button"
          className="tx-dock-btn tx-dock-max"
          title={maximized ? "Restore panel" : "Maximize panel"}
          aria-label={maximized ? "Restore panel" : "Maximize panel"}
          onClick={() => updateScreener({ maximized: !maximized })}
        >
          {maximized ? <Icons.minimize size={15} /> : <Icons.maximize size={15} />}
        </button>
      )}
      <button
        type="button"
        className="tx-dock-btn"
        title={open ? "Collapse panel" : "Open panel"}
        aria-label={open ? "Collapse panel" : "Open panel"}
        onClick={() => updateScreener({ open: !open, maximized: false })}
      >
        {open ? <Icons.chevronDown size={16} /> : <Icons.chevronUp size={16} />}
      </button>
    </div>
  );
}

/**
 * Whether the dock's row is too narrow for the tabs, the sub-views and the buttons together.
 * Measured from their own widths (not the strips', which shrink), so stacking doesn't undo itself.
 */
function useStacked(ref: React.RefObject<HTMLDivElement | null>, open: boolean, view: DockView): boolean {
  const [stacked, setStacked] = useState(false);
  useLayoutEffect(() => {
    const dock = ref.current;
    if (!dock || !open) {
      setStacked(false);
      return;
    }
    const width = (el: Element) => (el as HTMLElement).offsetWidth;
    const measure = () => {
      const sub = dock.querySelector(":scope > .tx-dock-sub");
      if (!sub) return;
      const tabs = [...sub.children].reduce((sum, tab) => sum + width(tab), 0);
      const rest = [...dock.children].filter((el) => el !== sub && !el.matches(".tx-tb-spacer, .tx-dock-divider")).reduce((sum, el) => sum + width(el), 0);
      // + the divider, the gaps and the dock's padding.
      setStacked(tabs + rest + 40 > dock.clientWidth);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(dock);
    for (const el of dock.querySelectorAll(".tx-dock-tab, .tx-dock-sub > *")) observer.observe(el);
    return () => observer.disconnect();
  }, [ref, open, view]);
  return stacked;
}

/** The kit Tabs' id for the dock's sub-views; the open panel carries `${id}-panel` (Terminal.tsx). */
export const DOCK_PANEL_ID = "tx-dock-view";

/**
 * The right rail's five side panels (#159), in order. Market holds movers,
 * sectors and the results calendar as sub-tabs; Setup is the charted stock's
 * setup card and its day. Also the command palette's "Panels".
 */
export const PANELS: Array<{ id: SidePanel; label: string; title: string; icon: keyof typeof Icons; keywords: string }> = [
  { id: "watchlist", label: "Watchlist", title: "Watchlists", icon: "list", keywords: "lists symbols" },
  { id: "market", label: "Market", title: "Market: movers, sectors and the results calendar", icon: "trending", keywords: "movers gainers losers sectors breadth results earnings" },
  { id: "options", label: "Options", title: "Options: implied volatility, skew, put–call ratio, max pain and the move the straddle prices (NSE F&O archive)", icon: "options", keywords: "iv implied volatility pcr max pain straddle" },
  { id: "alerts", label: "Alerts", title: "Alerts: price levels, % moves, plan and trade alerts (checked on the server)", icon: "bell", keywords: "price level notify telegram push" },
  { id: "setup", label: "Setup", title: "Setup: the charted stock's trade setup and its day", icon: "target", keywords: "details trade setup order ticket day range" },
];

/** How many of your stocks (the open list and the screener's ideas) report results within three days. */
export function useResultsSoon(): number {
  const watchlist = useTerminal((state) => state.watchlist);
  const events = useScreenerFeed((feed) => feed.results?.events);
  const ideaMap = useScreenerFeed((feed) => feed.ideas);
  return useMemo(() => {
    if (!events?.length) return 0;
    const mine = new Set([...watchlist, ...ideaMap.keys()]);
    const today = istParts().day;
    return new Set(events.filter((event) => mine.has(event.symbol) && event.date >= today && event.date <= today + 3 * 86_400_000).map((event) => event.symbol)).size;
  }, [events, watchlist, ideaMap]);
}

/** Narrow icon strip on the far right: the five side panels. (The bottom panel: the dock under the charts.) */
export function WidgetBar() {
  const open = useTerminal((state) => state.watchlistOpen);
  const panel = useTerminal((state) => state.sidePanel);
  const symbol = useTerminal((state) => state.cells[state.activeCell].symbol);
  const setups = useScreenerFeed((feed) => feed.ideas.get(symbol)?.hits.length ?? 0);
  const alertRules = useAlerts((state) => state.rules);
  const armedAlerts = useMemo(() => alertRules.filter((rule) => rule.kind === "move" || rule.triggeredAt === null).length, [alertRules]);
  const firedAlerts = useAlerts((state) => state.firedLastDay);
  const resultsSoon = useResultsSoon();

  return (
    <nav className="tx-widgetbar" aria-label="Side panels">
      {PANELS.map((entry) => {
        const Icon = Icons[entry.icon] as (props: { size?: number }) => React.ReactElement;
        return (
          <button
            type="button"
            key={entry.id}
            className={`tx-widget-btn ${open && panel === entry.id ? "is-active" : ""}`}
            title={entry.title}
            aria-label={`${entry.label} panel`}
            aria-pressed={open && panel === entry.id}
            onClick={() => openSidePanel(entry.id)}
          >
            <Icon size={19} />
            {entry.id === "alerts" && (firedAlerts > 0 || armedAlerts > 0) && (
              <span className={`tx-widget-badge ${firedAlerts ? "is-fired" : "is-muted"}`} title={`${armedAlerts} armed · ${firedAlerts} fired today`}>
                {firedAlerts || armedAlerts}
              </span>
            )}
            {entry.id === "market" && resultsSoon > 0 && (
              <span className="tx-widget-badge is-muted" title={`${resultsSoon} of your stocks report results within 3 days`}>
                {resultsSoon > 99 ? "99+" : resultsSoon}
              </span>
            )}
            {entry.id === "setup" && setups > 0 && (
              <span className="tx-widget-badge" title={`${symbol}: ${setups} setup${setups === 1 ? "" : "s"} today`}>
                {setups}
              </span>
            )}
          </button>
        );
      })}
    </nav>
  );
}
