"use client";

import type { ReactNode } from "react";
import type { ValueRow } from "@/core/value/types";
import { FLAGS, STRATEGIES, crore, isExcluding, nextSort, num, pct, type ColumnKey, type Sort } from "./valueModel";

// The Value panel's sortable stock table (issue #105): the Shortlists and
// Explore tabs. A row opens the stock's drawer on click, Enter or Space; the
// column heads sort (aria-sort says how).

export interface Column {
  key: ColumnKey;
  label: string;
  title?: string;
  left?: boolean;
  cell: (row: ValueRow) => ReactNode;
  className?: (row: ValueRow) => string;
}

/** Strategy chips (accent) and red-flag chips (amber); each explains itself on hover. */
export function StockChips({ row }: { row: ValueRow }) {
  return (
    <span className="tx-val-chips">
      {row.strategies.map((id) => (
        <span key={id} className="tx-val-chip" title={`${STRATEGIES[id].name}: ${STRATEGIES[id].explain}`} aria-label={STRATEGIES[id].name}>
          {STRATEGIES[id].short}
        </span>
      ))}
      {row.flags.map((id) => (
        <span key={id} className={`tx-val-chip is-flag ${isExcluding(id) ? "is-excluding" : ""}`} title={FLAGS[id].explain} aria-label={`Red flag: ${FLAGS[id].short}`}>
          {FLAGS[id].short}
        </span>
      ))}
    </span>
  );
}

/** A 0–1 score as a short bar and its value. */
export function ScoreCell({ value }: { value: number | null }) {
  if (value === null) return <span className="tx-dim">–</span>;
  return (
    <span className="tx-val-score">
      <i>
        <b style={{ width: `${Math.round(value * 100)}%` }} />
      </i>
      {value.toFixed(2)}
    </span>
  );
}

const signed = (value: number | null) => (value === null ? "" : value < 0 ? "is-down" : value > 0 ? "is-up" : "");

export const COLUMNS: Record<ColumnKey, Column> = {
  name: {
    key: "name",
    label: "Stock",
    left: true,
    cell: (r) => (
      <span className="tx-val-name">
        <b>{r.symbol}</b>
        <span>{r.name}</span>
      </span>
    ),
  },
  industry: { key: "industry", label: "Industry", left: true, cell: (r) => <span className="tx-val-industry">{r.industry || r.sector}</span> },
  marketCap: { key: "marketCap", label: "Mcap ₹", title: "Market capitalisation", cell: (r) => crore(r.marketCap) },
  pe: { key: "pe", label: "P/E", title: "Price ÷ trailing-12-month earnings", cell: (r) => num(r.pe) },
  pb: { key: "pb", label: "P/B", title: "Price ÷ book value", cell: (r) => num(r.pb, 2) },
  ebitEv: { key: "ebitEv", label: "EBIT/EV", title: "Operating earnings yield (ex one-offs); higher is cheaper", cell: (r) => pct(r.ebitEv) },
  fcfYield: { key: "fcfYield", label: "FCF yld", title: "3-year average free cash flow ÷ market cap", cell: (r) => pct(r.fcfYield, 1), className: (r) => (r.fcfYield !== null && r.fcfYield < 0 ? "is-down" : "") },
  dividendYield: { key: "dividendYield", label: "Div yld", title: "Trailing 12-month dividend yield", cell: (r) => pct(r.dividendYield, 1) },
  roce: { key: "roce", label: "ROCE", title: "3-year average return on capital employed", cell: (r) => pct(r.roce3y) },
  roe: { key: "roe", label: "ROE", title: "3-year average return on equity", cell: (r) => pct(r.roe3y) },
  debtEquity: { key: "debtEquity", label: "D/E", title: "Debt ÷ equity", cell: (r) => num(r.debtEquity, 2) },
  fscore: { key: "fscore", label: "F", title: "Piotroski F-score, 0–9", cell: (r) => (r.fscore === null ? "–" : String(Math.round(r.fscore))) },
  peVsHistory: {
    key: "peVsHistory",
    label: "P/E vs own",
    title: "Today's P/E ÷ its median at recent fiscal year-ends; below 1 is cheaper than usual",
    cell: (r) => num(r.peVsHistory, 2),
    className: (r) => (r.peVsHistory !== null && r.peVsHistory < 0.8 ? "is-up" : ""),
  },
  ttmGrowth: { key: "ttmGrowth", label: "TTM gr.", title: "Trailing-12-month profit vs the last fiscal year", cell: (r) => pct(r.ttmGrowth, 0, true), className: (r) => signed(r.ttmGrowth) },
  ret1y: { key: "ret1y", label: "1y", title: "Price return over 1 year", cell: (r) => pct(r.ret1y, 0, true), className: (r) => signed(r.ret1y) },
  score: { key: "score", label: "Score", title: "Composite score, 0–1 (a rank within its group, not a forecast)", cell: (r) => <ScoreCell value={r.scores.total} /> },
  screens: { key: "screens", label: "Screens", left: true, title: "Published strategies that pick it, and red flags (hover a chip)", cell: (r) => <StockChips row={r} /> },
};

