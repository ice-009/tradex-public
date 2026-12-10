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
import { grade, type SetupScore } from "@/core/screener/score";
import { ResultsBadge } from "./MarketPanel";
import { Icons } from "./icons";
import { useVisibleLiveTick } from "./LivePrice";
import { TradeCard, TradeDetail } from "./trade/TradeCard";
import { rCell } from "./trade/tradeModel";
import { isBuyStop, planStatus } from "@/core/screener/planStatus";
import { isNewSetup } from "@/core/screener/fresh";
import { BTST_WINDOW, mutedReason } from "@/core/screener/btstAlerts";
import { liveRecordLine, signedPct, type LiveScreenRecord } from "@/core/screener/liveRecord";
import { dayLabel } from "@/core/reference/timeMachine";
import { requestAlertPermission } from "./Alerts";
import type { LiveRecordResponse, ScreenerResponse, TrackResult } from "@/contracts/api";
import { useEvidenceScreens } from "@/client/planFeed";
import { VERDICT_LABEL, signedR, type ScreenEvidence } from "@/core/plan/evidence";
import {
  Button,
  DataTable,
  Disclosure,
  EmptyState,
  Glyph,
  IconButton,
  InfoTip,
  PanelHeader,
  Pill,
  Section,
  Select,
  Stat,
  StatRow,
  TabPanel,
  Tabs,
  cx,
  type Tone,
} from "./kit";
import { gradeTone, planBar, regimeTone, scoreFill, verdictMark } from "./exploreModel";
import "./explore.css";

// Explore (the screener), on the UI kit (#148): a PanelHeader whose tabs are the
// horizons, one filter row (search, sector, R:R, "More filters"), and a
// DataTable whose cells are small graphics: a setup pill with its horizon
// marker, a risk/reward bar, a score bar. Every explanation sits behind an ⓘ or
// the "How this works" side panel.

const UNIVERSES = [
  { value: "nifty50", label: "Nifty 50" },
  { value: "nifty200", label: "Nifty 200" },
  { value: "fno", label: "F&O stocks" },
  { value: "nifty500", label: "Nifty 500" },
];

const MIN_RR_OPTIONS = [0, 1.5, 2, 3];
const TABS_ID = "explore-views";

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

const evidenceTitle = (evidence: ScreenEvidence) =>
  `${VERDICT_LABEL[evidence.verdict]}: ${signedR(evidence.up.mean)} a trade with NIFTY above its 200-day average (${evidence.up.n} trades), ${signedR(evidence.down.mean)} below it (${evidence.down.n}).`;

const trackTone = (tone: TrackRecord["tone"]): Tone => (tone === "good" ? "pos" : tone === "bad" ? "neg" : tone === "flat" ? "warn" : "neutral");

