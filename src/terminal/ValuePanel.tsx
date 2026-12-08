"use client";

import "./value.css";
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import type { ValueScreenResponse } from "@/contracts/api";
import type { ValueList } from "@/core/value/types";
import { useValueScreen } from "@/client/valueFeed";
import { useTimeMachine } from "@/client/timeMachine";
import { ValueCompare } from "./ValueCompare";
import { ValueDips } from "./ValueDips";
import { ValueDrawer } from "./ValueDrawer";
import { ValueMap } from "./ValueMap";
import { ValueOverview, type OverviewTarget } from "./ValueOverview";
import { ValuePlan } from "./ValuePlan";
import { ValueExplore, ValueMarket, ValueShortlists, indexRows, presetExplore, presetList } from "./ValueTabs";
import { ValueThemes } from "./ValueThemes";
import type { OpenStock } from "./ValueTable";
import { Icons } from "./icons";
import { updateScreener, useTerminal } from "./store";
import { togglePin } from "./valueInsights";
import { dayLabel, type ExploreFilters } from "./valueModel";

// The Value panel (issue #105): a full-market, long-term value + quality
// shortlist with a model portfolio and an entry plan, in the bottom dock.
// Tabs: Overview (today's best ideas and the market's temperature), Plan,
// Shortlists, Dips (good businesses pulled back to a support, issue #113),
// Explore (every scored company), Map (value vs quality, and
// sectors), Themes, Market (index valuations and factor returns) and Compare
// (up to four pinned stocks). A stock opens a side panel with its profile,
// statement history and the way onto the chart. The tabs follow the ARIA tabs
// pattern (←/→/Home/End). Data: /api/value and /api/value/company through
// src/client/valueFeed.ts (Time Machine-aware). The engine is src/core/value;
// see docs/value-screen.md.

type Tab = "overview" | "plan" | "lists" | "dips" | "explore" | "map" | "themes" | "market" | "compare";
const TABS: Array<{ id: Tab; label: string; title: string }> = [
  { id: "overview", label: "Overview", title: "Today's best ideas, the market's temperature and the shortlists at a glance" },
  { id: "plan", label: "Plan", title: "A model portfolio for your capital and risk profile, with an entry plan" },
  { id: "lists", label: "Shortlists", title: "Large caps, mid & small caps, financials, quality on sale, cyclicals" },
  { id: "dips", label: "Dips", title: "Good businesses pulled back to a support level (read the evidence first)" },
  { id: "explore", label: "Explore", title: "Every scored company: search, filter, sort" },
  { id: "map", label: "Map", title: "Value score against quality score for every company, and each sector's medians" },
  { id: "themes", label: "Themes", title: "Investment themes: how cheap each is and its best names" },
  { id: "market", label: "Market", title: "Index valuations against their own 10 years, and which styles paid" },
  { id: "compare", label: "Compare", title: "Up to four pinned stocks side by side" },
];

/** The tab, the open stock and the pinned stocks survive switching dock tabs. */
const kept: { tab: Tab; symbol: string | null; pinned: string[] } = { tab: "overview", symbol: null, pinned: [] };
const remember = (patch: Partial<typeof kept>) => Object.assign(kept, patch);

