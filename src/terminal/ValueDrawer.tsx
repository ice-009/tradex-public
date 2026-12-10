"use client";

import { Disclosure, Section, DataTable, Button, IconButton, Stat, Callout } from "@/terminal/kit";

import { useEffect, useRef } from "react";
import type { ValueRow, ValueScreen } from "@/core/value/types";
import { Sparkline } from "./ValueCharts";
import { DipSection } from "./ValueDips";
import { ValueHistory } from "./ValueHistory";
import { ScoreCell } from "./ValueTable";
import { Icons } from "./icons";
import { openOnChart, useChartSupports } from "./chartSupports";
import { addToWatchlist, useTerminal } from "./store";
import { MAX_PINNED } from "./ValueCompare";
import { FLAGS, LISTS, STRATEGIES, crore, dayLabel, isExcluding, num, pct, price } from "./valueModel";

// A stock's side panel in the Value panel (issue #105): why the screen likes
// it and what to check, its year, its score broken down, the latest signals
// and the numbers behind them, five years of statements (ValueHistory), its
// peers, its dip and support levels when it has pulled back (issue #113),
// why each strategy picked it and what each red flag means, which
// model portfolios hold it, and the way into the rest of the terminal (the
// chart, the watchlist, Compare) and out (Screener, NSE). Escape closes it;
// the panel returns focus to the row that opened it. Opened by arrow keys in
// a table, it leaves the focus on the table.