function TrackCell({ record }: { record?: TrackRecord }) {
  if (!record) return <span className="ex-dim">…</span>;
  if (!record.signals) return <span className="ex-dim">—</span>;
  const share = record.winShare !== null ? `${Math.round(record.winShare * 100)}%` : `${(record.avgR ?? 0) >= 0 ? "+" : ""}${(record.avgR ?? 0).toFixed(2)}R`;
  return (
    <span
      className={`tx-tone tone-${trackTone(record.tone)}`}
      title={`${record.verdict} ${record.signals} past signals: ${record.target} target first, ${record.stop} stop first, ${record.open} still open. Avg ${(record.avgR ?? 0).toFixed(2)} R.`}
    >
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
  // The row whose TradeCard preview is open under it (#162): a click opens it, a second click closes it.
  const [preview, setPreview] = useState<string | null>(null);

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

  // Keep the active row in view while stepping (block "nearest" scrolls only the table).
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
    // Keys on a row's own buttons (Enter, Space) are theirs.
    if (event.target instanceof HTMLElement && event.target.closest("button, a")) return;
    const key = event.key.toLowerCase();
    const current = lines.find((line) => line.symbol === activeSymbol);
    if (key === "arrowdown" || key === "j") step(1);
    else if (key === "arrowup" || key === "k") step(-1);
    else if (key === "w" && current) toggleShortlist(current.symbol);
    else if (key === "p" && current) drawPlanOnChart(current.hit);
    else if (key === "enter" && current) setPreview(preview === current.symbol ? null : current.symbol);
    else return;
    // Keep these keys away from the chart's pan/zoom and the type-to-search shortcut.
    event.preventDefault();
    event.stopPropagation();
  };

  const setSortKey = (key: SortKey) =>
    setSort((current) => (current.key === key ? { key, dir: current.dir === 1 ? -1 : 1 } : { key, dir: key === "symbol" ? 1 : -1 }));
  const toggleSort = (key: "sector" | "since") => setSort(sort.key === key ? { key: "setupScore", dir: -1 } : { key, dir: -1 });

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

  const header = (key: SortKey, label: string, className = "is-num", title?: string) => (
    <th className={className} title={title} aria-sort={sort.key === key ? (sort.dir === 1 ? "ascending" : "descending") : undefined}>
      <button type="button" className="ex-sort" onClick={() => setSortKey(key)}>
        {label}
        {sort.key === key && <span aria-hidden="true">{sort.dir === 1 ? "▲" : "▼"}</span>}
      </button>
    </th>
  );

  const progress = data?.progress;

  // New setups: appeared after the day's first scan, within the last 30 minutes.
  const now = data?.asOf?.computedAt ?? 0;
  const firstScanAt = useMemo(() => {
    const times = Object.values(data?.results ?? {}).flatMap((rows) => rows.map((row) => row.firstSeenAt ?? Infinity));
    return times.length ? Math.min(...times) : 0;
  }, [data]);
  const newCount = lines.filter(({ idea, row }) => idea.hits.some((entry) => isNewSetup(entry.row.firstSeenAt, firstScanAt, now)) || isNewSetup(row.firstSeenAt, firstScanAt, now)).length;

  const groupCount = (id: string) => [...ideas.values()].filter((idea) => idea.hits.some((hit) => hit.screen.group === id && visible.has(hit.screen.id))).length;
  const allCount = [...ideas.values()].filter((idea) => idea.hits.some((hit) => visible.has(hit.screen.id))).length;
  const filtersActive = Boolean(query || prefs.sector || prefs.minRR || prefs.watchlistOnly);
  const clearFilters = () => {
    setQuery("");
    updateScreener({ sector: "", minRR: 0, watchlistOnly: false });
  };
  const moreOn = [sort.key === "sector", sort.key === "since", prefs.btstAlerts, prefs.showAllScreens && Boolean(evidence), prefs.watchlistOnly].filter(Boolean).length;
  const tab = allView ? "all" : group.id;
  const hiddenScreens = evidence ? SCREENS.length - SCREENS.filter((entry) => hasEdge(evidence[entry.id])).length : 0;

  let body: React.ReactNode;
  if (!data) body = <EmptyState kind="loading" title="Loading ideas" />;
  else if (data.status === "error")
    body = (
      <EmptyState kind="error" title="No screener data yet" onRetry={loading ? undefined : refreshScreener}>
        {data.error}
      </EmptyState>
    );
  else if (data.status === "syncing")
    body = (
      <EmptyState kind="loading" title="Building daily history">
        {progress?.queued ? `Hub downloading ${progress.queued} symbol${progress.queued === 1 ? "" : "s"}` : progress?.total ? `${progress.done} of ${progress.total} stocks` : "Five years of daily bars"}
      </EmptyState>
    );
  else if (!lines.length)
    body = filtersActive ? (
      <EmptyState
        title="Nothing matches"
        action={
          <Button size="sm" onClick={clearFilters}>
            Clear filters
          </Button>
        }
      />
    ) : (
      <EmptyState title="No setups right now">{`No ${data.universe?.label ?? "stock"} ${allView ? "matches a screen" : "passes every rule"}.`}</EmptyState>
    );
  else
    body = (
      <div className="ex-table" ref={tableRef} tabIndex={0} onKeyDown={onTableKey} aria-label="Trade ideas: ↑/↓ to step, Enter to preview, W to shortlist, P to plan">
        <DataTable caption="Trade ideas">
          <thead>
            <tr>
              {header("symbol", "Symbol", "is-sticky")}
              <th className="is-num ex-col-price">Price</th>
              {header("changePct", "Chg%")}
              {allView ? (
                header("setups", "Setups", "", "How many screens this stock matches, then how well its best setup has done")
              ) : (
                <>
                  {header("volRatio", screen.id === "pos-base-breakout" ? "Vol×50D" : "Vol×20D", "is-num ex-col-extra")}
                  {header("deliveryPct", "Deliv%", "is-num ex-col-extra")}
                  {header("rsi14", "RSI", "is-num ex-col-extra")}
                  {header("rsRank", "RS", "is-num ex-col-extra")}
                  <th className="ex-col-signals">Signals</th>
                </>
              )}
              <th className="is-num">Entry</th>
              <th className="is-num">Stop</th>
              <th className="is-num">Target</th>
              {header("rr", "R:R", "ex-col-rr", "Risk (red) against reward (green), and reward ÷ risk")}
              {header("setupScore", "Score", "ex-col-score", "Setup score out of 100: trend, relative strength, accumulation, pattern, reward:risk, stop distance, extension, track record, minus penalties")}
              {header("track", "Track", "is-num ex-col-track", "Past signals of this setup: share that hit the target before the stop (or avg R for trailing exits)")}
              <th className="ex-col-actions">
                <span className="tx-sr-only">Actions</span>
              </th>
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
                previewed={preview === symbol}
                onPreview={() => setPreview(preview === symbol ? null : symbol)}
              />
            ))}
          </tbody>
        </DataTable>
      </div>
    );

  return (
    <section className="tx-scr ex-panel" aria-label="Explore" style={{ height: prefs.maximized ? undefined : `min(${prefs.height}px, 42vh)` }}>
      <div className="tx-scr-resize" onPointerDown={onResizeStart} onPointerMove={onResizeMove} onPointerUp={() => (dragRef.current = null)} />

      <PanelHeader
        title="Explore"
        tabs={
          <Tabs
            id={TABS_ID}
            label="Horizons"
            items={[
              { value: "all", label: "All setups", count: ideas.size ? allCount : null },
              ...SCREEN_GROUPS.map((entry) => ({ value: entry.id as string, label: entry.label, count: ideas.size ? groupCount(entry.id) : null })),
            ]}
            value={tab}
            onChange={(value) => {
              if (value === "all") return updateScreener({ group: "all" });
              updateScreener({
                group: value,
                screenId:
                  screen.group === value ? screen.id : ((SCREENS.find((s) => s.group === value && visible.has(s.id)) ?? SCREENS.find((s) => s.group === value))?.id ?? prefs.screenId),
              });
            }}
          />
        }
        actions={
          <>
            <Select label="Universe" hideLabel size="sm" className="ex-universe" options={UNIVERSES} value={prefs.universe} onChange={(universe) => updateScreener({ universe })} />
            {data?.regime && (
              <Pill
                tone={regimeTone(data.regime.state)}
                dot
                className="ex-regime"
                title={[
                  `Market regime: ${data.regime.label}`,
                  ...data.regime.reasons,
                  data.regime.state === "healthy" ? "Long setups get no penalty." : `Long setups lose ${data.regime.state === "risk-off" ? 10 : 4} points.`,
                  data.ban ? (data.ban.available ? `F&O ban today: ${data.ban.symbols.length ? data.ban.symbols.join(", ") : "none"}` : "F&O ban list: not available from the hub yet") : "",
                ]
                  .filter(Boolean)
                  .join("\n")}
              >
                <span className="ex-pill-text">{data.regime.label}</span>
              </Pill>
            )}
            <Freshness data={data} />
            {data?.timeMachine && (
              <span data-testid="screener-as-of" className="ex-asof" title={data.timeMachine.notes.join("\n")}>
                <Pill tone="accent" icon={<Glyph.clock size={12} />}>
                  As of {dayLabel(data.timeMachine.day)} close{data.timeMachine.notes.length ? ` · ${data.timeMachine.notes.length}` : ""}
                </Pill>
              </span>
            )}
            <IconButton size="sm" label="How this works" icon={<Glyph.book size={15} />} pressed={prefs.showInfo} onClick={() => updateScreener({ showInfo: !prefs.showInfo })} />
            <IconButton size="sm" label="Refresh" icon={<Glyph.refresh size={15} />} disabled={loading} onClick={refreshScreener} />
          </>
        }
      />

      {data?.status === "syncing" && progress?.total ? (
        <div className="ex-progress" role="progressbar" aria-label="Sync progress" aria-valuemin={0} aria-valuemax={progress.total} aria-valuenow={progress.done}>
          <div style={{ width: `${Math.round((progress.done / progress.total) * 100)}%` }} />
        </div>
      ) : null}

      <div className="ex-bar tx-toolbar">
        {!allView && (
          <div className="ex-screens tx-toolbar" role="group" aria-label="Screen">
            {SCREENS.filter((entry) => entry.group === group.id && (visible.has(entry.id) || entry.id === screen.id)).map((entry) => {
              const count = data?.results?.[entry.id]?.length;
              const verdict = evidence?.[entry.id];
              const mark = verdict ? verdictMark(verdict.verdict) : null;
              return (
                <Button
                  key={entry.id}
                  size="sm"
                  className="ex-screen"
                  pressed={entry.id === screen.id}
                  onClick={() => updateScreener({ screenId: entry.id })}
                  title={`${entry.summary}${verdict ? `\n\n${evidenceTitle(verdict)}` : ""}`}
                >
                  {entry.name}
                  {mark && (
                    <span className={`ex-verdict tx-tone tone-${mark.tone}`} aria-label={mark.short}>
                      {mark.mark}
                    </span>
                  )}
                  <span className="tx-tab-count">{count ?? "–"}</span>
                </Button>
              );
            })}
          </div>
        )}
        <div className="ex-filters tx-toolbar">
          <label className="ex-search">
            <Icons.search size={13} />
            <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Symbol or name" aria-label="Filter symbol or name" />
          </label>
          <Select label="Sector" size="sm" className="ex-sector" options={[{ value: "", label: "All" }, ...sectors.map((sector) => ({ value: sector, label: sector }))]} value={prefs.sector} onChange={(sector) => updateScreener({ sector })} />
          <Select
            label="Minimum reward to risk"
            shortLabel="R:R"
            size="sm"
            options={MIN_RR_OPTIONS.map((value) => ({ value, label: value ? `≥ ${value}` : "Any" }))}
            value={prefs.minRR}
            onChange={(minRR) => updateScreener({ minRR })}
          />
          {filtersActive && (
            <Button size="sm" variant="ghost" onClick={clearFilters}>
              Clear
            </Button>
          )}
          {allView && (
            <span className="ex-legend" aria-label="Horizon colours">
              {SCREEN_GROUPS.map((entry) => (
                <span key={entry.id} className={`ex-legend-item tx-hz-${entry.id}`}>
                  {entry.label}
                </span>
              ))}
            </span>
          )}
          <Disclosure
            className="ex-more"
            summary={
              <>
                More filters
                {moreOn > 0 && <span className="tx-tab-count">{moreOn}</span>}
              </>
            }
          >
            <div className="tx-toolbar">
              <Button
                size="sm"
                pressed={sort.key === "sector"}
                title="Sort by sector strength: stocks in the strongest sectors (their sector index's 1-month return, ranked) first. Context only: sector momentum showed no edge after costs in the Signal Lab (issue #30)."
                onClick={() => toggleSort("sector")}
              >
                Strong sectors
              </Button>
              <Button
                size="sm"
                pressed={sort.key === "since"}
                disabled={!newCount && sort.key !== "since"}
                title="Setups that appeared in the last 30 minutes (not the ones from the open). Click to sort newest first."
                onClick={() => toggleSort("since")}
              >
                {newCount ? `${newCount} new` : "Newest"}
              </Button>
              <Button
                size="sm"
                icon={<Icons.bell size={13} />}
                pressed={prefs.btstAlerts}
                title={btstAlertsTitle(track, liveRecord)}
                onClick={() => {
                  if (!prefs.btstAlerts) requestAlertPermission();
                  updateScreener({ btstAlerts: !prefs.btstAlerts });
                }}
              >
                BTST alerts
              </Button>
              {evidence && (
                <Button
                  size="sm"
                  pressed={prefs.showAllScreens}
                  onClick={() => updateScreener({ showAllScreens: !prefs.showAllScreens })}
                  title={`Also list the ${hiddenScreens} screens that showed no edge (or too few signals) in the 5-year test`}
                >
                  Show all screens
                </Button>
              )}
              <Button size="sm" icon={<Icons.star size={13} filled={prefs.watchlistOnly} />} pressed={prefs.watchlistOnly} title="Only stocks you've shortlisted (your watchlist)" onClick={() => updateScreener({ watchlistOnly: !prefs.watchlistOnly })}>
                Shortlist
              </Button>
            </div>
          </Disclosure>
        </div>
      </div>

      <TabPanel tabsId={TABS_ID} value={tab} className="ex-body">
        <div className="ex-main">{body}</div>
        {prefs.showInfo && (
          <aside className="ex-info" aria-label="How this works">
            <IconButton size="sm" className="ex-info-close" label="Close" icon={<Glyph.close size={14} />} onClick={() => updateScreener({ showInfo: false })} />
            {allView ? (
              <AllInfo records={records} sessions={track?.sessions} live={liveRecord} />
            ) : (
              <ScreenInfo screenId={screen.id} record={records?.[screen.id]} sessions={track?.sessions} live={liveRecord} evidence={evidence?.[screen.id]} />
            )}
          </aside>
        )}
      </TabPanel>
    </section>
  );
}

