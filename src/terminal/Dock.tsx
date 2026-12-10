"use client";

import { useEffect, useMemo, useRef } from "react";
import { getState, openSidePanel, updateScreener, useTerminal, type SidePanel } from "./store";
import { IconButton } from "./kit";
import { DOCK_GROUPS, IDEA_VIEWS, type DockView } from "./shellModel";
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

/** Each dock tab: its name, short name on a phone, icon and tooltip. Also the command palette's "Tabs". */
export const DOCK_TABS: Record<DockView, { label: string; short?: string; icon: keyof typeof Icons; title: string; keywords?: string }> = {
  plan: { label: "Plan", icon: "target", title: "Today's trade plan: which setups to take, how many lots, and what to do with your open trades", keywords: "trades journal coach" },
  paper: { label: "Paper", icon: "ticket", title: "Paper trades in this Time Machine replay, graded as of the day shown", keywords: "replay trades" },
  screener: { label: "Explore", icon: "screener", title: "Explore every screen's matches: BTST, swing and 15–30 day setups", keywords: "screener ideas setups btst swing" },
  compare: { label: "Compare", icon: "list", title: "Score and rank the stocks in a list to pick the best one", keywords: "rank score" },
  flow: { label: "Flow", icon: "trending", title: "Intraday Flow: the strongest and weakest F&O stocks right now", keywords: "intraday board" },
  highlow: { label: "Day High/Low", short: "Hi/Lo", icon: "chevronUp", title: "F&O stocks making a new day high or low, in cash or futures. Scans only while this panel is open, to save API calls.", keywords: "breakout new high low" },
  backtest: { label: "Backtest", icon: "patterns", title: "Backtest the screens as one account: equity curve, drawdown, costs, in- vs out-of-sample", keywords: "equity drawdown" },
  lab: { label: "Lab", icon: "indicators", title: "Signal Lab: test any signal or screen — quintile returns, long–short spread with Newey–West t-stats, regimes, decay and turnover, net of futures costs", keywords: "signal research quintile" },
  value: { label: "Value", icon: "star", title: "Value: a full-market long-term shortlist of cheap, good businesses, with a model portfolio and an entry plan", keywords: "fundamentals long term portfolio" },
};

/** Research tabs open maximized: they want the room. */
const OPENS_MAXIMIZED: readonly DockView[] = ["backtest", "lab", "value", "flow"];

/** Open a dock tab (or close the panel when that tab is already open, as a click on it does). */
export function toggleDockView(view: DockView) {
  const { open, view: current } = getState().screener;
  updateScreener(open && current === view ? { open: false, maximized: false } : { open: true, view, ...(OPENS_MAXIMIZED.includes(view) ? { maximized: true } : {}) });
}

/** Open a dock tab, leaving it open if it already is (the command palette). */
export function openDockView(view: DockView) {
  const { open, view: current } = getState().screener;
  if (!open || current !== view) toggleDockView(view);
}

/**
 * Bottom panel strip, always visible under the charts (like a trading
 * platform's bottom panel): its tabs in two groups, Trade and Research, with a
 * divider (#146); the previous / next idea arrows while a list of ideas is open;
 * maximize and collapse. The tabs scroll sideways inside their own strip when
 * they don't fit (phones, iPad portrait), where they show an icon and a short
 * name, so the collapse button stays in reach and the strip never widens the
 * page (#139).
 */
