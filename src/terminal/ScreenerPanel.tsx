"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { formatPrice } from "@/core/format";
import { SCREENS, SCREEN_GROUPS, SCREEN_MAP, type ScreenerRow } from "@/core/screener/screens";
import type { TrackRecord } from "@/core/screener/backtest";
import { toggleShortlist, updateScreener, useTerminal } from "./store";
import { GROUP_LABEL, focusedHit, refreshScreener, riskReward, scoreHit, setIdeaOrder, useScreenerFeed, type SetupHit, type TradeIdea } from "@/client/screenerFeed";
import { openIdea } from "./ideaActions";
import { drawPlanOnChart } from "./SetupCard";
import { IvChip, OiChip, ScoreChip } from "./ScoreBits";
import { SymbolJumpChip } from "./JumpChip";
import { ReceiptLink } from "./Receipt";
import { useFactorReceipts, useScoreGate, useScreenReceipts } from "./useReceipts";
import type { Receipt } from "@/core/lab/receipt";
import type { FactorKey } from "@/core/screener/score";
import type { SetupScore } from "@/core/screener/score";
import { ResultsBadge } from "./MarketPanel";
import { Icons } from "./icons";
import { PriceCells, useVisibleLiveTick } from "./LivePrice";
import { isBuyStop, planStatus } from "@/core/screener/planStatus";
import { isNewSetup } from "@/core/screener/fresh";
import { BTST_WINDOW, mutedReason } from "@/core/screener/btstAlerts";
import { liveRecordLine, signedPct, type LiveScreenRecord } from "@/core/screener/liveRecord";
import { dayLabel } from "@/core/reference/timeMachine";
import { requestAlertPermission } from "./Alerts";
import type { LiveRecordResponse, ScreenerResponse, TrackResult } from "@/contracts/api";
import { useEvidenceScreens } from "@/client/planFeed";
import { VERDICT_LABEL, signedR, type ScreenEvidence } from "@/core/plan/evidence";

const UNIVERSES = [
  { id: "nifty50", label: "Nifty 50" },
  { id: "nifty200", label: "Nifty 200" },
  { id: "fno", label: "F&O stocks" },
  { id: "nifty500", label: "Nifty 500" },
];

const MIN_RR_OPTIONS = [0, 1.5, 2, 3];

type SortKey = "setups" | "score" | "setupScore" | "symbol" | "changePct" | "volRatio" | "deliveryPct" | "rsi14" | "rsRank" | "rr" | "track" | "since" | "sector";

/** One table row: a stock plus the setup whose plan the row shows. */
interface Line {
  symbol: string;
  idea: TradeIdea;
  hit: SetupHit;
  row: ScreenerRow;
}

function formatDay(time: number) {
  return new Date(time).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "UTC" });
}

/** Screens with a tested edge in at least one market state (the rest are hidden unless "Show all screens" is on). */
const hasEdge = (evidence?: ScreenEvidence) => evidence?.verdict === "any" || evidence?.verdict === "uptrend" || evidence?.verdict === "downtrend";

/** "works in any market" / "uptrends only" / "no edge in 5-year test", from the evidence engine. */
function VerdictTag({ evidence }: { evidence?: ScreenEvidence }) {
  if (!evidence) return null;
  const short = { any: "any market", uptrend: "uptrends only", downtrend: "downtrends only", none: "no edge", few: "too few" }[evidence.verdict];
  return (
    <span className={`tx-plan-verdict is-${evidence.verdict}`} title={`${VERDICT_LABEL[evidence.verdict]}: ${signedR(evidence.up.mean)} a trade with NIFTY above its 200-day average (${evidence.up.n} trades), ${signedR(evidence.down.mean)} below it (${evidence.down.n}).`}>
      {short}
    </span>
  );
}

function TrackCell({ record }: { record?: TrackRecord }) {
  if (!record) return <span className="tx-dim">…</span>;
  if (!record.signals) return <span className="tx-dim">—</span>;
  const share = record.winShare !== null ? `${Math.round(record.winShare * 100)}%` : `${(record.avgR ?? 0) >= 0 ? "+" : ""}${(record.avgR ?? 0).toFixed(2)}R`;
  return (
    <span className={`tx-track tx-tone-${record.tone}`} title={`${record.verdict} ${record.signals} past signals: ${record.target} target first, ${record.stop} stop first, ${record.open} still open. Avg ${(record.avgR ?? 0).toFixed(2)} R.`}>
      {share}
    </span>
  );
}