/** How fresh the screen is, as one pill: live, last close, end of day, syncing or no data. The detail is in its tooltip. */
function Freshness({ data }: { data: ScreenerResponse | null }) {
  if (!data) return null;
  if (data.status === "error") return <Pill tone="neg">No data</Pill>;
  if (data.status === "syncing") {
    const progress = data.progress;
    return (
      <Pill tone="neutral" icon={<span className="tx-spinner tx-spinner-sm" aria-hidden="true" />} title={progress?.message}>
        Syncing{progress?.total ? ` ${progress.done}/${progress.total}` : ""}
      </Pill>
    );
  }
  if (!data.asOf) return null;
  const asOf = data.asOf;
  const stocks = `${data.universe?.covered}/${data.universe?.count} stocks · EOD ${formatDay(asOf.eodDate)}`;
  const updating = data.syncing ? <span className="tx-spinner tx-spinner-sm" aria-hidden="true" /> : undefined;
  if (asOf.stale)
    return (
      <Pill
        tone="warn"
        dot
        icon={updating}
        title={`${stocks}\nMarket is open but no live prices are arriving from the Market Data Hub (its broker is disconnected or today's budget is used up): the screens show the last close.`}
      >
        <span className="ex-pill-text">Last close</span>
      </Pill>
    );
  if (asOf.live && asOf.quotesAt)
    return (
      <Pill tone="pos" dot icon={updating} title={`${stocks}${liveStatus(asOf)}`}>
        <span className="ex-pill-text">Live</span>
      </Pill>
    );
  return (
    <Pill tone="neutral" icon={updating} title={stocks}>
      EOD {formatDay(asOf.eodDate)}
    </Pill>
  );
}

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