export function ValuePanel() {
  const height = useTerminal((state) => state.screener.height);
  const maximized = useTerminal((state) => state.screener.maximized);
  const pastDay = useTimeMachine((state) => state.asOf !== null);
  const { data, loading, retry } = useValueScreen();
  const [tab, setTabState] = useState<Tab>(kept.tab);
  const [symbol, setSymbol] = useState<string | null>(kept.symbol);
  const [pinned, setPinned] = useState<string[]>(kept.pinned);
  const [focusDrawer, setFocusDrawer] = useState(true);
  const returnFocus = useRef<HTMLElement | null>(null);
  const mainRef = useRef<HTMLDivElement>(null);
  const tabsRef = useRef<HTMLElement>(null);

  const screen = data?.status === "ready" ? data.screen : null;
  const rows = useMemo(() => (screen ? indexRows(screen.rows) : new Map()), [screen]);
  const row = symbol ? rows.get(symbol) : undefined;

  const setTab = useCallback((next: Tab) => {
    remember({ tab: next });
    setTabState(next);
    mainRef.current?.scrollTo({ top: 0 });
  }, []);
  const open = useCallback<OpenStock>((next, options) => {
    const active = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    // Focus inside the drawer (a peer) goes back to whatever opened the drawer first.
    if (!active?.closest(".tx-val-drawer")) returnFocus.current = active;
    remember({ symbol: next });
    setFocusDrawer(!options?.keepFocus);
    setSymbol(next);
  }, []);
  const pin = useCallback((next: string) => {
    setPinned((current) => {
      const updated = togglePin(current, next);
      remember({ pinned: updated });
      return updated;
    });
  }, []);
  const exploreSector = useCallback((sector: string) => {
    presetExplore({ sector });
    setTab("explore");
  }, [setTab]);
  const exploreTheme = useCallback((theme: string) => {
    presetExplore({ theme });
    setTab("explore");
  }, [setTab]);
  const exploreDip = useCallback((dip: ExploreFilters["dip"]) => {
    presetExplore({ dip });
    setTab("explore");
  }, [setTab]);
  const showList = useCallback((list: ValueList) => {
    presetList(list);
    setTab("lists");
  }, [setTab]);

  // ARIA tabs: arrows move between tabs and select them (the panel below is the tab's content).
  const onTabKey = (event: ReactKeyboardEvent<HTMLElement>) => {
    const at = TABS.findIndex((entry) => entry.id === tab);
    const next =
      event.key === "ArrowRight" ? (at + 1) % TABS.length : event.key === "ArrowLeft" ? (at - 1 + TABS.length) % TABS.length : event.key === "Home" ? 0 : event.key === "End" ? TABS.length - 1 : -1;
    if (next < 0) return;
    event.preventDefault();
    setTab(TABS[next].id);
    requestAnimationFrame(() => tabsRef.current?.querySelector<HTMLButtonElement>(`[data-tab="${TABS[next].id}"]`)?.focus());
  };
  const close = useCallback(() => {
    remember({ symbol: null });
    setSymbol(null);
    const target = returnFocus.current;
    requestAnimationFrame(() => target?.isConnected && target.focus({ preventScroll: true }));
  }, []);

  // Escape closes the stock panel (unless a dialog on top of the terminal has it).
  useEffect(() => {
    if (!symbol) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || document.querySelector(".tx-modal-backdrop")) return;
      event.stopPropagation();
      close();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [symbol, close]);

  const syncing = data?.status === "syncing" ? data : null;

  return (
    <section className="tx-scr tx-val" style={{ height: maximized ? undefined : `min(${height}px, 42vh)` }} data-testid="value-panel">
      <header className="tx-scr-head tx-val-head">
        <span className="tx-bt-title">Value</span>
        <nav className="tx-scr-tabs" role="tablist" aria-label="Value screen" ref={tabsRef} onKeyDown={onTabKey}>
          {TABS.map((entry) => (
            <button
              key={entry.id}
              type="button"
              role="tab"
              id={`tx-val-tab-${entry.id}`}
              data-tab={entry.id}
              aria-selected={tab === entry.id}
              aria-controls="tx-val-tabpanel"
              tabIndex={tab === entry.id ? 0 : -1}
              className={`tx-scr-tab ${tab === entry.id ? "is-active" : ""}`}
              title={entry.title}
              onClick={() => setTab(entry.id)}
            >
              {entry.label}
              {entry.id === "compare" && pinned.length > 0 && <span className="tx-scr-count">{pinned.length}</span>}
            </button>
          ))}
        </nav>
        {pastDay && screen && (
          <span className="tx-val-tm" title="The Time Machine is on: prices and statements as they stood on this day">
            <Icons.calendar size={13} /> {dayLabel(screen.asOf)}
          </span>
        )}
        <span className="tx-scr-status" data-testid="value-status" title={statusLine(data, loading, pastDay)}>
          {statusLine(data, loading, pastDay)}
        </span>
        <span className="tx-tb-spacer" />
        <button type="button" className="tx-icon-btn" title={maximized ? "Restore panel" : "Maximize panel (the plan needs room)"} onClick={() => updateScreener({ maximized: !maximized })}>
          {maximized ? <Icons.minimize size={15} /> : <Icons.maximize size={15} />}
        </button>
      </header>
      {syncing && (
        <div className="tx-scr-progress">
          <div style={{ width: `${syncing.progress.total ? Math.round((syncing.progress.done / syncing.progress.total) * 100) : 5}%` }} />
        </div>
      )}
      <div className="tx-val-body">
        <div className="tx-val-main" ref={mainRef} id="tx-val-tabpanel" role="tabpanel" aria-labelledby={`tx-val-tab-${tab}`}>
          {screen ? (
            <>
              {tab === "overview" && <ValueOverview screen={screen} rows={rows} onOpen={open} onGo={(target: OverviewTarget) => setTab(target)} onShowList={showList} pastDay={pastDay} />}
              {tab === "plan" && <ValuePlan screen={screen} rows={rows} onOpen={open} selected={symbol} />}
              {tab === "lists" && <ValueShortlists screen={screen} onOpen={open} selected={symbol} />}
              {tab === "dips" && <ValueDips screen={screen} onOpen={open} selected={symbol} pinned={pinned} onPin={pin} pastDay={pastDay} onExplore={exploreDip} />}
              {tab === "explore" && <ValueExplore screen={screen} onOpen={open} selected={symbol} />}
              {tab === "map" && <ValueMap screen={screen} onOpen={open} selected={symbol} onExploreSector={exploreSector} />}
              {tab === "themes" && <ValueThemes screen={screen} rows={rows} onOpen={open} onExploreTheme={exploreTheme} />}
              {tab === "market" && <ValueMarket screen={screen} />}
              {tab === "compare" && <ValueCompare pinned={pinned} rows={rows} onOpen={open} onPin={pin} />}
              <Notes screen={screen} />
            </>
          ) : (
            <State data={data} retry={retry} />
          )}
        </div>
        {screen && row && (
          <ValueDrawer key={row.symbol} row={row} screen={screen} rows={rows} onClose={close} onOpen={open} autoFocus={focusDrawer} pinned={pinned} onPin={pin} />
        )}
      </div>
    </section>
  );
}