export function ScreenerPanel() {
  const prefs = useTerminal((state) => state.screener);
  const activeSymbol = useTerminal((state) => state.cells[state.activeCell].symbol);
  const watchlist = useTerminal((state) => state.watchlist);
  const shortlisted = useMemo(() => new Set(watchlist), [watchlist]);
  const data = useScreenerFeed((feed) => feed.data);
  const ideas = useScreenerFeed((feed) => feed.ideas);
  const focus = useScreenerFeed((feed) => feed.focus);
  const track = useScreenerFeed((feed) => feed.track);
  const liveRecord = useScreenerFeed((feed) => feed.liveRecord);
  const results = useScreenerFeed((feed) => feed.results);
  const evidence = useEvidenceScreens();
  // Until the evidence is in, every screen shows; after that, screens with no edge only on request.
  const showAll = prefs.showAllScreens || !evidence;
  const visible = useMemo(() => new Set(SCREENS.filter((entry) => showAll || hasEdge(evidence?.[entry.id])).map((entry) => entry.id)), [showAll, evidence]);
  // Receipts (#29): the score counts only factors with a passing report card (none: "unproven", same order).
  const gate = useScoreGate();
  const factorReceipts = useFactorReceipts();
  const screenReceipts = useScreenReceipts();
  // One setup score per (stock, setup) shown — cached until the feed changes.
  const scores = useMemo(() => {
    const map = new Map<string, SetupScore | null>();
    for (const idea of ideas.values()) for (const hit of idea.hits) map.set(`${idea.symbol}:${hit.screen.id}`, scoreHit(hit, track, results, gate));
    return map;
  }, [ideas, track, results, gate]);
  const loading = useScreenerFeed((feed) => feed.loading);
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: "setupScore", dir: -1 });
  const [query, setQuery] = useState("");
  const dragRef = useRef<{ startY: number; startHeight: number } | null>(null);
  const tableRef = useRef<HTMLDivElement>(null);

  const allView = prefs.group === "all";
  const screen = SCREEN_MAP[prefs.screenId] ?? SCREENS[0];
  const group = SCREEN_GROUPS.find((entry) => entry.id === screen.group) ?? SCREEN_GROUPS[0];
  const records = track?.screens;

  const sectors = useMemo(() => [...new Set([...ideas.values()].map((idea) => idea.industry).filter(Boolean))].sort(), [ideas]);

  const lines = useMemo<Line[]>(() => {
    const needle = query.trim().toUpperCase();
    const inWatchlist = new Set(watchlist);
    const base: Line[] = allView
      ? [...ideas.values()].flatMap((idea) => {
          const shown = idea.hits.filter((entry) => visible.has(entry.screen.id));
          if (!shown.length) return [];
          const focused = focusedHit(idea, focus);
          const hit = visible.has(focused.screen.id) ? focused : shown[0];
          return [{ symbol: idea.symbol, idea, hit, row: hit.row }];
        })
      : (data?.results?.[screen.id] ?? []).flatMap((row) => {
          const idea = ideas.get(row.symbol);
          const hit = idea?.hits.find((entry) => entry.screen.id === screen.id);
          return idea && hit ? [{ symbol: row.symbol, idea, hit, row }] : [];
        });

    const filtered = base.filter(({ idea, hit }) => {
      if (needle && !idea.symbol.includes(needle) && !idea.name.toUpperCase().includes(needle)) return false;
      if (prefs.sector && idea.industry !== prefs.sector) return false;
      if (prefs.minRR && (hit.rr ?? 0) < prefs.minRR) return false;
      if (prefs.watchlistOnly && !inWatchlist.has(idea.symbol)) return false;
      return true;
    });

    const value = ({ idea, hit, row }: Line): number | string => {
      switch (sort.key) {
        case "symbol":
          return row.symbol;
        case "setups":
          // Confluence first, then how well the best setup's rules have done.
          return idea.hits.length * 1000 + (records?.[hit.screen.id]?.avgR ?? 0) * 100 + Math.min(row.score, 99) / 100;
        case "rr":
          return hit.rr ?? -Infinity;
        case "setupScore":
          return scores.get(`${row.symbol}:${hit.screen.id}`)?.total ?? -Infinity;
        case "track":
          return records?.[hit.screen.id]?.avgR ?? -Infinity;
        case "since":
          // Newest setup on the stock (in "All setups" a stock can match several screens).
          return Math.max(0, ...idea.hits.map((entry) => entry.row.firstSeenAt ?? 0), row.firstSeenAt ?? 0);
        case "sector":
          // Sector strength (0–1 rank of the sector index's 1-month return), then the setup score within a sector.
          return (row.facts?.sectorPct ?? -1) * 1000 + (scores.get(`${row.symbol}:${hit.screen.id}`)?.total ?? 0) / 1000;
        default: {
          const raw = row[sort.key];
          return typeof raw === "number" && Number.isFinite(raw) ? raw : -Infinity;
        }
      }
    };
    return filtered.sort((a, b) => {
      const left = value(a);
      const right = value(b);
      return (left < right ? -1 : left > right ? 1 : 0) * sort.dir;
    });
  }, [allView, data, ideas, focus, screen.id, query, prefs.sector, prefs.minRR, prefs.watchlistOnly, watchlist, sort, records, scores, visible]);

  // Publish the visible order so [ / ] can step through it from anywhere.
  useEffect(() => setIdeaOrder(lines.map((line) => line.symbol)), [lines]);

  // Keep the active row in view while stepping.
  useEffect(() => {
    tableRef.current?.querySelector("tr.is-active")?.scrollIntoView({ block: "nearest" });
  }, [activeSymbol]);

  const step = (direction: 1 | -1) => {
    if (!lines.length) return;
    const index = lines.findIndex((line) => line.symbol === activeSymbol);
    const next = lines[index === -1 ? (direction === 1 ? 0 : lines.length - 1) : Math.min(lines.length - 1, Math.max(0, index + direction))];
    openIdea(next.symbol, next.hit.screen.id);
  };

  const onTableKey = (event: React.KeyboardEvent) => {
    const key = event.key.toLowerCase();
    const current = lines.find((line) => line.symbol === activeSymbol);
    if (key === "arrowdown" || key === "j") step(1);
    else if (key === "arrowup" || key === "k") step(-1);
    else if (key === "w" && current) toggleShortlist(current.symbol);
    else if (key === "p" && current) drawPlanOnChart(current.hit);
    else return;
    // Keep these keys away from the chart's pan/zoom and the type-to-search shortcut.
    event.preventDefault();
    event.stopPropagation();
  };

  const setSortKey = (key: SortKey) =>
    setSort((current) => (current.key === key ? { key, dir: current.dir === 1 ? -1 : 1 } : { key, dir: key === "symbol" ? 1 : -1 }));

  const onResizeStart = (event: React.PointerEvent) => {
    dragRef.current = { startY: event.clientY, startHeight: prefs.height };
    (event.target as HTMLElement).setPointerCapture(event.pointerId);
  };
  const onResizeMove = (event: React.PointerEvent) => {
    if (!dragRef.current) return;
    const max = Math.round(window.innerHeight * 0.75);
    const height = Math.min(max, Math.max(180, dragRef.current.startHeight - (event.clientY - dragRef.current.startY)));
    updateScreener({ height });
  };

  const header = (key: SortKey, label: string, align: "left" | "right" = "right", title?: string, className = "") => (
    <th className={`${align === "left" ? "is-left" : ""} ${className}`} title={title}>
      <button type="button" onClick={() => setSortKey(key)}>
        {label}
        {sort.key === key ? (sort.dir === 1 ? " ▲" : " ▼") : ""}
      </button>
    </th>
  );

  const progress = data?.progress;
  const syncing = data?.status === "syncing" || data?.syncing;
  const status =
    data?.status === "error"
      ? "No data"
      : data?.status === "syncing"
        ? `${progress?.message ?? "Syncing"} ${progress?.total ? `${progress.done}/${progress.total}` : ""}`
        : data?.asOf
          ? `${data.universe?.covered}/${data.universe?.count} stocks · EOD ${formatDay(data.asOf.eodDate)}${liveStatus(data.asOf)}${data.syncing ? " · updating…" : ""}`
          : "Loading…";

  // New setups: appeared after the day's first scan, within the last 30 minutes.
  const now = data?.asOf?.computedAt ?? 0;
  const firstScanAt = useMemo(() => {
    const times = Object.values(data?.results ?? {}).flatMap((rows) => rows.map((row) => row.firstSeenAt ?? Infinity));
    return times.length ? Math.min(...times) : 0;
  }, [data]);
  const newCount = lines.filter(({ idea, row }) => idea.hits.some((entry) => isNewSetup(entry.row.firstSeenAt, firstScanAt, now)) || isNewSetup(row.firstSeenAt, firstScanAt, now)).length;

  const groupCount = (id: string) => [...ideas.values()].filter((idea) => idea.hits.some((hit) => hit.screen.group === id && visible.has(hit.screen.id))).length;
  const filtersActive = Boolean(query || prefs.sector || prefs.minRR || prefs.watchlistOnly);

  return (
    <section className="tx-scr" style={{ height: prefs.maximized ? undefined : `min(${prefs.height}px, 42vh)` }}>
      <div className="tx-scr-resize" onPointerDown={onResizeStart} onPointerMove={onResizeMove} onPointerUp={() => (dragRef.current = null)} />

      <header className="tx-scr-head">
        <div className="tx-scr-tabs" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={allView}
            className={`tx-scr-tab ${allView ? "is-active" : ""}`}
            onClick={() => updateScreener({ group: "all" })}
            title="Every setup from every screen, one row per stock"
          >
            All setups
            <span className="tx-scr-count">{ideas.size ? [...ideas.values()].filter((idea) => idea.hits.some((hit) => visible.has(hit.screen.id))).length : "–"}</span>
          </button>
          {SCREEN_GROUPS.map((entry) => (
            <button
              type="button"
              role="tab"
              key={entry.id}
              aria-selected={!allView && entry.id === group.id}
              className={`tx-scr-tab tx-hz-${entry.id} ${!allView && entry.id === group.id ? "is-active" : ""}`}
              onClick={() =>
                updateScreener({
                  group: entry.id,
                  screenId:
                    screen.group === entry.id
                      ? screen.id
                      : (SCREENS.find((s) => s.group === entry.id && visible.has(s.id)) ?? SCREENS.find((s) => s.group === entry.id))?.id ?? prefs.screenId,
                })
              }
            >
              <span className="tx-hz-dot" />
              {entry.label}
              <span className="tx-scr-horizon">{entry.horizon}</span>
              <span className="tx-scr-count">{ideas.size ? groupCount(entry.id) : "–"}</span>
            </button>
          ))}
        </div>
        <select
          className="tx-input tx-scr-universe"
          value={prefs.universe}
          onChange={(event) => updateScreener({ universe: event.target.value })}
          aria-label="Universe"
        >
          {UNIVERSES.map((universe) => (
            <option key={universe.id} value={universe.id}>
              {universe.label}
            </option>
          ))}
        </select>
        {data?.regime && (
          <span
            className={`tx-regime is-${data.regime.state}`}
            title={[
              `Market regime: ${data.regime.label}`,
              ...data.regime.reasons,
              data.regime.state === "healthy" ? "Long setups get no penalty." : `Long setups lose ${data.regime.state === "risk-off" ? 10 : 4} points.`,
              data.ban ? (data.ban.available ? `F&O ban today: ${data.ban.symbols.length ? data.ban.symbols.join(", ") : "none"}` : "F&O ban list: not available from the hub yet") : "",
            ]
              .filter(Boolean)
              .join("\n")}
          >
            <i aria-hidden />
            Market: {data.regime.label}
          </span>
        )}
        <span className={`tx-scr-status ${data?.status === "error" || data?.asOf?.stale ? "is-error" : ""}`} title={data?.asOf?.stale ? "Market is open but no live prices are arriving from the Market Data Hub (its broker is disconnected or today's budget is used up): the screens show the last close." : progress?.message}>
          {syncing && <span className="tx-spinner tx-spinner-sm" />}
          {status}
        </span>
        {data?.timeMachine && (
          <span className="tx-scr-status tx-tm-scr" title={data.timeMachine.notes.join("\n")} data-testid="screener-as-of">
            As of {dayLabel(data.timeMachine.day)} close{data.timeMachine.notes.length ? ` · ${data.timeMachine.notes.length} note${data.timeMachine.notes.length === 1 ? "" : "s"}` : ""}
          </span>
        )}
        <span className="tx-tb-spacer" />
        <button type="button" className={`tx-icon-btn ${prefs.showInfo ? "is-on" : ""}`} title="Rules, track record & sources" onClick={() => updateScreener({ showInfo: !prefs.showInfo })}>
          <Icons.gear size={15} />
        </button>
        <button type="button" className="tx-icon-btn" title="Refresh" disabled={loading} onClick={refreshScreener}>
          <Icons.reset size={15} />
        </button>
      </header>

      {data?.status === "syncing" && progress?.total ? (
        <div className="tx-scr-progress">
          <div style={{ width: `${Math.round((progress.done / progress.total) * 100)}%` }} />
        </div>
      ) : null}

      <div className="tx-scr-chips">
        {!allView &&
          SCREENS.filter((entry) => entry.group === group.id && (visible.has(entry.id) || entry.id === screen.id)).map((entry) => {
            const count = data?.results?.[entry.id]?.length;
            return (
              <button
                type="button"
                key={entry.id}
                className={`tx-scr-chip ${entry.id === screen.id ? "is-active" : ""}`}
                onClick={() => updateScreener({ screenId: entry.id })}
                title={entry.summary}
              >
                {entry.name}
                <VerdictTag evidence={evidence?.[entry.id]} />
                <span className="tx-scr-count">{count ?? "–"}</span>
              </button>
            );
          })}
        <div className="tx-scr-filters">
          <label className="tx-scr-search">
            <Icons.search size={13} />
            <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Filter symbol or name" aria-label="Filter symbol or name" />
          </label>
          <select className="tx-input" value={prefs.sector} onChange={(event) => updateScreener({ sector: event.target.value })} aria-label="Sector">
            <option value="">All sectors</option>
            {sectors.map((sector) => (
              <option key={sector} value={sector}>
                {sector}
              </option>
            ))}
          </select>
          <button
            type="button"
            className={`tx-btn-outline tx-scr-new ${sort.key === "sector" ? "is-on" : ""}`}
            title="Sort by sector strength: stocks in the strongest sectors (their sector index's 1-month return, ranked) first. Context only: sector momentum showed no edge after costs in the Signal Lab (issue #30)."
            onClick={() => setSort(sort.key === "sector" ? { key: "setupScore", dir: -1 } : { key: "sector", dir: -1 })}
          >
            Strong sectors
          </button>
          <select className="tx-input" value={prefs.minRR} onChange={(event) => updateScreener({ minRR: Number(event.target.value) })} aria-label="Minimum reward to risk">
            {MIN_RR_OPTIONS.map((value) => (
              <option key={value} value={value}>
                {value ? `R:R ≥ ${value}` : "Any R:R"}
              </option>
            ))}
          </select>
          <button
            type="button"
            className={`tx-btn-outline tx-scr-new ${sort.key === "since" ? "is-on" : ""}`}
            disabled={!newCount && sort.key !== "since"}
            title="Setups that appeared in the last 30 minutes (not the ones from the open). Click to sort newest first."
            onClick={() => setSort(sort.key === "since" ? { key: "setupScore", dir: -1 } : { key: "since", dir: -1 })}
          >
            {newCount ? `${newCount} new` : "Newest"}
          </button>
          <button
            type="button"
            className={`tx-scr-chip ${prefs.btstAlerts ? "is-active" : ""}`}
            title={btstAlertsTitle(track, liveRecord)}
            onClick={() => {
              if (!prefs.btstAlerts) requestAlertPermission();
              updateScreener({ btstAlerts: !prefs.btstAlerts });
            }}
          >
            <Icons.bell size={13} />
            BTST alerts
          </button>
          {evidence && (
            <button
              type="button"
              className={`tx-scr-chip ${prefs.showAllScreens ? "is-active" : ""}`}
              onClick={() => updateScreener({ showAllScreens: !prefs.showAllScreens })}
              title={`Also list the ${SCREENS.length - SCREENS.filter((entry) => hasEdge(evidence[entry.id])).length} screens that showed no edge (or too few signals) in the 5-year test`}
            >
              Show all screens
            </button>
          )}
          <button
            type="button"
            className={`tx-scr-chip ${prefs.watchlistOnly ? "is-active" : ""}`}
            onClick={() => updateScreener({ watchlistOnly: !prefs.watchlistOnly })}
            title="Only stocks you've shortlisted (your watchlist)"
          >
            <Icons.star size={13} filled={prefs.watchlistOnly} />
            Shortlist
          </button>
          {filtersActive && (
            <button
              type="button"
              className="tx-scr-clear"
              onClick={() => {
                setQuery("");
                updateScreener({ sector: "", minRR: 0, watchlistOnly: false });
              }}
            >
              Clear
            </button>
          )}
        </div>
      </div>

      <div className="tx-scr-body">
        <div className="tx-scr-table-wrap" ref={tableRef} tabIndex={0} onKeyDown={onTableKey} aria-label="Screener results — ↑/↓ to step through">
          <table className="tx-scr-table">
            <thead>
              <tr>
                {header("symbol", "Symbol", "left")}
                <th className="col-price">Price</th>
                {header("changePct", "Chg%")}
                {allView ? (
                  header("setups", "Setups", "left", "How many screens this stock matches, then how well its best setup has done")
                ) : (
                  <>
                    {header("volRatio", screen.id === "pos-base-breakout" ? "Vol×50D" : "Vol×20D", "right", undefined, "col-extra")}
                    {header("deliveryPct", "Deliv%", "right", undefined, "col-extra")}
                    {header("rsi14", "RSI", "right", undefined, "col-extra")}
                    {header("rsRank", "RS", "right", undefined, "col-extra")}
                    <th className="is-left col-signals">Signals</th>
                  </>
                )}
                <th>Entry</th>
                <th>Stop</th>
                <th>Target</th>
                {header("rr", "R:R")}
                {header("setupScore", "Score", "right", "Setup score out of 100: trend, relative strength, accumulation, pattern, reward:risk, stop distance, extension, track record, minus penalties")}
                {header("track", "Track", "right", "Past signals of this setup: share that hit the target before the stop (or avg R for trailing exits)", "col-track")}
                <th className="col-actions" aria-label="Actions" />
              </tr>
            </thead>
            <tbody>
              {lines.map(({ symbol, idea, hit, row }) => (
                <ScreenerRowView
                  key={symbol}
                  symbol={symbol}
                  idea={idea}
                  hit={hit}
                  row={row}
                  allView={allView}
                  active={symbol === activeSymbol}
                  score={scores.get(`${symbol}:${hit.screen.id}`) ?? null}
                  factorReceipts={factorReceipts}
                  receipt={screenReceipts?.[hit.screen.id] ?? null}
                  record={records?.[hit.screen.id]}
                  shortlisted={shortlisted.has(symbol)}
                  firstScanAt={firstScanAt}
                  now={now}
                />
              ))}
            </tbody>
          </table>
          {data?.status === "ready" && lines.length === 0 && (
            <div className="tx-scr-state">
              {filtersActive
                ? "Nothing matches these filters."
                : allView
                  ? `No stocks in ${data.universe?.label} match any screen right now.`
                  : `No stocks in ${data.universe?.label} match every rule right now.`}
            </div>
          )}
          {data?.status === "syncing" && (
            <div className="tx-scr-state">
              <span className="tx-spinner" />
              <strong>Building the daily history</strong>
              <span>{data.progress?.queued ? `The Market Data Hub is downloading ${data.progress.queued} symbol${data.progress.queued === 1 ? "" : "s"} it didn't hold yet; Tradex asks again every 30 s.` : "Reading 5 years of daily bars for this universe from the Market Data Hub (one request), then they're kept on disk."}</span>
            </div>
          )}
          {data?.status === "error" && (
            <div className="tx-scr-state is-error">
              <Icons.screener size={22} />
              <strong>The screener has no data yet</strong>
              <span>{data.error}</span>
              <span className="tx-dim">It tries again every 30 seconds.</span>
              <button type="button" className="tx-btn-small" onClick={refreshScreener} disabled={loading}>
                Retry now
              </button>
            </div>
          )}
          {!data && (
            <div className="tx-scr-skeleton" aria-label="Loading">
              {Array.from({ length: 6 }, (_, i) => (
                <div key={i} />
              ))}
            </div>
          )}
        </div>

        {prefs.showInfo && (
          <aside className="tx-scr-info">
            <button type="button" className="tx-icon-btn tx-scr-info-close" title="Close" onClick={() => updateScreener({ showInfo: false })}>
              <Icons.x size={15} />
            </button>
            {allView ? (
              <AllInfo records={records} sessions={track?.sessions} live={liveRecord} />
            ) : (
              <ScreenInfo screenId={screen.id} record={records?.[screen.id]} sessions={track?.sessions} live={liveRecord} evidence={evidence?.[screen.id]} />
            )}
          </aside>
        )}
      </div>
    </section>
  );
}