const STATUS_TONE: Record<Exclude<ReturnType<typeof planStatus>, { kind: "ok" }>["kind"], Tone> = { "stop-broken": "neg", triggered: "pos", far: "warn", moved: "warn" };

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

/** "· live · quotes 40 s old, refresh ~1 min" for the freshness pill's tooltip. */
function liveStatus(asOf: NonNullable<ScreenerResponse["asOf"]>): string {
  if (!asOf.live || !asOf.quotesAt) return "";
  const age = Math.max(0, Math.round((asOf.computedAt - asOf.quotesAt) / 1000));
  const pace = asOf.paceMs ? (asOf.paceMs >= 60_000 ? `${Math.round(asOf.paceMs / 60_000)} min` : `${Math.round(asOf.paceMs / 1000)} s`) : null;
  return `\nLive quotes ${age} s old${pace ? `, refresh ~${pace}` : ""}${asOf.fromTicks ? ` · ${asOf.fromTicks} on ticks` : ""}`;
}

/** Risk (red) against reward (green) on one bar, then reward ÷ risk. */
function PlanBarCell({ plan, rr }: { plan: ScreenerRow["plan"]; rr: number | null }) {
  const bar = planBar(plan);
  const text = rr !== null ? rr.toFixed(1) : "—";
  if (!bar) return <span className="ex-dim">{text}</span>;
  return (
    <span className="ex-rr">
      <span className="ex-rr-bar" role="img" aria-label={bar.rr !== null ? `Reward ${bar.rr.toFixed(1)} times the risk` : "Trailing exit: risk only"}>
        <i className="is-risk" style={{ flexGrow: bar.risk }} />
        {bar.reward > 0 ? <i className="is-reward" style={{ flexGrow: bar.reward }} /> : <i className="is-trail" style={{ flexGrow: 1.5 }} />}
      </span>
      <span className="ex-rr-value">{text}</span>
    </span>
  );
}