export function ValueDrawer({
  row,
  screen,
  rows,
  onClose,
  onOpen,
  autoFocus,
  pinned,
  onPin
}: {
  row: ValueRow;
  screen: ValueScreen;
  rows: Map<string, ValueRow>;
  onClose: () => void;
  onOpen: (symbol: string) => void;
  autoFocus: boolean;
  pinned: string[];
  onPin: (symbol: string) => void;
}) {
  const closeRef = useRef<HTMLButtonElement>(null);
  const inWatchlist = useTerminal((state) => state.watchlist.includes(row.symbol));
  const onChart = useTerminal((state) => state.cells[state.activeCell]?.symbol === row.symbol);
  const isPinned = pinned.includes(row.symbol);
  // On the chart already, but opened some other way: the button can still draw its supports.
  const hasSupports = Boolean(row.dip?.supports.length);
  const supportsShown = useChartSupports()?.symbol === row.symbol;
  const chartDone = onChart && (!hasSupports || supportsShown);

  useEffect(() => {
    if (autoFocus) closeRef.current?.focus({ preventScroll: true });
  }, [row.symbol, autoFocus]);

  const metric = (label: string, value: string, title?: string) => ({
    label,
    value,
    title
  });
  const metrics = row.financial
    ? [
        metric("Price", `₹${price(row.price)}`),
        metric("Market cap", `₹${crore(row.marketCap)}`),
        metric("P/E", num(row.pe)),
        metric("P/B", num(row.pb, 2)),
        metric("ROE 3y", pct(row.roe3y)),
        metric("Profit CAGR", pct(row.profitCagr, 0, true)),
        metric("TTM profit growth", pct(row.ttmGrowth, 0, true)),
        metric("P/E vs own", num(row.peVsHistory, 2), "Below 1 = cheaper than its usual P/E"),
        metric("Div. yield", pct(row.dividendYield, 1)),
        metric("1y return", pct(row.ret1y, 0, true)),
        metric("Off 52w high", pct(row.offHigh)),
        metric("Traded a day", row.turnover ? `₹${num(row.turnover, 1)} cr` : "–")
      ]
    : [
        metric("Price", `₹${price(row.price)}`),
        metric("Market cap", `₹${crore(row.marketCap)}`),
        metric("P/E", num(row.pe)),
        metric("EBIT/EV", pct(row.ebitEv, 1), "Operating earnings yield"),
        metric("FCF yield", pct(row.fcfYield, 1), "3-year average free cash flow ÷ market cap"),
        metric("Div. yield", pct(row.dividendYield, 1)),
        metric("ROCE 3y", pct(row.roce3y)),
        metric("ROE 3y", pct(row.roe3y)),
        metric("Debt/equity", num(row.debtEquity, 2)),
        metric("F-score", row.fscore === null ? "–" : String(Math.round(row.fscore)), "Piotroski, 0–9"),
        metric("P/E vs own", num(row.peVsHistory, 2), "Below 1 = cheaper than its usual P/E"),
        metric("Revenue CAGR", pct(row.revenueCagr, 0, true)),
        metric("TTM profit gr.", pct(row.ttmGrowth, 0, true)),
        metric("1y return", pct(row.ret1y, 0, true)),
        metric("Off 52w high", pct(row.offHigh)),
        metric("Worst fall, 3y", pct(row.maxDrawdown3y)),
        metric("Beta, 1y", num(row.beta1y, 2)),
        metric("Traded a day", row.turnover ? `₹${num(row.turnover, 1)} cr` : "–")
      ];
  const scores: Array<[string, number | null]> = [
    ["Value", row.scores.value],
    ["Quality", row.scores.quality],
    ["Trend", row.scores.trend],
    ...(row.financial ? [] : ([["Growth", row.scores.growth]] as Array<[string, number | null]>))
  ];
  const signals = [
    metric("Qtr profit YoY", pct(row.quarterProfitYoy ?? null, 0, true), "Latest quarter's net profit against the same quarter a year earlier"),
    metric("Earnings acceleration", pct(row.earningsAcceleration ?? null, 0, true), "That growth minus the previous quarter's: positive = speeding up"),
    metric("P/E ex one-offs", num(row.peClean ?? null), "P/E on TTM profit without unusual items (taxed at 25%)"),
    metric("Shareholder yld", pct(row.shareholderYield ?? null, 1), "Dividends plus net buybacks over the last fiscal year ÷ market cap"),
    metric("Delivery", pct(row.deliveryPct ?? null), "Share of traded volume taken into demat, last 60 sessions"),
    metric(
      "Cheaper than",
      row.peerCheapness === null || row.peerCheapness === undefined ? "–" : `${Math.round(row.peerCheapness * 100)}% of peers`,
      "EBIT/EV percentile within its industry: higher = cheaper than more of its peers"
    )
  ].filter((m) => m.value !== "–");
  const thesis = (row.thesis ?? []).filter((line) => line.trim());
  const risks = (row.risks ?? []).filter((line) => line.trim());
  const peers = (row.peers ?? []).filter((symbol) => symbol !== row.symbol).map((symbol) => rows.get(symbol) ?? symbol);
  const memberships = screen.profiles.map((profile) => ({
    profile,
    holding: profile.holdings.find((h) => h.symbol === row.symbol)
  }));
  const bucketLabel = (id: string) => screen.buckets.find((b) => b.id === id)?.label ?? id;

  return (
    <aside className="tx-val-drawer" aria-label={`${row.symbol}: value profile`} data-testid="value-drawer">
      <div className="tx-val-dhead">
        <div className="tx-val-dtitle">
          <div className="tx-val-dsym">
            {row.symbol}
            <span className="tx-val-dscore" title="Composite score, 0–1 (a rank within its group, not a forecast)">
              {row.scores.total === null ? "–" : row.scores.total.toFixed(2)}
            </span>
          </div>
          <div className="tx-val-ellipsis" title={row.name}>
            {row.name}
          </div>
          <div className="tx-dim tx-val-ellipsis">{[row.sector, row.industry].filter(Boolean).join(" · ")}</div>
        </div>
        <IconButton
          ref={closeRef}
          type="button"
          onClick={onClose}
          label="Close (Esc)"
          title="Close (Esc)"
          icon={
            <>
              <Icons.x size={16} />
            </>
          }
        />
      </div>

      <div className="tx-val-actions">
        <Button
          size="sm"
          variant="primary"
          type="button"
          className="tx-btn tx-btn-primary"
          onClick={() => openOnChart(row)}
          disabled={chartDone}
          title={hasSupports ? "Show this stock's daily chart in the active chart, with its support levels" : "Show this stock's daily chart in the active chart"}
        >
          <Icons.candles size={15} /> {chartDone ? "On the chart" : onChart ? "Draw supports" : "Open on chart"}
        </Button>
        <Button size="sm" variant="ghost" type="button" className="tx-btn" onClick={() => addToWatchlist(row.symbol)} disabled={inWatchlist} title="Add to the open watchlist">
          <Icons.star size={15} /> {inWatchlist ? "In watchlist" : "Add to watchlist"}
        </Button>
        <Button
          size="sm"
          variant="ghost"
          type="button"
          className={`tx-btn ${isPinned ? "is-active" : ""}`}
          pressed={isPinned}
          onClick={() => onPin(row.symbol)}
          title={isPinned ? "Remove from Compare" : pinned.length >= MAX_PINNED ? `Pin to Compare (replaces ${pinned[0]}, the oldest of ${MAX_PINNED})` : "Pin to the Compare tab (up to 4)"}
        >
          <Icons.list size={15} /> {isPinned ? "Pinned" : "Compare"}
        </Button>
      </div>

      <div className="tx-val-chips">
        {row.lists.map((id) => (
          <span key={id} className="tx-tag">
            {LISTS[id].label}
          </span>
        ))}
        {!row.passes && <span className="tx-val-chip is-flag is-excluding">Fails the red-flag filter</span>}
      </div>

      {(thesis.length > 0 || risks.length > 0) && (
        <Disclosure summary="Thesis and risks" className="tx-val-thesis">
          {thesis.length > 0 && (
            <>
              <h4>Why the screen likes it</h4>
              <ul className="is-thesis">
                {thesis.map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
            </>
          )}
          {risks.length > 0 && (
            <>
              <h4>Check before buying</h4>
              <ul className="is-risks">
                {risks.map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
            </>
          )}
        </Disclosure>
      )}

      <DipSection row={row} />

      <Section title="Last 12 months" variant="plain">
        <Sparkline spark={row.spark} asOf={screen.asOf} />
        <Disclosure summary="Details">
          {pct(row.ret1y, 0, true)} over the year · {pct(row.offHigh)} from its 52-week high · {pct(row.vs200d, 0, true)} against its 200-day average
        </Disclosure>
      </Section>

      <Section
        title="Score"
        variant="plain"
        info={
          <>
            {row.scores.total === null ? "–" : row.scores.total.toFixed(2)} <span className="tx-dim">percentile ranks, 100 = best of the {row.financial ? "financials" : "non-financials"}</span>
          </>
        }
      >
        <div className="tx-val-hbars is-scores">
          {scores.map(([label, value]) => (
            <ScoreBar key={label} label={label} value={value} />
          ))}
        </div>
      </Section>

      {signals.length > 0 && (
        <Section title="Latest signals" variant="plain">
          <div className="tx-val-metrics">
            {signals.map((m) => (
              <Stat key={m.label} label={m.label} value={m.value} title={m.title} size="sm" />
            ))}
          </div>
        </Section>
      )}

      <div className="tx-val-metrics">
        {metrics.map((m) => (
          <Stat key={m.label} label={m.label} value={m.value} title={m.title} size="sm" />
        ))}
      </div>
      <Disclosure summary="Details">
        Fiscal year to {dayLabel(row.fiscalYearEnd)}
        {row.ttmThrough !== null ? `; trailing 12 months to ${dayLabel(row.ttmThrough)}` : "; no quarterly results, so TTM is the last fiscal year"}.
      </Disclosure>

      <Callout kind="warning" title="Verify company filings" />
      <ValueHistory symbol={row.symbol} />

      {peers.length > 0 && (
        <Section
          title="Peers"
          variant="plain"
          info={
            <>
              <span className="tx-dim">same industry, largest first; select one to switch</span>
            </>
          }
        >
          <DataTable caption={`${row.symbol}'s peers`} className="tx-val-table tx-val-peers">
            <thead>
              <tr>
                <th className="is-left">Stock</th>
                <th>P/E</th>
                <th>{row.financial ? "ROE" : "ROCE"}</th>
                <th>Score</th>
              </tr>
            </thead>
            <tbody>
              {[row, ...peers].map((peer) =>
                typeof peer === "string" ? (
                  <tr key={peer} className="is-static">
                    <td className="is-left">
                      <b>{peer}</b>
                    </td>
                    <td colSpan={3} className="tx-dim">
                      not in this screen
                    </td>
                  </tr>
                ) : (
                  <tr
                    key={peer.symbol}
                    data-symbol={peer.symbol}
                    tabIndex={peer.symbol === row.symbol ? -1 : 0}
                    className={peer.symbol === row.symbol ? "is-active is-static" : ""}
                    onClick={() => peer.symbol !== row.symbol && onOpen(peer.symbol)}
                    onKeyDown={(event) => {
                      if ((event.key === "Enter" || event.key === " ") && peer.symbol !== row.symbol) {
                        event.preventDefault();
                        onOpen(peer.symbol);
                      }
                    }}
                  >
                    <td className="is-left">
                      <span className="tx-val-name is-compact" title={peer.name}>
                        <b>{peer.symbol}</b>
                        <span>{peer.name}</span>
                      </span>
                    </td>
                    <td className="is-num">{num(peer.pe)}</td>
                    <td className="is-num">{pct(row.financial ? peer.roe3y : peer.roce3y)}</td>
                    <td className="is-num">
                      <ScoreCell value={peer.scores.total} />
                    </td>
                  </tr>
                )
              )}
            </tbody>
          </DataTable>
        </Section>
      )}

      {(row.strategies.length > 0 || row.flags.length > 0) && (
        <Disclosure summary="Screens and flags">
          <dl className="tx-val-explain">
            {row.strategies.map((id) => (
              <div key={id}>
                <dt>
                  <span className="tx-val-chip">{STRATEGIES[id].short}</span> {STRATEGIES[id].name}
                </dt>
                <dd>{STRATEGIES[id].explain}</dd>
              </div>
            ))}
            {row.flags.map((id) => (
              <div key={id}>
                <dt>
                  <span className={`tx-val-chip is-flag ${isExcluding(id) ? "is-excluding" : ""}`}>{FLAGS[id].short}</span> {isExcluding(id) ? "Red flag (excluded)" : "Warning"}
                </dt>
                <dd>{FLAGS[id].explain}</dd>
              </div>
            ))}
          </dl>
        </Disclosure>
      )}

      <Section title="Model portfolios" variant="plain">
        <ul className="tx-val-members">
          {memberships.map(({ profile, holding }) => (
            <li key={profile.id}>
              <span>{profile.label}</span>
              {holding ? (
                <b>
                  {pct(holding.weight, 1)} <span className="tx-dim">· {bucketLabel(holding.bucket)}</span>
                </b>
              ) : (
                <span className="tx-dim">not held</span>
              )}
            </li>
          ))}
        </ul>
      </Section>

      <p className="tx-val-links">
        <a href={`https://www.screener.in/company/${encodeURIComponent(row.symbol)}/consolidated/`} target="_blank" rel="noopener noreferrer">
          {row.symbol} on Screener ↗
        </a>
        <a href={`https://www.nseindia.com/get-quotes/equity?symbol=${encodeURIComponent(row.symbol)}`} target="_blank" rel="noopener noreferrer">
          NSE quote ↗
        </a>
      </p>
      <Disclosure summary="Details">Statements come from a public data source and can be wrong: verify against the company&apos;s filings before buying.</Disclosure>
    </aside>
  );
}

function ScoreBar({ label, value }: { label: string; value: number | null }) {
  return (
    <>
      <span className="tx-val-hbar-name">{label}</span>
      <span className="tx-val-hbar-track">
        <b style={{ width: `${value === null ? 0 : Math.round(value * 100)}%` }} />
      </span>
      <span className="tx-val-hbar-value">{value === null ? "–" : Math.round(value * 100)}</span>
    </>
  );
}