/** One screener row. It follows the live price while on screen and checks the plan against it. */
/** Compact tag for the entry cell (the full explanation is in the cell's tooltip). */
function shortStatus(status: Exclude<ReturnType<typeof planStatus>, { kind: "ok" }>): string {
  switch (status.kind) {
    case "stop-broken":
      return "stop";
    case "triggered":
      return "hit";
    case "far":
      return "far";
    case "moved":
      return `${status.pct >= 0 ? "+" : ""}${status.pct.toFixed(1)}%`;
  }
}

const clock = (minutes: number) => `${Math.floor(minutes / 60) - 12}:${String(minutes % 60).padStart(2, "0")}`;

/** What the BTST alerts toggle will do, screen by screen, with each screen's live record. */
function btstAlertsTitle(track: TrackResult | null, live: LiveRecordResponse | null) {
  const records = track && "screens" in track ? track.screens : undefined;
  return [
    `Flash live BTST setups from ${clock(BTST_WINDOW.from)} to ${clock(BTST_WINDOW.to)} PM (toast, tone, notification), once per setup per day.`,
    "Bought near the close, sold at the next open. Banned stocks never flash.",
    ...SCREENS.filter((screen) => screen.exit === "next-open").map((screen) => {
      const muted = mutedReason(records?.[screen.id]);
      return `• ${screen.name}: ${muted ? `muted — ${muted}` : "flashes"}\n   ${live ? liveRecordLine(live.screens[screen.id]) : "Live record: not loaded"}`;
    }),
    "Live record: every match seen in the window, bought at the last price seen by 3:25, sold at the next open, net of costs — no hindsight, unlike the backtested track record.",
  ].join("\n");
}