/** The score as a bar coloured by its grade, then the grade chip (its tooltip lists the points). */
function ScoreCell({ score, receipts, receipt }: { score: SetupScore | null; receipts: Record<FactorKey, Receipt> | null; receipt: Receipt | null }) {
  return (
    <span className="ex-score">
      {score && (
        <span className="ex-score-bar" aria-hidden="true">
          <i className={`tone-${gradeTone(grade(score.total).tone)}`} style={{ width: `${scoreFill(score.total) * 100}%` }} />
        </span>
      )}
      <ScoreChip score={score} receipts={receipts} />
      {receipt && <ReceiptLink receipt={receipt} />}
    </span>
  );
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
  previewed,
  onPreview,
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
  previewed: boolean;
  onPreview: () => void;
}) {
  const { ref, tick } = useVisibleLiveTick<HTMLTableRowElement>(symbol);
  const rr = riskReward(row);
  const buyStop = isBuyStop(row.plan, row.close);
  // The plan was made at the scan; check it against the live price (stale entry, broken stop, trigger out of reach).
  const status = tick ? planStatus(row.plan, row.close, tick.ltp, row.facts?.atr14 ?? NaN) : ({ kind: "ok" } as const);
  const newest = Math.max(0, ...idea.hits.map((entry) => entry.row.firstSeenAt ?? 0), row.firstSeenAt ?? 0) || undefined;
  const isNew = isNewSetup(newest, firstScanAt, now);
  const price = tick?.ltp ?? idea.close;
  const change = tick ? tick.chp : idea.changePct;
  const stale = status.kind === "stop-broken" || status.kind === "moved" || status.kind === "far";
  const more = idea.hits.length - 1;
  return (
    <>
      <tr
        ref={ref}
        className={cx("is-clickable", active && "is-active", stale && "ex-stale")}
        aria-expanded={previewed}
        onClick={() => {
          openIdea(symbol, hit.screen.id);
          onPreview();
        }}
      >
        <td className="is-sticky ex-sym" title={`${idea.name}${idea.industry ? ` · ${idea.industry}` : ""}`}>
          <span className="tx-scr-symbol">{symbol}</span>
          {isNew && newest ? (
            <Pill tone="accent" title={`New setup: first matched at ${new Date(newest).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Asia/Kolkata" })}`}>
              New
            </Pill>
          ) : null}
          <ResultsBadge symbol={symbol} compact />
          {row.warnings?.length ? (
            <span className="ex-warn" role="img" aria-label="Warnings" title={row.warnings.join("\n")}>
              <Glyph.warning size={13} />
            </span>
          ) : null}
          {idea.live && !isNew && (
            <Pill tone="pos" dot title="Includes today's live candle">
              Live
            </Pill>
          )}
          <SymbolJumpChip symbol={symbol} compact />
        </td>
        <td className="is-num ex-col-price" title={tick ? `Live · ${new Date(tick.ts).toLocaleTimeString("en-IN", { hour12: false })}` : "From the last screener scan"}>
          {formatPrice(price)}
        </td>
        <td className={`is-num tx-tone tone-${change > 0 ? "pos" : change < 0 ? "neg" : "neutral"}`}>
          {change >= 0 ? "+" : ""}
          {change.toFixed(2)}%
        </td>
        {allView ? (
          <td className="ex-col-setups" title={idea.hits.map((entry) => `${GROUP_LABEL[entry.screen.group]} · ${entry.screen.name}`).join("\n")}>
            <span className="ex-setups">
              <span className={`ex-setup tx-hz-${hit.screen.group}`}>
                <span className="ex-setup-name">{hit.screen.name}</span>
              </span>
              {more > 0 && <span className="ex-setup-more">+{more}</span>}
            </span>
          </td>
        ) : (
          <>
            <td className="is-num ex-col-extra">{Number.isFinite(row.volRatio) ? `${row.volRatio.toFixed(1)}×` : "—"}</td>
            <td className="is-num ex-col-extra">{row.deliveryPct !== null ? `${row.deliveryPct.toFixed(0)}%` : "—"}</td>
            <td className="is-num ex-col-extra">{Number.isFinite(row.rsi14) ? row.rsi14.toFixed(0) : "—"}</td>
            <td className="is-num ex-col-extra">{Number.isFinite(row.rsRank) ? row.rsRank : "—"}</td>
            <td className="ex-col-signals">
              <span className="ex-tags">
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
        <td className="is-num" title={status.kind === "ok" ? (buyStop ? "Buy-stop: enter only on a break above this price" : "Enter at the close") : status.detail}>
          <span className="ex-entry">
            {status.kind !== "ok" && (
              <Pill tone={STATUS_TONE[status.kind]} className="ex-plan-status">
                {shortStatus(status)}
              </Pill>
            )}
            {buyStop && (
              <span className="ex-dim ex-buystop" aria-label="Buy-stop">
                ↑
              </span>
            )}
            {formatPrice(row.plan.entry)}
          </span>
        </td>
        <td className="is-num tx-tone tone-neg">{formatPrice(row.plan.stop)}</td>
        <td className="is-num tx-tone tone-pos">{row.plan.target !== null ? formatPrice(row.plan.target) : "trail"}</td>
        <td className="ex-col-rr">
          <PlanBarCell plan={row.plan} rr={rr} />
        </td>
        <td className="ex-col-score">
          <ScoreCell score={score} receipts={factorReceipts} receipt={receipt} />
        </td>
        <td className="is-num ex-col-track">
          <TrackCell record={record} />
        </td>
        <td className="ex-col-actions">
          <span className="ex-actions">
            <IconButton
              size="sm"
              className="ex-plan-btn"
              label="Save this plan on the chart as a Long Position (P)"
              icon={<Icons.long size={15} />}
              onClick={(event) => {
                event.stopPropagation();
                drawPlanOnChart(hit);
              }}
            />
            <IconButton
              size="sm"
              className="ex-star"
              label={shortlisted ? "Remove from shortlist (W)" : "Shortlist (W)"}
              pressed={shortlisted}
              icon={<Icons.star size={15} filled={shortlisted} />}
              onClick={(event) => {
                event.stopPropagation();
                toggleShortlist(symbol);
              }}
            />
          </span>
        </td>
      </tr>
      {previewed && (
        <tr className="ex-preview">
          <td colSpan={99}>
            <IdeaPreview symbol={symbol} hit={hit} row={row} rr={rr} last={tick?.ltp ?? null} buyStop={buyStop} score={score} record={record} />
          </td>
        </tr>
      )}
    </>
  );
}

/** An Explore row's TradeCard preview (#162): the setup as a trade, its bar with the price now, R:R; signals, score and track record behind the chevron. Sized in Today's plan, not here. */
function IdeaPreview({ symbol, hit, row, rr, last, buyStop, score, record }: { symbol: string; hit: SetupHit; row: ScreenerRow; rr: number | null; last: number | null; buyStop: boolean; score: SetupScore | null; record?: TrackRecord }) {
  return (
    <TradeCard
      as="div"
      className="ex-preview-card"
      symbol={symbol}
      side="long"
      instrument="futures"
      status="idea"
      meta={`${GROUP_LABEL[hit.screen.group]} · ${hit.screen.name}`}
      defaultExpanded
      levels={{ stop: row.plan.stop, entry: row.plan.entry, target: row.plan.target, last, entryName: buyStop ? "Buy-stop" : "Entry", exitText: row.plan.target === null ? "Trail" : undefined }}
      r={rCell("planned", rr)}
      size={null}
      action={
        <Button size="sm" icon={<Icons.long size={14} />} onClick={() => drawPlanOnChart(hit)} title="Save this plan on the chart as a Long Position (P)">
          Save on chart
        </Button>
      }
      details={
        <>
          <TradeDetail label="Exit">{row.plan.exit}</TradeDetail>
          {row.tags.length > 0 && <TradeDetail label="Signals">{row.tags.join(" · ")}</TradeDetail>}
          {score && <TradeDetail label="Score">{`${score.total} / 100 · ${grade(score.total).letter}`}</TradeDetail>}
          {record && <TradeDetail label="Track">{record.verdict}</TradeDetail>}
          {row.warnings?.length ? <TradeDetail label="Warnings">{row.warnings.join(" · ")}</TradeDetail> : null}
        </>
      }
    />
  );
}

const meanTone = (mean: number | null): Tone => (mean === null ? "neutral" : mean > 0 ? "pos" : "neg");
const pctText = (share: number | null | undefined) => (share !== null && share !== undefined ? `${Math.round(share * 100)}%` : "—");
const rText = (value: number | null | undefined) => (value !== null && value !== undefined ? `${value >= 0 ? "+" : ""}${value.toFixed(2)}` : "—");

function AllInfo({ records, sessions, live }: { records?: Record<string, TrackRecord>; sessions?: number; live: LiveRecordResponse | null }) {
  return (
    <div className="tx-stack">
      <Section title="Finding a trade" variant="plain">
        <ol className="ex-steps">
          <li>
            Start with stocks on <strong>several screens</strong>
          </li>
          <li>
            Step with <kbd>↑</kbd>/<kbd>↓</kbd> here, <kbd>[</kbd>/<kbd>]</kbd> anywhere
          </li>
          <li>
            Prefer a good <strong>track record</strong>, R:R ≥ 1.5
          </li>
          <li>Size it in the sidebar card</li>
        </ol>
      </Section>
      <Section
        title="Track record"
        variant="plain"
        meta={`${sessions ?? "…"} sessions`}
        info="Each past signal's plan is walked forward on daily bars: a bar touching both stop and target counts as the stop, gaps fill at the open, and trades still open after the holding period are marked to the close. Method adapted from the Day Trader skill's Time Machine. Today's index members, so survivorship bias applies. Not a prediction, not advice."
      >
        <DataTable dense caption="Track record by screen">
          <thead>
            <tr>
              <th>Screen</th>
              <th className="is-num">Signals</th>
              <th className="is-num" title="Target first, of the signals that hit a side">
                Win
              </th>
              <th className="is-num">Avg R</th>
            </tr>
          </thead>
          <tbody>
            {SCREENS.map((screen) => {
              const record = records?.[screen.id];
              const tone = record ? trackTone(record.tone) : "neutral";
              return (
                <tr key={screen.id} title={record?.verdict}>
                  <td className="ex-info-screen">
                    <span className={`ex-setup tx-hz-${screen.group}`}>
                      <span className="ex-setup-name">{screen.name}</span>
                    </span>
                  </td>
                  <td className="is-num">{record ? record.signals : "…"}</td>
                  <td className={`is-num tx-tone tone-${tone}`}>{pctText(record?.winShare)}</td>
                  <td className={`is-num tx-tone tone-${tone}`}>{rText(record?.avgR)}</td>
                </tr>
              );
            })}
          </tbody>
        </DataTable>
      </Section>
      <LiveRecordTable live={live} />
    </div>
  );
}

const liveTone = (record?: LiveScreenRecord): Tone => (record?.avgNetPct === null || record?.avgNetPct === undefined ? "neutral" : record.avgNetPct > 0 ? "pos" : "neg");

/** The BTST live record next to (and apart from) the backtested track record. */
function LiveRecordTable({ live }: { live: LiveRecordResponse | null }) {
  const screens = SCREENS.filter((screen) => screen.exit === "next-open");
  const since = Math.min(...screens.map((screen) => live?.screens[screen.id]?.since ?? Infinity));
  return (
    <Section
      title="Live record · BTST"
      variant="plain"
      meta={Number.isFinite(since) ? `since ${formatDay(since)}` : undefined}
      info={`Recorded by the server from the screener's live runs: every BTST match seen 3:10–3:25 PM, bought at the last price seen by 3:25 and sold at the next session's open, net of costs${live ? ` (${live.costs.label})` : ""}. Nothing is replayed afterwards, so there's no hindsight — but it only covers the days the server was running the screener in that window.`}
    >
      <DataTable dense caption="BTST live record">
        <thead>
          <tr>
            <th>Screen</th>
            <th className="is-num">Trades</th>
            <th className="is-num" title="Share of settled trades with a positive net return">
              Win
            </th>
            <th className="is-num" title="Average return after costs, % of the entry">
              Avg net
            </th>
          </tr>
        </thead>
        <tbody>
          {screens.map((screen) => {
            const record = live?.screens[screen.id];
            const tone = liveTone(record);
            return (
              <tr key={screen.id} title={live ? liveRecordLine(record) : "Live record not loaded"}>
                <td className="ex-info-screen">
                  <span className={`ex-setup tx-hz-${screen.group}`}>
                    <span className="ex-setup-name">{screen.name}</span>
                  </span>
                </td>
                <td className="is-num">{record ? record.trades : "…"}</td>
                <td className={`is-num tx-tone tone-${tone}`}>{pctText(record?.winShare)}</td>
                <td className={`is-num tx-tone tone-${tone}`}>{record?.avgNetPct !== null && record?.avgNetPct !== undefined ? signedPct(record.avgNetPct) : "—"}</td>
              </tr>
            );
          })}
        </tbody>
      </DataTable>
    </Section>
  );
}

/** One BTST screen's live record and its latest settled trades. */
function ScreenLiveRecord({ screenId, live }: { screenId: string; live: LiveRecordResponse | null }) {
  const record = live?.screens[screenId];
  const recent = (live?.recent ?? []).filter((trade) => trade.screenId === screenId).slice(0, 8);
  const tone = liveTone(record);
  return (
    <Section title="Live record" variant="plain" meta="no hindsight" info={`${live ? liveRecordLine(record) : "Live record: not loaded"}.${record?.gapStops ? ` ${record.gapStops} opened through the stop.` : ""}`}>
      <StatRow className="ex-stats">
        <Stat size="sm" label="Trades" value={record ? record.trades : "…"} />
        <Stat size="sm" label="Win" value={pctText(record?.winShare)} tone={tone} />
        <Stat size="sm" label="Avg net" value={record?.avgNetPct !== null && record?.avgNetPct !== undefined ? signedPct(record.avgNetPct) : "—"} tone={tone} />
        {record?.avgGrossPct !== null && record?.avgGrossPct !== undefined && <Stat size="sm" label="Avg gross" value={signedPct(record.avgGrossPct)} />}
      </StatRow>
      {recent.length > 0 && (
        <DataTable dense caption="Latest BTST trades" className="ex-info-table">
          <thead>
            <tr>
              <th>Day</th>
              <th>Stock</th>
              <th className="is-num" title="Last price seen by 3:25 PM">
                Entry
              </th>
              <th className="is-num" title="Next session's open">
                Open
              </th>
              <th className="is-num" title="After costs">
                Net
              </th>
            </tr>
          </thead>
          <tbody>
            {recent.map((trade) => (
              <tr key={`${trade.day}:${trade.symbol}`} title={trade.settled?.gapStop ? "Opened at or below the stop" : undefined}>
                <td>{formatDay(trade.day)}</td>
                <td>{trade.symbol}</td>
                <td className="is-num">{formatPrice(trade.entryPrice)}</td>
                <td className="is-num">{trade.settled ? formatPrice(trade.settled.exitPrice) : "—"}</td>
                <td className={`is-num tx-tone tone-${trade.settled ? (trade.settled.netPct > 0 ? "pos" : "neg") : "neutral"}`}>{trade.settled ? signedPct(trade.settled.netPct) : "—"}</td>
              </tr>
            ))}
          </tbody>
        </DataTable>
      )}
    </Section>
  );
}

function ScreenInfo({ screenId, record, sessions, live, evidence }: { screenId: string; record?: TrackRecord; sessions?: number; live: LiveRecordResponse | null; evidence?: ScreenEvidence }) {
  const screen = SCREEN_MAP[screenId];
  const group = SCREEN_GROUPS.find((entry) => entry.id === screen.group) ?? SCREEN_GROUPS[0];
  const mark = evidence ? verdictMark(evidence.verdict) : null;
  return (
    <div className="tx-stack">
      <div className="ex-info-head">
        <h3>{screen.name}</h3>
        <div className="ex-info-pills">
          <span className={`ex-setup tx-hz-${screen.group}`}>
            <span className="ex-setup-name">{screen.horizon}</span>
          </span>
          <Pill title={screen.basis === "eod" ? "Last completed session" : "Includes today's live candle in market hours"}>{screen.basis === "eod" ? "End of day" : "Live candle"}</Pill>
          <InfoTip label={`About ${screen.name}`}>{screen.summary}</InfoTip>
        </div>
      </div>
      {evidence && mark && (
        <Section
          title="5-year test"
          variant="plain"
          meta={<Pill tone={mark.tone}>{VERDICT_LABEL[evidence.verdict]}</Pill>}
          info={`Net of costs. NIFTY above its 200-day average: ${signedR(evidence.up.mean)} a trade over ${evidence.up.n} trades${evidence.up.t !== null ? ` (t ${evidence.up.t.toFixed(1)})` : ""}; below it: ${signedR(evidence.down.mean)} over ${evidence.down.n}. Last 12 months ${signedR(evidence.all.recent.mean)}.${evidence.all.score ? ` The score ${evidence.all.score.ranks ? "does" : "doesn't"} pick better trades.` : ""}`}
        >
          <StatRow className="ex-stats">
            <Stat size="sm" label="NIFTY > 200D" value={signedR(evidence.up.mean)} sub={`${evidence.up.n} trades`} tone={meanTone(evidence.up.mean)} />
            <Stat size="sm" label="NIFTY < 200D" value={signedR(evidence.down.mean)} sub={`${evidence.down.n} trades`} tone={meanTone(evidence.down.mean)} />
            <Stat size="sm" label="Last 12 mo" value={signedR(evidence.all.recent.mean)} tone={meanTone(evidence.all.recent.mean)} />
          </StatRow>
        </Section>
      )}
      {record && (
        <Section
          title="Track record"
          variant="plain"
          meta={`${sessions ?? "…"} sessions${screen.exit === "next-open" ? " · backtest" : ""}`}
          info={`${record.verdict} ${record.signals} signals: ${record.target} target, ${record.stop} stop, ${record.open} open.${record.winShare !== null && record.breakEven !== null ? ` Target first ${Math.round(record.winShare * 100)}% vs ${Math.round(record.breakEven * 100)}% needed at ${record.planR}R.` : ""}`}
        >
          <StatRow className="ex-stats">
            <Stat size="sm" label="Signals" value={record.signals} sub={`${record.target} ✓ · ${record.stop} ✕ · ${record.open} open`} />
            <Stat size="sm" label="Target first" value={pctText(record.winShare)} sub={record.breakEven !== null ? `needs ${Math.round(record.breakEven * 100)}%` : undefined} tone={trackTone(record.tone)} />
            <Stat size="sm" label="Avg R" value={rText(record.avgR)} tone={trackTone(record.tone)} />
          </StatRow>
        </Section>
      )}
      {screen.exit === "next-open" && <ScreenLiveRecord screenId={screenId} live={live} />}
      <Section title="Rules" variant="plain" meta="all must pass" info={group.note}>
        <ul className="ex-rules">
          {screen.rules.map((rule) => (
            <li key={rule.label}>{rule.label}</li>
          ))}
        </ul>
      </Section>
      <Disclosure summary="Sources">
        <ul className="ex-sources">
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
        <p className="ex-fine">Educational screens, not advice. Levels are mechanical: check the chart.</p>
      </Disclosure>
    </div>
  );
}
