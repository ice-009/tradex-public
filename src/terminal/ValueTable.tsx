"use client";

import { DataTable, EmptyState, Button } from "@/terminal/kit";

import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import type { ValueRow } from "@/core/value/types";
import { DIP_STATES, distanceWords, nearestSupport, onDipTab, supportLabel } from "./valueDipModel";
import { FLAGS, STRATEGIES, crore, isExcluding, nextSort, num, pct, price, type ColumnKey, type Sort } from "./valueModel";

// The Value panel's sortable stock table (issue #105): the Shortlists and
// Explore tabs. A row opens the stock's drawer on click, Enter or Space; the
// column heads sort (aria-sort says how). ↑/↓ (Home/End) move between rows,
// and while a drawer is open it follows the focused row. Columns carry a tier
// (the least useful hide first): the table measures itself and hides tiers
// until it fits, so it narrows with the panel or an open drawer instead of
// scrolling sideways, and shows every column when there is room.

/** Open a stock's drawer; `keepFocus` leaves the keyboard focus where it is (arrow keys in a table). */
export type OpenStock = (symbol: string, options?: { keepFocus?: boolean }) => void;

/** Row keys shared by every stock table: Enter/Space open, ↑/↓/Home/End move (and move the open drawer along). */
export function onRowKey(event: KeyboardEvent<HTMLTableRowElement>, symbol: string, onOpen: OpenStock, drawerOpen: boolean) {
  if (event.key === "Enter" || event.key === " ") {
    event.preventDefault();
    onOpen(symbol);
    return;
  }
  if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
  const table = event.currentTarget.closest("table");
  if (!table) return;
  const rows = [...table.querySelectorAll<HTMLTableRowElement>("tbody tr[data-symbol]")];
  const at = rows.indexOf(event.currentTarget);
  const next = event.key === "Home" ? 0 : event.key === "End" ? rows.length - 1 : at + (event.key === "ArrowDown" ? 1 : -1);
  const target = rows[Math.max(0, Math.min(rows.length - 1, next))];
  if (!target || target === event.currentTarget) return;
  event.preventDefault();
  target.focus();
  target.scrollIntoView({ block: "nearest" });
  if (drawerOpen && target.dataset.symbol) onOpen(target.dataset.symbol, { keepFocus: true });
}

export interface Column {
  key: ColumnKey;
  label: string;
  title?: string;
  left?: boolean;
  /** Which tier hides it when the table doesn't fit: 1 first (least useful), then 2, then 3; unset = always shown. */
  tier?: 1 | 2 | 3;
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
      <span className="tx-val-name" title={r.name}>
        <b>{r.symbol}</b>
        <span>{r.name}</span>
      </span>
    ),
  },
  industry: { key: "industry", tier: 1, label: "Industry", left: true, cell: (r) => (
      <span className="tx-val-industry" title={[r.sector, r.industry].filter(Boolean).join(" · ")}>
        {r.industry || r.sector}
      </span>
    ),
  },
  marketCap: { key: "marketCap", tier: 2, label: "Mcap ₹", title: "Market capitalisation", cell: (r) => crore(r.marketCap) },
  pe: { key: "pe", label: "P/E", title: "Price ÷ trailing-12-month earnings", cell: (r) => num(r.pe) },
  pb: { key: "pb", tier: 1, label: "P/B", title: "Price ÷ book value", cell: (r) => num(r.pb, 2) },
  ebitEv: { key: "ebitEv", tier: 2, label: "EBIT/EV", title: "Operating earnings yield (ex one-offs); higher is cheaper", cell: (r) => pct(r.ebitEv) },
  fcfYield: { key: "fcfYield", tier: 1, label: "FCF yld", title: "3-year average free cash flow ÷ market cap", cell: (r) => pct(r.fcfYield, 1), className: (r) => (r.fcfYield !== null && r.fcfYield < 0 ? "is-down" : "") },
  dividendYield: { key: "dividendYield", tier: 1, label: "Div yld", title: "Trailing 12-month dividend yield", cell: (r) => pct(r.dividendYield, 1) },
  roce: { key: "roce", tier: 3, label: "ROCE", title: "3-year average return on capital employed", cell: (r) => pct(r.roce3y) },
  roe: { key: "roe", tier: 3, label: "ROE", title: "3-year average return on equity", cell: (r) => pct(r.roe3y) },
  debtEquity: { key: "debtEquity", tier: 1, label: "D/E", title: "Debt ÷ equity", cell: (r) => num(r.debtEquity, 2) },
  fscore: { key: "fscore", tier: 1, label: "F", title: "Piotroski F-score, 0–9", cell: (r) => (r.fscore === null ? "–" : String(Math.round(r.fscore))) },
  peVsHistory: {
    key: "peVsHistory",
    tier: 2,
    label: "P/E vs own",
    title: "Today's P/E ÷ its median at recent fiscal year-ends; below 1 is cheaper than usual",
    cell: (r) => num(r.peVsHistory, 2),
    className: (r) => (r.peVsHistory !== null && r.peVsHistory < 0.8 ? "is-up" : ""),
  },
  ttmGrowth: { key: "ttmGrowth", tier: 2, label: "TTM gr.", title: "Trailing-12-month profit vs the last fiscal year", cell: (r) => pct(r.ttmGrowth, 0, true), className: (r) => signed(r.ttmGrowth) },
  ret1y: { key: "ret1y", tier: 3, label: "1y", title: "Price return over 1 year", cell: (r) => pct(r.ret1y, 0, true), className: (r) => signed(r.ret1y) },
  score: { key: "score", label: "Score", title: "Composite score, 0–1 (a rank within its group, not a forecast)", cell: (r) => <ScoreCell value={r.scores.total} /> },
  support: {
    key: "support",
    tier: 2,
    label: "Support",
    title: "Last close against the nearest support level (Dip finder): +2% = 2% above it; blank = not in a dip",
    cell: (r) => <SupportCell row={r} />,
  },
  screens: { key: "screens", label: "Screens", left: true, title: "Published strategies that pick it, and red flags (hover a chip)", cell: (r) => <StockChips row={r} /> },
};