export function BottomDock() {
  const open = useTerminal((state) => state.screener.open);
  const maximized = useTerminal((state) => state.screener.maximized);
  const view = useTerminal((state) => state.screener.view);
  const listSize = useTerminal((state) => state.watchlist.length);
  const symbol = useTerminal((state) => state.cells[state.activeCell].symbol);
  const hlTotals = useHighLowFeed((feed) => feed.totals);
  const hlStatus = useHighLowFeed((feed) => feed.status);
  const ideas = useScreenerFeed((feed) => feed.ideas.size);
  const onIdea = useScreenerFeed((feed) => feed.ideas.has(symbol));
  const status = useScreenerFeed((feed) => feed.data?.status);
  const plan = useDailyPlan();
  const planned = plan?.ideas.filter((idea) => idea.size.status === "ok").length ?? 0;
  const pastDay = useTimeMachine((state) => state.asOf !== null);
  const paperOpen = usePaperFeed((feed) => (feed.data ? feed.data.summary.open + feed.data.summary.pending : 0));
  const urgent = usePlanFeed((feed) => Object.values(feed.trades?.tracks ?? {}).filter((track) => track.urgent).length);
  const tabsRef = useRef<HTMLDivElement>(null);
  // The arrows step through the screener's ideas: shown while a list of them is open, or the chart is on one.
  const stepping = ideas > 0 && ((open && IDEA_VIEWS.includes(view)) || onIdea);

  // Keep the open tab in view in the scrolling strip: when it opens (also from elsewhere), when
  // the strip narrows (the idea arrows appear, the phone turns) and when a tab before it widens
  // (a count arrives).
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

  /** What follows a tab's name: counts, dots. */
  const extra = (tab: DockView) => {
    switch (tab) {
      case "plan":
        return (
          <>
            {planned > 0 && <span className="tx-dock-count">{planned}</span>}
            {urgent > 0 && <span className="tx-dock-dot is-error" title={`${urgent} open trade${urgent === 1 ? " needs" : "s need"} action today`} />}
          </>
        );
      case "paper":
        return paperOpen > 0 && <span className="tx-dock-count">{paperOpen}</span>;
      case "screener":
        return (
          <>
            {ideas > 0 && <span className="tx-dock-count">{ideas}</span>}
            {status === "error" && <span className="tx-dock-dot is-error" title="No data" />}
          </>
        );
      case "compare":
        return <span className="tx-dock-count is-muted">{listSize}</span>;
      case "highlow":
        return (
          <>
            {hlStatus === "live" && open && view === "highlow" && <span className="tx-hl-live" aria-hidden />}
            <span className="tx-dock-hl">
              <span className="is-up">▲{hlTotals.highs}</span>
              <span className="is-down">▼{hlTotals.lows}</span>
            </span>
          </>
        );
      default:
        return null;
    }
  };

  return (
    <div className="tx-dock">
      <div className="tx-dock-tabs" ref={tabsRef}>
        {DOCK_GROUPS.map((group, index) => (
          <div key={group.id} className="tx-dock-group" role="group" aria-label={group.label}>
            {index > 0 && <span className="tx-dock-divider" aria-hidden="true" />}
            {group.views
              .filter((tab) => tab !== "paper" || pastDay || view === "paper")
              .map((tab) => {
                const meta = DOCK_TABS[tab];
                const Icon = Icons[meta.icon] as (props: { size?: number }) => React.ReactElement;
                const active = open && view === tab;
                return (
                  <button
                    type="button"
                    key={tab}
                    className={`tx-dock-tab ${active ? "is-active" : ""}`}
                    aria-pressed={active}
                    onClick={() => toggleDockView(tab)}
                    title={meta.title}
                    data-testid={tab === "paper" ? "dock-paper" : undefined}
                  >
                    {/* The full name first: tests and screen readers read it; a phone shows the icon and short name. */}
                    <span className={meta.short ? "tx-dock-label has-short" : "tx-dock-label"}>{meta.label}</span>
                    {meta.short && (
                      <span className="tx-dock-short" aria-hidden="true">
                        {meta.short}
                      </span>
                    )}
                    <span className="tx-dock-icon" aria-hidden="true">
                      <Icon size={14} />
                    </span>
                    {extra(tab)}
                  </button>
                );
              })}
          </div>
        ))}
      </div>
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

export const PANELS: Array<{ id: SidePanel; title: string; icon: keyof typeof Icons }> = [
  { id: "watchlist", title: "Watchlists, details and trade setup", icon: "list" },
  { id: "movers", title: "Market movers: gainers, losers, volume, 52-week highs", icon: "trending" },
  { id: "sectors", title: "Sector performance and breadth", icon: "sectors" },
  { id: "results", title: "Results calendar (NSE)", icon: "calendar" },
  { id: "options", title: "Options: implied volatility, skew, put–call ratio, max pain and the move the straddle prices (NSE F&O archive)", icon: "options" },
  { id: "alerts", title: "Alerts: price levels, % moves, plan and trade alerts (checked on the server)", icon: "bell" },
];

/** Narrow icon strip on the far right: side panels and the bottom panel. (Next / previous idea: the dock's arrows, [ ] and ⌘K.) */
export function WidgetBar() {
  const open = useTerminal((state) => state.watchlistOpen);
  const panel = useTerminal((state) => state.sidePanel);
  const screenerOpen = useTerminal((state) => state.screener.open);
  const ideas = useScreenerFeed((feed) => feed.ideas.size);
  const watchlist = useTerminal((state) => state.watchlist);
  const events = useScreenerFeed((feed) => feed.results?.events);
  const ideaMap = useScreenerFeed((feed) => feed.ideas);
  const alertRules = useAlerts((state) => state.rules);
  const armedAlerts = useMemo(() => alertRules.filter((rule) => rule.kind === "move" || rule.triggeredAt === null).length, [alertRules]);
  const firedAlerts = useAlerts((state) => state.firedLastDay);
  // Only stocks you'd act on — the open list and current screener ideas — not the whole market.
  const resultsSoon = useMemo(() => {
    if (!events?.length) return 0;
    const mine = new Set([...watchlist, ...ideaMap.keys()]);
    const today = istParts().day;
    return new Set(events.filter((event) => mine.has(event.symbol) && event.date >= today && event.date <= today + 3 * 86_400_000).map((event) => event.symbol)).size;
  }, [events, watchlist, ideaMap]);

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
            aria-pressed={open && panel === entry.id}
            onClick={() => openSidePanel(entry.id)}
          >
            <Icon size={19} />
            {entry.id === "alerts" && (firedAlerts > 0 || armedAlerts > 0) && (
              <span className={`tx-widget-badge ${firedAlerts ? "is-fired" : "is-muted"}`} title={`${armedAlerts} armed · ${firedAlerts} fired today`}>
                {firedAlerts || armedAlerts}
              </span>
            )}
            {entry.id === "results" && resultsSoon > 0 && (
              <span className="tx-widget-badge is-muted" title={`${resultsSoon} of your stocks report results within 3 days`}>
                {resultsSoon > 99 ? "99+" : resultsSoon}
              </span>
            )}
          </button>
        );
      })}
      <span className="tx-widget-sep" />
      <button
        type="button"
        className={`tx-widget-btn ${screenerOpen ? "is-active" : ""}`}
        title="Stock screener"
        onClick={() => updateScreener({ open: !screenerOpen, maximized: false })}
      >
        <Icons.screener size={19} />
        {ideas > 0 && <span className="tx-widget-badge">{ideas > 99 ? "99+" : ideas}</span>}
      </button>
    </nav>
  );
}