function statusLine(data: ValueScreenResponse | null, loading: boolean, pastDay: boolean): string {
  if (!data) return loading ? "Loading the value screen…" : "";
  if (data.status === "ready") {
    const { screen } = data;
    return `${pastDay ? "Time Machine · " : ""}prices to the close of ${dayLabel(screen.asOf)} · ${screen.counts.scored.toLocaleString("en-IN")} scored · ${screen.counts.passing.toLocaleString("en-IN")} pass the red flags`;
  }
  if (data.status === "syncing") return `Building the screen: ${data.stage} (${data.progress.done.toLocaleString("en-IN")} of ${data.progress.total.toLocaleString("en-IN")})`;
  if (data.status === "unavailable") return "No fundamentals in the Market Data Hub";
  return "The value screen failed";
}

function State({ data, retry }: { data: ValueScreenResponse | null; retry: () => void }) {
  if (!data) {
    return (
      <div className="tx-scr-skeleton" aria-busy="true" aria-label="Loading the value screen">
        {Array.from({ length: 8 }, (_, i) => (
          <div key={i} />
        ))}
      </div>
    );
  }
  if (data.status === "syncing") {
    const share = data.progress.total ? data.progress.done / data.progress.total : 0;
    return (
      <div className="tx-scr-state" role="status" data-testid="value-syncing">
        <span className="tx-spinner" />
        <strong>Building today&apos;s value screen</strong>
        <span>
          {data.stage}: {data.progress.done.toLocaleString("en-IN")} of {data.progress.total.toLocaleString("en-IN")} ({Math.round(share * 100)}%)
        </span>
        <div className="tx-val-syncbar" aria-hidden>
          <div style={{ width: `${Math.round(share * 100)}%` }} />
        </div>
        <span className="tx-dim">The first build of the day reads every stock&apos;s daily bars from the hub; later visits are instant.</span>
      </div>
    );
  }
  if (data.status === "unavailable") {
    return (
      <div className="tx-scr-state tx-val-unavailable" data-testid="value-unavailable">
        <Icons.sectors size={22} />
        <strong>The value screen needs company fundamentals</strong>
        <span>{data.reason}</span>
        <span>
          The Market Data Hub keeps them in its fundamentals dataset. Update the Market Data Hub and run <code>hub data fundamentals import</code>, then open this tab again.
        </span>
      </div>
    );
  }
  if (data.status === "error") {
    return (
      <div className="tx-scr-state is-error" role="alert">
        <Icons.x size={22} />
        <strong>The value screen couldn&apos;t be built</strong>
        <span>{data.error}</span>
        <button type="button" className="tx-btn-small" onClick={retry}>
          Retry
        </button>
      </div>
    );
  }
  return null;
}

function Notes({ screen }: { screen: { notes: string[]; counts: { universe: number; liquid: number; scored: number; passing: number } } }) {
  const c = screen.counts;
  return (
    <footer className="tx-val-notes">
      <p>
        {c.universe.toLocaleString("en-IN")} NSE stocks with a year of trading · {c.liquid.toLocaleString("en-IN")} liquid enough · {c.scored.toLocaleString("en-IN")} scored ·{" "}
        {c.passing.toLocaleString("en-IN")} pass the red-flag filter.
      </p>
      {screen.notes.map((note) => (
        <p key={note}>{note}</p>
      ))}
    </footer>
  );
}
