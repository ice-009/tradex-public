"use client";

import { useMemo, useState } from "react";
import type { ValueList, ValueRow, ValueScreen, ValueStrategy } from "@/core/value/types";
import { BarChart, type BarDatum } from "./ValueCharts";
import { EXPLORE_COLUMNS, FIN_COLUMNS, NONFIN_COLUMNS, ValueTable, type OpenStock } from "./ValueTable";
import { Icons } from "./icons";
import {
  DEFAULT_FILTERS,
  DIP_FILTERS,
  LISTS,
  LIST_ORDER,
  SIZE_BANDS,
  STRATEGIES,
  STRATEGY_ORDER,
  dayLabel,
  filterRows,
  num,
  ordinal,
  pct,
  sectorsOf,
  sortRows,
  type DipFilter,
  type ExploreFilters,
  type SizeBand,
  type Sort,
} from "./valueModel";

// The Value panel's Shortlists, Explore and Market tabs (issue #105). Their
// choices live at module level so switching dock tabs or Value tabs keeps them.

const DEFAULT_SORT: Sort = { key: "score", dir: -1 };
const kept: { list: ValueList; listSorts: Partial<Record<ValueList, Sort>>; filters: ExploreFilters; exploreSort: Sort } = {
  list: "core",
  listSorts: {},
  filters: DEFAULT_FILTERS,
  exploreSort: DEFAULT_SORT,
};
const remember = (patch: Partial<typeof kept>) => Object.assign(kept, patch);

/** Open Explore with these filters next time it mounts (Themes, Map and Overview lead here); the rest reset. */
export const presetExplore = (patch: Partial<ExploreFilters>) => remember({ filters: { ...DEFAULT_FILTERS, hideFlagged: false, ...patch } });
/** Open Shortlists on this list next time it mounts. */
export const presetList = (list: ValueList) => remember({ list });

interface TabProps {
  screen: ValueScreen;
  onOpen: OpenStock;
  selected: string | null;
}

// ------------------------------------------------------------------ shortlists

export function ValueShortlists({ screen, onOpen, selected }: TabProps) {
  const [list, setList] = useState<ValueList>(kept.list);
  const [sorts, setSorts] = useState(kept.listSorts);
  const sort = sorts[list] ?? DEFAULT_SORT;
  const counts = useMemo(() => {
    const out = {} as Record<ValueList, number>;
    for (const id of LIST_ORDER) out[id] = screen.rows.filter((row) => row.lists.includes(id)).length;
    return out;
  }, [screen.rows]);
  const rows = useMemo(() => sortRows(screen.rows.filter((row) => row.lists.includes(list)), sort), [screen.rows, list, sort]);

  return (
    <div className="tx-val-page">
      <div className="tx-seg tx-val-seg" role="group" aria-label="Shortlist">
        {LIST_ORDER.map((id) => (
          <button
            key={id}
            type="button"
            className={list === id ? "is-active" : ""}
            aria-pressed={list === id}
            onClick={() => {
              remember({ list: id });
              setList(id);
            }}
          >
            {LISTS[id].label} <span className="tx-scr-count">{counts[id]}</span>
          </button>
        ))}
      </div>
      <p className="tx-val-intro">{LISTS[list].intro}</p>
      <ValueTable
        label={`${LISTS[list].label} shortlist`}
        rows={rows}
        columns={list === "fin" ? FIN_COLUMNS : NONFIN_COLUMNS}
        sort={sort}
        onSort={(next) => {
          const nextSorts = { ...sorts, [list]: next };
          remember({ listSorts: nextSorts });
          setSorts(nextSorts);
        }}
        onOpen={onOpen}
        selected={selected}
        empty="No company made this list on this day."
      />
    </div>
  );
}

// ------------------------------------------------------------------ explore

const PAGE = 100;