/** NEW badge for a setup that appeared in the last 30 minutes (not one that was there at the open); the time is in the tooltip. */
function NewBadge({ firstSeenAt, firstScanAt, now }: { firstSeenAt?: number; firstScanAt: number; now: number }) {
  if (!firstSeenAt || !isNewSetup(firstSeenAt, firstScanAt, now)) return null;
  const time = new Date(firstSeenAt).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Asia/Kolkata" });
  return (
    <span className="tx-new-badge" title={`New setup: first matched at ${time}`}>
      NEW
    </span>
  );
}

/** "· prices 40 s old · refresh ~1 min" (or a warning when live prices aren't arriving). */
function liveStatus(asOf: NonNullable<ScreenerResponse["asOf"]>): string {
  if (asOf.stale) return " · ⚠ no live prices — showing the last close";
  if (!asOf.live || !asOf.quotesAt) return "";
  const age = Math.max(0, Math.round((asOf.computedAt - asOf.quotesAt) / 1000));
  const pace = asOf.paceMs ? (asOf.paceMs >= 60_000 ? `${Math.round(asOf.paceMs / 60_000)} min` : `${Math.round(asOf.paceMs / 1000)} s`) : null;
  return ` · live · quotes ${age} s old${pace ? `, refresh ~${pace}` : ""}${asOf.fromTicks ? ` · ${asOf.fromTicks} on ticks` : ""}`;
}

