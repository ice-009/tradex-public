"use client";

import { useState } from "react";
import type { ValueRow } from "@/core/value/types";
import { MiniSpark } from "./ValueCharts";
import { StockChips } from "./ValueTable";
import { Icons } from "./icons";
import { COMPARE_METRICS, bestColumns } from "./valueInsights";
import { LISTS } from "./valueModel";

// The Value panel's Compare tab (issue #105): up to four pinned stocks side by
// side — their score breakdown as bars and the numbers behind it, the best of
// each row marked. Pin from a stock's drawer or add by symbol here.

export const MAX_PINNED = 4;

export function ValueCompare({
  pinned,
  rows,
  onOpen,
  onPin,
}: {
  pinned: string[];
  rows: Map<string, ValueRow>;
  onOpen: (symbol: string) => void;
  onPin: (symbol: string) => void;
}) {
  const [draft, setDraft] = useState("");
  const stocks = pinned.map((symbol) => rows.get(symbol)).filter((row): row is ValueRow => Boolean(row));
  const missing = pinned.filter((symbol) => !rows.has(symbol));
  const full = pinned.length >= MAX_PINNED;
  const add = () => {
    const symbol = draft.trim().toUpperCase();
    if (rows.has(symbol) && !pinned.includes(symbol) && !full) onPin(symbol);
    setDraft("");
  };

  const addForm = (
    <form
      className="tx-val-filters"
      onSubmit={(event) => {
        event.preventDefault();
        add();
      }}
    >
      <label className="tx-scr-search tx-val-search">
        <Icons.search size={14} />
        <input
          list="tx-val-compare-symbols"
          placeholder={full ? `${MAX_PINNED} pinned: unpin one first` : "Add a stock by symbol"}
          aria-label="Add a stock to compare"
          value={draft}
          disabled={full}
          onChange={(event) => setDraft(event.target.value)}
        />
      </label>
      <datalist id="tx-val-compare-symbols">
        {[...rows.values()]
          .filter((row) => !pinned.includes(row.symbol))
          .map((row) => (
            <option key={row.symbol} value={row.symbol}>
              {row.name}
            </option>
          ))}
      </datalist>
      <button type="submit" className="tx-btn" disabled={full || !rows.has(draft.trim().toUpperCase())}>
        <Icons.plus size={14} /> Add
      </button>
      <span className="tx-val-count">
        {pinned.length} of {MAX_PINNED} pinned
      </span>
    </form>
  );

  if (!stocks.length) {
    return (
      <div className="tx-val-page">
        {addForm}
        <div className="tx-scr-state" data-testid="value-compare-empty">
          <Icons.list size={22} />
          <strong>Nothing to compare yet</strong>
          <span>Open a stock and press Compare (or add one by symbol above) to pin up to {MAX_PINNED} stocks and see them side by side.</span>
        </div>
      </div>
    );
  }

  const scoreRows: Array<[string, (row: ValueRow) => number | null]> = [
    ["Composite", (r) => r.scores.total],
    ["Value", (r) => r.scores.value],
    ["Quality", (r) => r.scores.quality],
    ["Trend", (r) => r.scores.trend],
    ["Growth", (r) => (r.financial ? null : r.scores.growth)],
  ];

  return (
    <div className="tx-val-page">
      {addForm}
      {missing.length > 0 && <p className="tx-val-sub">Not scored on this day: {missing.join(", ")}.</p>}
      <div className="tx-val-tablewrap">
        <table className="tx-scr-table tx-val-table tx-val-compare" aria-label="Compare pinned stocks" style={{ ["--cols" as string]: stocks.length }}>
          <thead>
            <tr>
              <th className="is-left" />
              {stocks.map((row) => (
                <th key={row.symbol} className="is-left tx-val-comparehead" data-symbol={row.symbol}>
                  <div>
                    <button type="button" className="tx-val-comparename" onClick={() => onOpen(row.symbol)} title={`${row.name}: open its profile`}>
                      <b>{row.symbol}</b>
                      <span>{row.name}</span>
                    </button>
                    <button type="button" className="tx-icon-btn" onClick={() => onPin(row.symbol)} aria-label={`Unpin ${row.symbol}`} title="Unpin">
                      <Icons.x size={14} />
                    </button>
                  </div>
                  <MiniSpark spark={row.spark} width={120} height={28} />
                  <span className="tx-val-sub">{row.lists.map((id) => LISTS[id].label).join(" · ") || (row.financial ? "Financial" : row.industry || row.sector)}</span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {scoreRows.map(([label, get]) => {
              const values = stocks.map(get);
              const present = values.filter((v): v is number => v !== null);
              const best = present.length > 1 ? Math.max(...present) : null;
              return (
                <tr key={label} className="is-static">
                  <th scope="row" className="is-left">
                    {label} score
                  </th>
                  {values.map((value, i) => (
                    <td key={stocks[i].symbol} className={`is-left ${value !== null && value === best ? "is-best" : ""}`}>
                      <span className="tx-val-cmpbar" title={value === null ? "No score" : `${label}: ${Math.round(value * 100)} of 100`}>
                        <i>
                          <b style={{ width: `${value === null ? 0 : Math.round(value * 100)}%` }} />
                        </i>
                        {value === null ? "–" : Math.round(value * 100)}
                      </span>
                    </td>
                  ))}
                </tr>
              );
            })}
            {COMPARE_METRICS.map((metric) => {
              const best = bestColumns(stocks, metric);
              const values = stocks.map((row) => metric.get(row));
              if (values.every((value) => value === null)) return null;
              return (
                <tr key={metric.key} className="is-static">
                  <th scope="row" className="is-left" title={metric.title}>
                    {metric.label}
                  </th>
                  {values.map((value, i) => (
                    <td key={stocks[i].symbol} className={`is-left ${best.has(i) ? "is-best" : ""}`} title={best.has(i) ? "Best of these" : undefined}>
                      {metric.format(value)}
                    </td>
                  ))}
                </tr>
              );
            })}
            <tr className="is-static">
              <th scope="row" className="is-left">
                Screens and flags
              </th>
              {stocks.map((row) => (
                <td key={row.symbol} className="is-left tx-val-cmpchips">
                  <StockChips row={row} />
                </td>
              ))}
            </tr>
          </tbody>
        </table>
      </div>
      <p className="tx-val-sub">● marks the best value in each row among these stocks (lower is better for P/E, P/B and debt). Scores are percentile ranks, 100 = best of the group.</p>
    </div>
  );
}