export function ValueExplore({ screen, onOpen, selected }: TabProps) {
  const [filters, setFiltersState] = useState<ExploreFilters>(kept.filters);
  const [sort, setSortState] = useState<Sort>(kept.exploreSort);
  const [limit, setLimit] = useState(PAGE);
  const sectors = useMemo(() => sectorsOf(screen.rows), [screen.rows]);
  const themes = screen.themes ?? [];
  const theme = themes.find((t) => t.id === filters.theme) ?? null;
  const themeSymbols = useMemo(() => (theme ? new Set(theme.symbols) : null), [theme]);
  const matches = useMemo(() => sortRows(filterRows(screen.rows, filters, themeSymbols), sort), [screen.rows, filters, themeSymbols, sort]);
  const setFilters = (patch: Partial<ExploreFilters>) => {
    const next = { ...filters, ...patch };
    remember({ filters: next });
    setFiltersState(next);
    setLimit(PAGE);
  };
  const toggleStrategy = (id: ValueStrategy) =>
    setFilters({ strategies: filters.strategies.includes(id) ? filters.strategies.filter((s) => s !== id) : [...filters.strategies, id] });

  return (
    <div className="tx-val-page">
      <div className="tx-val-filters">
        <label className="tx-scr-search tx-val-search">
          <Icons.search size={14} />
          <input type="search" placeholder="Symbol or company" aria-label="Search stocks" value={filters.query} onChange={(event) => setFilters({ query: event.target.value })} />
        </label>
        <select className="tx-input" aria-label="Sector" value={filters.sector} onChange={(event) => setFilters({ sector: event.target.value })}>
          <option value="">All sectors</option>
          {sectors.map((sector) => (
            <option key={sector}>{sector}</option>
          ))}
        </select>
        <select className="tx-input" aria-label="Size" value={filters.size} onChange={(event) => setFilters({ size: event.target.value as SizeBand })}>
          <option value="">All sizes</option>
          {SIZE_BANDS.map((band) => (
            <option key={band.id} value={band.id}>
              {band.label}
            </option>
          ))}
        </select>
        {themes.length > 0 && (
          <select className="tx-input" aria-label="Theme" value={filters.theme} onChange={(event) => setFilters({ theme: event.target.value })}>
            <option value="">All themes</option>
            {themes.map((t) => (
              <option key={t.id} value={t.id}>
                {t.label}
              </option>
            ))}
          </select>
        )}
        <select className="tx-input" aria-label="Dip state" value={filters.dip} onChange={(event) => setFilters({ dip: event.target.value as DipFilter })}>
          <option value="">Any price trend</option>
          {DIP_FILTERS.map((option) => (
            <option key={option.id} value={option.id}>
              {option.label}
            </option>
          ))}
        </select>
        <select className="tx-input" aria-label="Type" value={filters.kind} onChange={(event) => setFilters({ kind: event.target.value as ExploreFilters["kind"] })}>
          <option value="">Financials and others</option>
          <option value="nonfin">Non-financial</option>
          <option value="fin">Banks and financials</option>
        </select>
      </div>
      <div className="tx-val-filters">
        <span className="tx-dim">Picked by</span>
        {STRATEGY_ORDER.map((id) => (
          <button
            key={id}
            type="button"
            className={`tx-scr-chip tx-val-stratchip ${filters.strategies.includes(id) ? "is-active" : ""}`}
            aria-pressed={filters.strategies.includes(id)}
            title={`${STRATEGIES[id].name}: ${STRATEGIES[id].explain}`}
            onClick={() => toggleStrategy(id)}
          >
            {STRATEGIES[id].short}
            <span className="tx-val-stratname">{STRATEGIES[id].name}</span>
          </button>
        ))}
        <label className="tx-val-check">
          <input type="checkbox" checked={filters.hideFlagged} onChange={(event) => setFilters({ hideFlagged: event.target.checked })} /> Hide red-flagged
        </label>
      </div>
      <p className="tx-val-count" aria-live="polite">
        {matches.length.toLocaleString("en-IN")} of {screen.rows.length.toLocaleString("en-IN")} scored companies
        {theme ? ` in ${theme.label}` : ""}
        {matches.length > limit ? ` · showing ${limit}` : ""}
        {JSON.stringify(filters) !== JSON.stringify(DEFAULT_FILTERS) && (
          <>
            {" · "}
            <button type="button" className="tx-scr-clear" onClick={() => setFilters(DEFAULT_FILTERS)}>
              Reset filters
            </button>
          </>
        )}
      </p>
      <ValueTable
        label="Every scored company"
        rows={matches.slice(0, limit)}
        columns={EXPLORE_COLUMNS}
        sort={sort}
        onSort={(next) => {
          remember({ exploreSort: next });
          setSortState(next);
        }}
        onOpen={onOpen}
        selected={selected}
        empty={
          <>
            No companies match these filters.{" "}
            <button type="button" className="tx-scr-clear" onClick={() => setFilters(DEFAULT_FILTERS)}>
              Clear the filters
            </button>
          </>
        }
      />
      {matches.length > limit && (
        <div className="tx-val-more">
          <button type="button" className="tx-btn" onClick={() => setLimit(limit + PAGE)}>
            Show {Math.min(PAGE, matches.length - limit)} more
          </button>
        </div>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ market

const isBenchmark = (name: string) => /^nifty 500$/i.test(name.trim());

export function ValueMarket({ screen }: { screen: ValueScreen }) {
  const indices = useMemo(() => [...screen.indices].sort((a, b) => a.percentile - b.percentile), [screen.indices]);
  const factors = useMemo(() => [...screen.factors].filter((f) => f.ret5y !== null).sort((a, b) => b.ret5y! - a.ret5y!), [screen.factors]);
  const since = indices.length ? Math.min(...indices.map((i) => i.since)) : null;

  const peData: BarDatum[] = indices.map((index) => ({
    name: index.name,
    value: index.percentile,
    label: String(Math.round(index.percentile)),
    tip: (
      <>
        <strong>{index.name}</strong>
        <span>
          P/E <b>{num(index.pe)}</b>
        </span>
        <span>
          10-year median <b>{num(index.medianPe10y)}</b>
        </span>
        <span>
          Percentile <b>{Math.round(index.percentile)}</b>
        </span>
        <span className="tx-dim">Since {dayLabel(index.since)}</span>
      </>
    ),
  }));

  const lo = Math.min(0, ...factors.map((f) => f.ret5y!));
  const hi = Math.max(0.05, ...factors.map((f) => f.ret5y!));
  const step = hi - lo > 0.2 ? 0.05 : 0.025;
  const factorTicks: number[] = [];
  for (let v = Math.floor(lo / step) * step; v <= hi + 1e-9; v += step) factorTicks.push(Math.round(v * 1000) / 1000);
  const factorData: BarDatum[] = factors.map((factor) => ({
    name: factor.name,
    value: factor.ret5y!,
    bench: isBenchmark(factor.name),
    label: pct(factor.ret5y, 1),
    tip: (
      <>
        <strong>{factor.name}</strong>
        <span>
          5 years <b>{pct(factor.ret5y, 1)}/yr</b>
        </span>
        <span>
          3 years <b>{pct(factor.ret3y, 1)}/yr</b>
        </span>
        <span>
          1 year <b>{pct(factor.ret1y, 1, true)}</b>
        </span>
        {factor.ret10y !== null && (
          <span>
            10 years <b>{pct(factor.ret10y, 1)}/yr</b>
          </span>
        )}
        <span>
          Worst fall in 5 years <b>{pct(factor.maxDrawdown5y, 1)}</b>
        </span>
      </>
    ),
  }));

  const cheap = indices.filter((i) => i.percentile <= 20);
  const dear = indices.filter((i) => i.percentile >= 70);
  const bench = factors.find((f) => isBenchmark(f.name));
  const best = factors.find((f) => !isBenchmark(f.name));

  return (
    <div className="tx-val-page">
      <div className="tx-val-two">
        <section className="tx-val-card">
          <h3>Where each index&apos;s P/E sits in its last 10 years</h3>
          <p className="tx-val-sub">0 = the cheapest it has been, 100 = the dearest. NSE index valuations via the Market Data Hub{since ? `, since ${dayLabel(since)}` : ""}.</p>
          {peData.length ? (
            <BarChart data={peData} min={0} max={100} ticks={[0, 25, 50, 75, 100]} format={(v) => String(v)} ariaLabel="Index P/E percentiles over 10 years" />
          ) : (
            <p className="tx-dim">No index valuations on this day.</p>
          )}
        </section>
        <section className="tx-val-card">
          <h3>Which styles paid: 5-year return per year</h3>
          <p className="tx-val-sub">NSE factor indices, price only (dividends excluded), to {dayLabel(screen.asOf)}. NIFTY 500 in grey for reference.</p>
          {factorData.length ? (
            <BarChart data={factorData} min={factorTicks[0]} max={factorTicks.at(-1)!} ticks={factorTicks} format={(v) => pct(v)} ariaLabel="Factor index returns per year over 5 years" />
          ) : (
            <p className="tx-dim">No factor index history on this day.</p>
          )}
        </section>
      </div>
      {(cheap.length > 0 || dear.length > 0 || (bench && best)) && (
        <section className="tx-val-card">
          <h3>What it says</h3>
          <ul className="tx-val-rules">
            {cheap.length > 0 && (
              <li>
                <b>Cheap against their own decade:</b> {cheap.map((i) => `${i.name} (${num(i.pe)}×, ${ordinal(i.percentile)} percentile)`).join(", ")}.
              </li>
            )}
            {dear.length > 0 && (
              <li>
                <b>Dear against their own decade:</b> {dear.map((i) => `${i.name} (${num(i.pe)}×, ${ordinal(i.percentile)})`).join(", ")}.
              </li>
            )}
            {bench && best && (
              <li>
                <b>Best style over 5 years:</b> {best.name} made {pct(best.ret5y, 1)} a year against {pct(bench.ret5y, 1)} for NIFTY 500. A style that has just had its run is
                rarely the cheapest one now.
              </li>
            )}
          </ul>
        </section>
      )}
    </div>
  );
}

/** Rows by symbol, for the plan and the drawer. */
export const indexRows = (rows: readonly ValueRow[]) => new Map(rows.map((row) => [row.symbol, row]));