function ScreenerRowView({
  symbol,
  idea,
  hit,
  row,
  allView,
  active,
  score,
  factorReceipts,
  receipt,
  record,
  shortlisted,
  firstScanAt,
  now,
}: {
  symbol: string;
  idea: TradeIdea;
  hit: SetupHit;
  row: ScreenerRow;
  allView: boolean;
  active: boolean;
  score: SetupScore | null;
  factorReceipts: Record<FactorKey, Receipt> | null;
  receipt: Receipt | null;
  record?: TrackRecord;
  shortlisted: boolean;
  firstScanAt: number;
  now: number;
}) {
  const { ref, tick } = useVisibleLiveTick<HTMLTableRowElement>(symbol);
  const rr = riskReward(row);
  const buyStop = isBuyStop(row.plan, row.close);
  // The plan was made at the scan; check it against the live price (stale entry, broken stop, trigger out of reach).
  const status = tick ? planStatus(row.plan, row.close, tick.ltp, row.facts?.atr14 ?? NaN) : ({ kind: "ok" } as const);
  const newest = Math.max(0, ...idea.hits.map((entry) => entry.row.firstSeenAt ?? 0), row.firstSeenAt ?? 0) || undefined;
  const isNew = isNewSetup(newest, firstScanAt, now);
  return (
    <tr ref={ref} className={`${active ? "is-active" : ""} ${status.kind === "stop-broken" || status.kind === "moved" || status.kind === "far" ? "is-stale" : ""}`} onClick={() => openIdea(symbol, hit.screen.id)}>
      <td className="is-left" title={`${idea.name}${idea.industry ? ` · ${idea.industry}` : ""}`}>
        <span className="tx-scr-symbol">{symbol}</span>
        <NewBadge firstSeenAt={newest} firstScanAt={firstScanAt} now={now} />
        <ResultsBadge symbol={symbol} compact />
        {row.warnings?.length ? (
          <span className="tx-warn-dot" title={row.warnings.join("\n")}>
            !
          </span>
        ) : null}
        {idea.live && !isNew && <span className="tx-tag tx-tag-index">live</span>}
        <SymbolJumpChip symbol={symbol} compact />
      </td>
      <PriceCells tick={tick} close={idea.close} changePct={idea.changePct} priceClassName="col-price" />
      {allView ? (
        <td className="is-left" title={idea.hits.map((entry) => `${GROUP_LABEL[entry.screen.group]} · ${entry.screen.name}`).join("\n")}>
          <span className="tx-confluence">
            <span className={`tx-confluence-n is-${Math.min(idea.hits.length, 4)}`}>{idea.hits.length}</span>
            <span className={`tx-confluence-name tx-hz-${hit.screen.group}`}>{hit.screen.name}</span>
            <span className="tx-confluence-dots">
              {idea.groups.map((groupId) => (
                <span key={groupId} className={`tx-hz-dot tx-hz-${groupId}`} />
              ))}
            </span>
          </span>
        </td>
      ) : (
        <>
          <td className="col-extra">{Number.isFinite(row.volRatio) ? `${row.volRatio.toFixed(1)}×` : "—"}</td>
          <td className="col-extra">{row.deliveryPct !== null ? `${row.deliveryPct.toFixed(0)}%` : "—"}</td>
          <td className="col-extra">{Number.isFinite(row.rsi14) ? row.rsi14.toFixed(0) : "—"}</td>
          <td className="col-extra">{Number.isFinite(row.rsRank) ? row.rsRank : "—"}</td>
          <td className="is-left col-signals">
            <span className="tx-scr-tags">
              {row.tags.map((tag) => (
                <span key={tag} className="tx-tag">
                  {tag}
                </span>
              ))}
              {row.oi && <OiChip fact={row.oi} />}
              {row.options && <IvChip fact={row.options} />}
            </span>
          </td>
        </>
      )}
      <td title={status.kind === "ok" ? (buyStop ? "Buy-stop: enter only on a break above this price" : "Enter at the close") : status.detail}>
        {buyStop && <span className="tx-dim tx-plan-dir">↑ </span>}
        {formatPrice(row.plan.entry)}
        {status.kind !== "ok" && <span className={`tx-plan-status is-${status.kind}`} aria-label={status.detail}>{shortStatus(status)}</span>}
      </td>
      <td className="is-down">{formatPrice(row.plan.stop)}</td>
      <td className="is-up">{row.plan.target !== null ? formatPrice(row.plan.target) : "trail"}</td>
      <td>{rr !== null ? rr.toFixed(1) : "—"}</td>
      <td className="col-score">
        <ScoreChip score={score} receipts={factorReceipts} />
        {receipt && <ReceiptLink receipt={receipt} />}
      </td>
      <td className="col-track">
        <TrackCell record={record} />
      </td>
      <td className="tx-scr-actions">
        <button
          type="button"
          className="col-plan"
          title="Save this plan on the chart as a Long Position (P)"
          onClick={(event) => {
            event.stopPropagation();
            drawPlanOnChart(hit);
          }}
        >
          <Icons.long size={15} />
        </button>
        <button
          type="button"
          className={`tx-star ${shortlisted ? "is-on" : ""}`}
          title={shortlisted ? "Remove from shortlist (W)" : "Shortlist (W)"}
          aria-pressed={shortlisted}
          onClick={(event) => {
            event.stopPropagation();
            toggleShortlist(symbol);
          }}
        >
          <Icons.star size={15} filled={shortlisted} />
        </button>
      </td>
    </tr>
  );
}

