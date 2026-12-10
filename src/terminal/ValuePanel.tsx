"use client";

import { PanelHeader, Tabs, TabPanel, EmptyState, Disclosure, InfoTip, IconButton } from "@/terminal/kit";

import "./value.css";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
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
const kept: { tab: Tab; symbol: string | null; pinned: string[] } = {
  tab: "overview",
  symbol: null,
  pinned: []
};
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

  const screen = data?.status === "ready" ? data.screen : null;
  const rows = useMemo(() => (screen ? indexRows(screen.rows) : new Map()), [screen]);
  const row = symbol ? rows.get(symbol) : undefined;

  const setTab = useCallback((next: Tab) => {
    remember({ tab: next });
    setTabState(next);
    mainRef.current?.closest(".tx-val-main")?.scrollTo({ top: 0 });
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
  const exploreSector = useCallback(
    (sector: string) => {
      presetExplore({ sector });
      setTab("explore");
    },
    [setTab]
  );
  const exploreTheme = useCallback(
    (theme: string) => {
      presetExplore({ theme });
      setTab("explore");
    },
    [setTab]
  );
  const exploreDip = useCallback(
    (dip: ExploreFilters["dip"]) => {
      presetExplore({ dip });
      setTab("explore");
    },
    [setTab]
  );
  const showList = useCallback(
    (list: ValueList) => {
      presetList(list);
      setTab("lists");
    },
    [setTab]
  );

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
      <PanelHeader
        title="Value"
        subtitle={
          <span data-testid="value-status" title={statusLine(data, loading, pastDay)}>
            {statusLine(data, loading, pastDay)}
          </span>
        }
        tabs={
          <Tabs
            id="value-views"
            label="Value screen"
            items={TABS.map((entry) => ({
              value: entry.id,
              label: entry.label,
              count: entry.id === "compare" ? pinned.length || null : null
            }))}
            value={tab}
            onChange={setTab}
          />
        }
        actions={
          <IconButton
            label={maximized ? "Restore panel" : "Maximize panel"}
            icon={maximized ? <Icons.minimize size={15} /> : <Icons.maximize size={15} />}
            onClick={() => updateScreener({ maximized: !maximized })}
          />
        }
      />
      {syncing && (
        <div className="tx-scr-progress">
          <div
            style={{
              width: `${syncing.progress.total ? Math.round((syncing.progress.done / syncing.progress.total) * 100) : 5}%`
            }}
          />
        </div>
      )}
      <div className="tx-val-body">
        <TabPanel tabsId="value-views" value={tab} className="tx-val-main">
          <div ref={mainRef} className="tx-val-content">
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
        </TabPanel>
        {screen && row && <ValueDrawer key={row.symbol} row={row} screen={screen} rows={rows} onClose={close} onOpen={open} autoFocus={focusDrawer} pinned={pinned} onPin={pin} />}
      </div>
    </section>
  );
}

function statusLine(data: ValueScreenResponse | null, loading: boolean, pastDay: boolean): string {
  if (!data) return loading ? "Loading the value screen…" : "";
  if (data.status === "ready") {
    const { screen } = data;
    return `${pastDay ? "Time Machine · " : ""}prices to the close of ${dayLabel(screen.asOf)} · ${screen.counts.scored.toLocaleString("en-IN")} scored`;
  }
  if (data.status === "syncing") return `Building the screen: ${data.stage} (${data.progress.done.toLocaleString("en-IN")} of ${data.progress.total.toLocaleString("en-IN")})`;
  if (data.status === "unavailable") return "No fundamentals in the Market Data Hub";
  return "The value screen failed";
}

function State({ data, retry }: { data: ValueScreenResponse | null; retry: () => void }) {
  if (!data) return <EmptyState kind="loading" title="Loading value screen" />;
  if (data.status === "syncing")
    return (
      <div data-testid="value-syncing" className="tx-val-state">
        <EmptyState kind="loading" title="Building today's value screen">
          <>
            {data.stage}: {data.progress.done.toLocaleString("en-IN")} of {data.progress.total.toLocaleString("en-IN")} ({Math.round((data.progress.done / (data.progress.total || 1)) * 100)}
            %)
          </>
        </EmptyState>
      </div>
    );
  if (data.status === "unavailable")
    return (
      <div data-testid="value-unavailable" className="tx-val-state">
        <EmptyState
          title="The value screen needs company fundamentals"
          action={
            <InfoTip label="Connect fundamentals">
              {data.reason} Update the Market Data Hub and run <code>hub data fundamentals import</code>.
            </InfoTip>
          }
        />
      </div>
    );
  if (data.status === "error")
    return (
      <EmptyState kind="error" title="Value screen unavailable" onRetry={retry}>
        <InfoTip label="Error details">{data.error}</InfoTip>
      </EmptyState>
    );
  return null;
}

function Notes({
  screen
}: {
  screen: {
    notes: string[];
    counts: {
      universe: number;
      liquid: number;
      scored: number;
      passing: number;
    };
  };
}) {
  return (
    <Disclosure summary="Data notes">
      <div className="tx-val-notes">
        {screen.notes.map((note) => (
          <div key={note}>{note}</div>
        ))}
      </div>
    </Disclosure>
  );
}