export const NONFIN_COLUMNS: ColumnKey[] = ["name", "marketCap", "pe", "ebitEv", "fcfYield", "roce", "debtEquity", "fscore", "peVsHistory", "ret1y", "score", "screens"];
export const FIN_COLUMNS: ColumnKey[] = ["name", "marketCap", "pe", "pb", "roe", "ttmGrowth", "peVsHistory", "ret1y", "score", "screens"];
export const EXPLORE_COLUMNS: ColumnKey[] = ["name", "industry", "marketCap", "pe", "pb", "ebitEv", "fcfYield", "dividendYield", "roce", "fscore", "peVsHistory", "ret1y", "support", "score", "screens"];

/** The nearest support's distance, and its kind on hover. */
function SupportCell({ row }: { row: ValueRow }) {
  const level = nearestSupport(row.dip);
  if (!row.dip || !level) return <span className="tx-dim">–</span>;
  const off = !onDipTab(row);
  return (
    <span className="tx-val-supportcell">
      <span title={`${DIP_STATES[row.dip.state].short}: ${supportLabel(level)} ₹${price(level.price)}, the price is ${distanceWords(level.distance)}`} className={level.distance < 0 ? "is-down" : ""}>
        {pct(level.distance, 1, true)}
      </span>
      {off && (
        <span className="tx-val-offlist" title="Not on the Dip list: it fails the list's quality bar (or the 25-name cap). Price-only dips didn't beat random picks.">
          not on the list
        </span>
      )}
    </span>
  );
}

export function ValueTable({
  rows,
  columns,
  sort,
  onSort,
  onOpen,
  selected,
  empty,
  emptyAction,
  label
}: {
  rows: ValueRow[];
  columns: ColumnKey[];
  sort: Sort;
  onSort: (sort: Sort) => void;
  onOpen: OpenStock;
  selected: string | null;
  empty?: ReactNode;
  emptyAction?: ReactNode;
  label: string;
}) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  // How many tiers are hidden (0–3), for the width and rows it was measured on.
  const [fit, setFit] = useState({ key: "", hidden: 0 });
  const key = `${width}|${columns.join()}|${rows.length}|${rows[0]?.symbol ?? ""}`;
  const hidden = fit.key === key ? fit.hidden : 0;
  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const observer = new ResizeObserver(([entry]) => setWidth(Math.round(entry.contentRect.width)));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  // Before paint: hide one more tier while the table is wider than its box.
  useLayoutEffect(() => {
    const el = wrapRef.current;
    if (!el || !width) return;
    if (hidden < 3 && (el.querySelector("table")?.scrollWidth ?? 0) > el.clientWidth + 1) setFit({ key, hidden: hidden + 1 });
  }, [key, hidden, width]);

  return (
    <div className="tx-val-tablewrap" ref={wrapRef} data-hidden-tiers={hidden}>
      <DataTable caption={label} className="tx-val-table">
        <thead>
          <tr>
            {columns.map((key) => {
              const col = COLUMNS[key];
              const active = sort.key === key;
              return (
                <th
                  key={key}
                  className={`${col.left ? "is-left" : "is-num"} ${col.tier ? `is-t${col.tier}` : ""}`}
                  aria-sort={active ? (sort.dir === 1 ? "ascending" : "descending") : "none"}
                  title={col.title}
                >
                  <Button size="sm" variant="ghost" type="button" onClick={() => onSort(nextSort(sort, key))}>
                    {col.label}
                    {active && (
                      <span className="tx-val-arrow" aria-hidden>
                        {sort.dir === 1 ? " ▲" : " ▼"}
                      </span>
                    )}
                  </Button>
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
              onKeyDown={(event) => onRowKey(event, row.symbol, onOpen, selected !== null)}
            >
              {columns.map((key) => {
                const col = COLUMNS[key];
                return (
                  <td key={key} className={`${col.left ? "is-left" : "is-num"} ${col.tier ? `is-t${col.tier}` : ""} ${col.className?.(row) ?? ""}`}>
                    {col.cell(row)}
                  </td>
                );
              })}
            </tr>
          ))}
          {!rows.length && (
            <tr className="is-static">
              <td colSpan={columns.length} className="tx-val-empty">
                <EmptyState compact title={typeof empty === "string" ? empty : "No companies match these filters"} action={emptyAction} />
              </td>
            </tr>
          )}
        </tbody>
      </DataTable>
    </div>
  );
}
