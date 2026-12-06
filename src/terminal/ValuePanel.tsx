"use client";

import "./value.css";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ValueScreenResponse } from "@/contracts/api";
import { useValueScreen } from "@/client/valueFeed";
import { useTimeMachine } from "@/client/timeMachine";
import { ValueDrawer } from "./ValueDrawer";
import { ValuePlan } from "./ValuePlan";
import { ValueExplore, ValueMarket, ValueShortlists, indexRows } from "./ValueTabs";
import { Icons } from "./icons";
import { updateScreener, useTerminal } from "./store";
import { dayLabel } from "./valueModel";

// The Value panel (issue #105): a full-market, long-term value + quality
// shortlist with a model portfolio and an entry plan, in the bottom dock.
// Tabs: Plan, Shortlists, Explore (every scored company), Market (index
// valuations and factor returns). A stock opens a side panel with its profile
// and the way onto the chart. Data: /api/value through src/client/valueFeed.ts
// (Time Machine-aware). The engine is src/core/value; see docs/value-screen.md.

type Tab = "plan" | "lists" | "explore" | "market";
const TABS: Array<{ id: Tab; label: string; title: string }> = [
  { id: "plan", label: "Plan", title: "A model portfolio for your capital and risk profile, with an entry plan" },
  { id: "lists", label: "Shortlists", title: "Large caps, mid & small caps, financials, quality on sale, cyclicals" },
  { id: "explore", label: "Explore", title: "Every scored company: search, filter, sort" },
  { id: "market", label: "Market", title: "Index valuations against their own 10 years, and which styles paid" },
];

/** The tab and the open stock survive switching dock tabs. */
const kept: { tab: Tab; symbol: string | null } = { tab: "plan", symbol: null };
const remember = (patch: Partial<typeof kept>) => Object.assign(kept, patch);

export function ValuePanel() {
  const height = useTerminal((state) => state.screener.height);
  const maximized = useTerminal((state) => state.screener.maximized);
  const pastDay = useTimeMachine((state) => state.asOf !== null);
  const { data, loading, retry } = useValueScreen();
  const [tab, setTabState] = useState<Tab>(kept.tab);
  const [symbol, setSymbol] = useState<string | null>(kept.symbol);
  const returnFocus = useRef<HTMLElement | null>(null);
  const mainRef = useRef<HTMLDivElement>(null);

  const screen = data?.status === "ready" ? data.screen : null;
  const rows = useMemo(() => (screen ? indexRows(screen.rows) : new Map()), [screen]);
  const row = symbol ? rows.get(symbol) : undefined;

  const setTab = (next: Tab) => {
    remember({ tab: next });
    setTabState(next);
    mainRef.current?.scrollTo({ top: 0 });
  };
  const open = useCallback((next: string) => {
    returnFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    remember({ symbol: next });
    setSymbol(next);
  }, []);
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
        <nav className="tx-scr-tabs" role="tablist" aria-label="Value screen">
          {TABS.map((entry) => (
            <button
              key={entry.id}
              type="button"
              role="tab"
              aria-selected={tab === entry.id}
              className={`tx-scr-tab ${tab === entry.id ? "is-active" : ""}`}
              title={entry.title}
              onClick={() => setTab(entry.id)}
            >
              {entry.label}
            </button>
          ))}
        </nav>
        <span className="tx-scr-status" data-testid="value-status">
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
        <div className="tx-val-main" ref={mainRef} role="tabpanel" aria-label={TABS.find((entry) => entry.id === tab)?.label}>
          {screen ? (
            <>
              {tab === "plan" && <ValuePlan screen={screen} rows={rows} onOpen={open} selected={symbol} />}
              {tab === "lists" && <ValueShortlists screen={screen} onOpen={open} selected={symbol} />}
              {tab === "explore" && <ValueExplore screen={screen} onOpen={open} selected={symbol} />}
              {tab === "market" && <ValueMarket screen={screen} />}
              <Notes screen={screen} />
            </>
          ) : (
            <State data={data} retry={retry} />
          )}
        </div>
        {screen && row && <ValueDrawer key={row.symbol} row={row} screen={screen} onClose={close} />}
      </div>
    </section>
  );
}

function statusLine(data: ValueScreenResponse | null, loading: boolean, pastDay: boolean): string {
  if (!data) return loading ? "Loading the value screen…" : "";
  if (data.status === "ready") {
    const { screen } = data;
    return `${pastDay ? "Time Machine · " : ""}prices to the close of ${dayLabel(screen.asOf)} · ${screen.counts.scored.toLocaleString("en-IN")} companies scored · ${screen.counts.passing.toLocaleString("en-IN")} pass the red flags`;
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