function AllInfo({ records, sessions, live }: { records?: Record<string, TrackRecord>; sessions?: number; live: LiveRecordResponse | null }) {
  return (
    <>
      <div className="tx-scr-info-name">Finding a trade</div>
      <ol className="tx-scr-rules">
        <li>
          Start with stocks that match <strong>more than one screen</strong> — they sort to the top.
        </li>
        <li>
          Step through with <kbd>↑</kbd>/<kbd>↓</kbd> here, or <kbd>[</kbd>/<kbd>]</kbd> anywhere. The chart shows the entry, stop and target.
        </li>
        <li>Prefer setups whose rules have a good <strong>track record</strong> and R:R ≥ 1.5.</li>
        <li>Size it in the sidebar card so a stop-out costs only what you chose to risk.</li>
      </ol>
      <div className="tx-section-label">Track record · last {sessions ?? "…"} sessions</div>
      <table className="tx-scr-track">
        <thead>
          <tr>
            <th className="is-left">Screen</th>
            <th>Signals</th>
            <th title="Target first, of the signals that hit a side">Win</th>
            <th>Avg R</th>
          </tr>
        </thead>
        <tbody>
          {SCREENS.map((screen) => {
            const record = records?.[screen.id];
            return (
              <tr key={screen.id} title={record?.verdict}>
                <td className="is-left">
                  <span className={`tx-hz-dot tx-hz-${screen.group}`} /> {screen.name}
                </td>
                <td>{record ? record.signals : "…"}</td>
                <td className={record ? `tx-tone-${record.tone}` : ""}>
                  {record?.winShare !== null && record?.winShare !== undefined ? `${Math.round(record.winShare * 100)}%` : "—"}
                </td>
                <td className={record ? `tx-tone-${record.tone}` : ""}>
                  {record?.avgR !== null && record?.avgR !== undefined ? `${record.avgR >= 0 ? "+" : ""}${record.avgR.toFixed(2)}` : "—"}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className="tx-scr-note">
        Each past signal&apos;s plan is walked forward on daily bars: a bar touching both stop and target counts as the stop, gaps fill at the open, and trades
        still open after the holding period are marked to the close. Method adapted from the Day Trader skill&apos;s Time Machine. Today&apos;s index members, so
        survivorship bias applies. Not a prediction, not advice.
      </p>
      <LiveRecordTable live={live} />
    </>
  );
}

const liveTone = (record?: LiveScreenRecord) => (record?.avgNetPct === null || record?.avgNetPct === undefined ? "none" : record.avgNetPct > 0 ? "good" : "bad");

/** The BTST live record next to (and apart from) the backtested track record. */
function LiveRecordTable({ live }: { live: LiveRecordResponse | null }) {
  const screens = SCREENS.filter((screen) => screen.exit === "next-open");
  const since = Math.min(...screens.map((screen) => live?.screens[screen.id]?.since ?? Infinity));
  return (
    <>
      <div className="tx-section-label">Live record · BTST{Number.isFinite(since) ? ` · since ${formatDay(since)}` : ""}</div>
      <table className="tx-scr-track">
        <thead>
          <tr>
            <th className="is-left">Screen</th>
            <th>Trades</th>
            <th title="Share of settled trades with a positive net return">Win</th>
            <th title="Average return after costs, % of the entry">Avg net</th>
          </tr>
        </thead>
        <tbody>
          {screens.map((screen) => {
            const record = live?.screens[screen.id];
            const tone = liveTone(record);
            return (
              <tr key={screen.id} title={live ? liveRecordLine(record) : "Live record not loaded"}>
                <td className="is-left">
                  <span className={`tx-hz-dot tx-hz-${screen.group}`} /> {screen.name}
                </td>
                <td>{record ? record.trades : "…"}</td>
                <td className={`tx-tone-${tone}`}>{record?.winShare !== null && record?.winShare !== undefined ? `${Math.round(record.winShare * 100)}%` : "—"}</td>
                <td className={`tx-tone-${tone}`}>{record?.avgNetPct !== null && record?.avgNetPct !== undefined ? signedPct(record.avgNetPct) : "—"}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className="tx-scr-note">
        Recorded by the server from the screener&apos;s live runs: every BTST match seen 3:10–3:25 PM, bought at the last price seen by 3:25 and sold at the next
        session&apos;s open, net of costs{live ? ` (${live.costs.label})` : ""}. Nothing is replayed afterwards, so there&apos;s no hindsight — but it only covers the days the
        server was running the screener in that window.
      </p>
    </>
  );
}

/** One BTST screen's live record and its latest settled trades. */
function ScreenLiveRecord({ screenId, live }: { screenId: string; live: LiveRecordResponse | null }) {
  const record = live?.screens[screenId];
  const recent = (live?.recent ?? []).filter((trade) => trade.screenId === screenId).slice(0, 8);
  return (
    <>
      <div className="tx-section-label">Live record · no hindsight</div>
      <div className={`tx-scr-verdict tx-tone-${liveTone(record)}`}>
        {live ? liveRecordLine(record) : "Live record: not loaded"}.
        {record?.avgGrossPct !== null && record?.avgGrossPct !== undefined && ` Avg gross ${signedPct(record.avgGrossPct)}.`}
        {record?.gapStops ? ` ${record.gapStops} opened through the stop.` : ""}
      </div>
      {recent.length > 0 && (
        <table className="tx-scr-track">
          <thead>
            <tr>
              <th className="is-left">Day</th>
              <th className="is-left">Stock</th>
              <th title="Last price seen by 3:25 PM">Entry</th>
              <th title="Next session's open">Open</th>
              <th title="After costs">Net</th>
            </tr>
          </thead>
          <tbody>
            {recent.map((trade) => (
              <tr key={`${trade.day}:${trade.symbol}`} title={trade.settled?.gapStop ? "Opened at or below the stop" : undefined}>
                <td className="is-left">{formatDay(trade.day)}</td>
                <td className="is-left">{trade.symbol}</td>
                <td>{formatPrice(trade.entryPrice)}</td>
                <td>{trade.settled ? formatPrice(trade.settled.exitPrice) : "—"}</td>
                <td className={trade.settled ? `tx-tone-${trade.settled.netPct > 0 ? "good" : "bad"}` : ""}>{trade.settled ? signedPct(trade.settled.netPct) : "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  );
}

function ScreenInfo({ screenId, record, sessions, live, evidence }: { screenId: string; record?: TrackRecord; sessions?: number; live: LiveRecordResponse | null; evidence?: ScreenEvidence }) {
  const screen = SCREEN_MAP[screenId];
  const group = SCREEN_GROUPS.find((entry) => entry.id === screen.group) ?? SCREEN_GROUPS[0];
  return (
    <>
      <div className="tx-scr-info-name">{screen.name}</div>
      <div className="tx-scr-info-horizon">
        {screen.horizon} · {screen.basis === "eod" ? "last completed session" : "includes today's live candle in market hours"}
      </div>
      <p>{screen.summary}</p>
      {evidence && (
        <>
          <div className="tx-section-label">5-year test · net of costs</div>
          <div className={`tx-scr-verdict tx-tone-${hasEdge(evidence) ? "good" : evidence.verdict === "few" ? "none" : "bad"}`}>
            <strong>{VERDICT_LABEL[evidence.verdict]}.</strong> NIFTY above its 200-day average: {signedR(evidence.up.mean)} a trade over {evidence.up.n} trades
            {evidence.up.t !== null && ` (t ${evidence.up.t.toFixed(1)})`}; below it: {signedR(evidence.down.mean)} over {evidence.down.n}. Last 12 months {signedR(evidence.all.recent.mean)}.
            {evidence.all.score && ` The score ${evidence.all.score.ranks ? "does" : "doesn't"} pick better trades.`}
          </div>
        </>
      )}
      {record && screen.exit === "next-open" && <div className="tx-section-label">Track record · backtest, last {sessions} sessions</div>}
      {record && (
        <div className={`tx-scr-verdict tx-tone-${record.tone}`}>
          <strong>{record.verdict}</strong> {record.signals} signals in the last {sessions} sessions: {record.target} target, {record.stop} stop, {record.open} open.
          {record.avgR !== null && ` Avg ${record.avgR >= 0 ? "+" : ""}${record.avgR.toFixed(2)} R.`}
          {record.winShare !== null && record.breakEven !== null &&
            ` Target first ${Math.round(record.winShare * 100)}% vs ${Math.round(record.breakEven * 100)}% needed at ${record.planR}R.`}
        </div>
      )}
      {screen.exit === "next-open" && <ScreenLiveRecord screenId={screenId} live={live} />}
      <div className="tx-section-label">Rules (all must pass)</div>
      <ul className="tx-scr-rules">
        {screen.rules.map((rule) => (
          <li key={rule.label}>{rule.label}</li>
        ))}
      </ul>
      <p className="tx-scr-note">{group.note}</p>
      <div className="tx-section-label">Sources</div>
      <ul className="tx-scr-sources">
        {screen.sources.map((source) => (
          <li key={source.label}>
            {source.url ? (
              <a href={source.url} target="_blank" rel="noreferrer">
                {source.label}
              </a>
            ) : (
              source.label
            )}
          </li>
        ))}
      </ul>
      <p className="tx-scr-note">Educational screens, not investment advice. Levels are mechanical starting points — check the chart.</p>
    </>
  );
}