export const NONFIN_COLUMNS: ColumnKey[] = ["name", "marketCap", "pe", "ebitEv", "fcfYield", "roce", "debtEquity", "fscore", "peVsHistory", "ret1y", "score", "screens"];
export const FIN_COLUMNS: ColumnKey[] = ["name", "marketCap", "pe", "pb", "roe", "ttmGrowth", "peVsHistory", "ret1y", "score", "screens"];
export const EXPLORE_COLUMNS: ColumnKey[] = ["name", "industry", "marketCap", "pe", "pb", "ebitEv", "fcfYield", "dividendYield", "roce", "fscore", "peVsHistory", "ret1y", "score", "screens"];

export function ValueTable({
  rows,
  columns,
  sort,
  onSort,
  onOpen,
  selected,
  empty,
  label,
}: {
  rows: ValueRow[];
  columns: ColumnKey[];
  sort: Sort;
  onSort: (sort: Sort) => void;
  onOpen: (symbol: string) => void;
  selected: string | null;
  empty?: ReactNode;
  label: string;
}) {
  return (
    <div className="tx-val-tablewrap">
      <table className="tx-scr-table tx-val-table" aria-label={label}>
        <thead>
          <tr>
            {columns.map((key) => {
              const col = COLUMNS[key];
              const active = sort.key === key;
              return (
                <th key={key} className={col.left ? "is-left" : ""} aria-sort={active ? (sort.dir === 1 ? "ascending" : "descending") : "none"} title={col.title}>
                  <button type="button" onClick={() => onSort(nextSort(sort, key))}>
                    {col.label}
                    {active && <span className="tx-val-arrow" aria-hidden>{sort.dir === 1 ? " ▲" : " ▼"}</span>}
                  </button>
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr
              key={row.symbol}
              data-symbol={row.symbol}
              tabIndex={0}
              className={`${selected === row.symbol ? "is-active" : ""} ${row.passes ? "" : "is-flagged"}`}
              aria-selected={selected === row.symbol}
              onClick={() => onOpen(row.symbol)}
              onKeyDown={(event) => {
                if (event.key === "Enter" || event.key === " ") {
                  event.preventDefault();
                  onOpen(row.symbol);
                }
              }}
            >
              {columns.map((key) => {
                const col = COLUMNS[key];
                return (
                  <td key={key} className={`${col.left ? "is-left" : ""} ${col.className?.(row) ?? ""}`}>
                    {col.cell(row)}
                  </td>
                );
              })}
            </tr>
          ))}
          {!rows.length && (
            <tr className="is-static">
              <td colSpan={columns.length} className="tx-val-empty">
                {empty ?? "No companies."}
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}
