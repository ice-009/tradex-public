"use client";

import { useEffect, useRef } from "react";
import type { ValueRow, ValueScreen } from "@/core/value/types";
import { Sparkline } from "./ValueCharts";
import { Icons } from "./icons";
import { openIdea } from "./ideaActions";
import { addToWatchlist, useTerminal } from "./store";
import { FLAGS, LISTS, STRATEGIES, crore, dayLabel, isExcluding, num, pct, price } from "./valueModel";

// A stock's side panel in the Value panel (issue #105): its year, its score
// broken down, the numbers behind it, why each strategy picked it and what
// each red flag means, which model portfolios hold it, and the way into the
// rest of the terminal (the chart, the watchlist) and out (Screener, NSE).
// Escape closes it; the panel returns focus to the row that opened it.

export function ValueDrawer({ row, screen, onClose }: { row: ValueRow; screen: ValueScreen; onClose: () => void }) {
  const closeRef = useRef<HTMLButtonElement>(null);
  const inWatchlist = useTerminal((state) => state.watchlist.includes(row.symbol));
  const onChart = useTerminal((state) => state.cells[state.activeCell]?.symbol === row.symbol);

  useEffect(() => {
    closeRef.current?.focus({ preventScroll: true });
  }, [row.symbol]);

  const metric = (label: string, value: string, title?: string) => ({ label, value, title });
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
        metric("Traded a day", row.turnover ? `₹${num(row.turnover, 1)} cr` : "–"),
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
        metric("Traded a day", row.turnover ? `₹${num(row.turnover, 1)} cr` : "–"),
      ];
  const scores: Array<[string, number | null]> = [
    ["Value", row.scores.value],
    ["Quality", row.scores.quality],
    ["Trend", row.scores.trend],
    ...(row.financial ? [] : ([["Growth", row.scores.growth]] as Array<[string, number | null]>)),
  ];
  const memberships = screen.profiles.map((profile) => ({ profile, holding: profile.holdings.find((h) => h.symbol === row.symbol) }));
  const bucketLabel = (id: string) => screen.buckets.find((b) => b.id === id)?.label ?? id;

  return (
    <aside className="tx-val-drawer" aria-label={`${row.symbol}: value profile`} data-testid="value-drawer">
      <div className="tx-val-dhead">
        <div>
          <div className="tx-val-dsym">{row.symbol}</div>
          <div>{row.name}</div>
          <div className="tx-dim">{[row.sector, row.industry].filter(Boolean).join(" · ")}</div>
        </div>
        <button ref={closeRef} type="button" className="tx-icon-btn" onClick={onClose} aria-label="Close (Esc)" title="Close (Esc)">
          <Icons.x size={16} />
        </button>
      </div>

      <div className="tx-val-actions">
        <button type="button" className="tx-btn tx-btn-primary" onClick={() => openIdea(row.symbol)} disabled={onChart} title="Show this stock's daily chart in the active chart">
          <Icons.candles size={15} /> {onChart ? "On the chart" : "Open on chart"}
        </button>
        <button type="button" className="tx-btn" onClick={() => addToWatchlist(row.symbol)} disabled={inWatchlist} title="Add to the open watchlist">
          <Icons.star size={15} /> {inWatchlist ? "In watchlist" : "Add to watchlist"}
        </button>
      </div>

      <div className="tx-val-chips">
        {row.lists.map((id) => (
          <span key={id} className="tx-tag">
            {LISTS[id].label}
          </span>
        ))}
        {!row.passes && <span className="tx-val-chip is-flag is-excluding">Fails the red-flag filter</span>}
      </div>

      <section>
        <h4>Last 12 months</h4>
        <Sparkline spark={row.spark} asOf={screen.asOf} />
        <p className="tx-val-sub">
          {pct(row.ret1y, 0, true)} over the year · {pct(row.offHigh)} from its 52-week high · {pct(row.vs200d, 0, true)} against its 200-day average
        </p>
      </section>

      <section>
        <h4>
          Score {row.scores.total === null ? "–" : row.scores.total.toFixed(2)}{" "}
          <span className="tx-dim">percentile ranks, 100 = best of the {row.financial ? "financials" : "non-financials"}</span>
        </h4>
        <div className="tx-val-hbars is-scores">
          {scores.map(([label, value]) => (
            <ScoreBar key={label} label={label} value={value} />
          ))}
        </div>
      </section>

      <dl className="tx-val-kv">
        {metrics.map((m) => (
          <div key={m.label} title={m.title}>
            <dt>{m.label}</dt>
            <dd>{m.value}</dd>
          </div>
        ))}
      </dl>
      <p className="tx-val-sub">
        Fiscal year to {dayLabel(row.fiscalYearEnd)}
        {row.ttmThrough !== null ? `; trailing 12 months to ${dayLabel(row.ttmThrough)}` : "; no quarterly results, so TTM is the last fiscal year"}.
      </p>

      {(row.strategies.length > 0 || row.flags.length > 0) && (
        <section>
          <h4>Why it is here, and what to check</h4>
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
        </section>
      )}

      <section>
        <h4>Model portfolios</h4>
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
      </section>

      <p className="tx-val-links">
        <a href={`https://www.screener.in/company/${encodeURIComponent(row.symbol)}/consolidated/`} target="_blank" rel="noopener noreferrer">
          {row.symbol} on Screener ↗
        </a>
        <a href={`https://www.nseindia.com/get-quotes/equity?symbol=${encodeURIComponent(row.symbol)}`} target="_blank" rel="noopener noreferrer">
          NSE quote ↗
        </a>
      </p>
      <p className="tx-val-sub">Statements come from a public data source and can be wrong: verify against the company&apos;s filings before buying.</p>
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
