"use client";

import { useMemo, useState } from "react";
import type { BacktestResponse } from "@/contracts/api";
import type { BacktestTrade, SampleStats } from "@/core/backtest/portfolio";
import type { MonthReturn } from "@/core/backtest/metrics";
import { SCREEN_MAP } from "@/core/screener/screens";
import { formatPrice } from "@/core/format";
import { api } from "@/client/api";
import { GROUP_LABEL } from "@/client/screenerFeed";
import { openIdea } from "./ideaActions";
import { EquityChart } from "./BacktestChart";
import { formatDate, formatPct, formatR, formatRatio, formatRupees } from "./BacktestFormat";
import { Disclosure, EmptyState, DataTable, DivergingBar, Section, SplitBar, Stat, StatRow, toneOf } from "./kit";
import { RunStampBar, type Replay } from "./RunStampBar";
import { shareOfMax, upDown } from "./BacktestForm.logic";

type Ready = Extract<BacktestResponse, { status: "ready" }>;

/** "Re-run this" for a backtest: the server runs its stamp again from scratch. */
const replay =
  (data: Ready) =>
  async (signal: AbortSignal): Promise<Replay> => {
    const answer = await api.replayBacktest({ stamp: data.stamp }, signal);
    return answer.status === "ready" ? { stamp: answer.stamp, result: answer.result } : { error: answer.error };
  };

const tone = upDown;
const winRate = (rate: number | null) => (rate === null ? "—" : `${(rate * 100).toFixed(0)}%`);
const profitFactor = (pf: number | null, trades: number) => (pf === null ? (trades ? "∞" : "—") : formatRatio(pf));

export function BacktestResults({ data }: { data: Ready }) {
  const { result, runtime } = data;
  const { trade, equity, period, split } = result;
  const months = Math.round((period.sessions / 21) * 10) / 10;
  const ran = runtime.cached ? "cached" : `ran ${runtime.scanCached ? "" : `${(runtime.scanMs / 1000).toFixed(1)} s scan + `}${runtime.simMs} ms`;
  const pf = trade.profitFactor;
  const skipped = [
    { label: "No free slot", count: result.skipped.noSlot },
    { label: "Already held", count: result.skipped.held },
    { label: "Buy-stop not hit", count: result.skipped.notTriggered },
    { label: "Gapped past a level", count: result.skipped.gapped },
    { label: "Too small to size", count: result.skipped.tooSmall },
  ];
  const skipShare = shareOfMax(skipped.map((entry) => entry.count));
  const maxR = Math.max(0.25, ...result.byScreen.map((row) => Math.abs(row.stats.avgR ?? 0)));

  return (
    <div className="tx-bt-results">
      <p className="tx-bt-meta">
        <span>
          {formatDate(period.from)} – {formatDate(period.to)}
        </span>
        <span>≈{months} mo</span>
        <span>{result.signals.toLocaleString("en-IN")} signals</span>
        <span>{data.symbols} stocks</span>
        <span>{result.config.sizing === "lots" ? "Futures lots" : "Shares"}</span>
        <span>{result.config.entry === "next-open" ? "Next-open entry" : "Close entry"}</span>
        <span className="tx-dim">{ran}</span>
      </p>

      {result.warnings.length > 0 && (
        <Disclosure summary={`${result.warnings.length} data notes`}>
          <ul className="tx-bt-notes">
            {result.warnings.map((warning) => (
              <li key={warning}>{warning}</li>
            ))}
          </ul>
        </Disclosure>
      )}

      <div className="tx-bt-hero">
        <div className="tx-bt-kpis">
          <div className="tx-bt-tiles">
            <Stat className="tx-bt-tile" size="lg" label="Net R / trade" value={formatR(trade.avgR)} tone={toneOf(trade.avgR)} sub={`${formatRupees(trade.expectancy)} / trade`} />
            <Stat
              className="tx-bt-tile"
              size="lg"
              label="Win rate"
              value={winRate(trade.winRate)}
              sub={<SplitBar up={trade.wins} down={trade.losses} label={`${trade.wins} wins, ${trade.losses} losses`} />}
            />
            <Stat className="tx-bt-tile" size="lg" label="Max drawdown" value={formatPct(equity.maxDrawdown)} tone={equity.maxDrawdown < 0 ? "neg" : undefined} sub={`${equity.maxDrawdownSessions} sessions under peak`} />
            <Stat className="tx-bt-tile" size="lg" label="Trades" value={trade.trades.toLocaleString("en-IN")} sub={`avg ${formatRatio(trade.avgHoldDays, 1)} sessions held`} />
          </div>
          <StatRow className="tx-bt-substats" label="More results">
            <Stat size="sm" label="Total return" value={formatPct(equity.totalReturn)} tone={toneOf(equity.totalReturn)} sub={formatRupees(equity.endEquity - equity.startEquity)} />
            <Stat size="sm" label="CAGR" value={formatPct(equity.cagr, 1)} tone={toneOf(equity.cagr)} sub={equity.years < 0.95 ? `from ${months} mo` : `${equity.years.toFixed(1)} yrs`} />
            <Stat size="sm" label="Profit factor" value={profitFactor(pf, trade.trades)} tone={pf === null ? undefined : pf >= 1 ? "pos" : "neg"} />
            <Stat size="sm" label="Sharpe" value={formatRatio(equity.sharpe)} sub={`Sortino ${formatRatio(equity.sortino)}`} />
            <Stat size="sm" label="NIFTY buy & hold" value={formatPct(equity.benchReturn)} tone={toneOf(equity.benchReturn)} />
          </StatRow>
        </div>
        <Section title="Equity" className="tx-bt-equity-card" info="Strategy equity against NIFTY bought and held, with the drawdown below. The shaded part is out-of-sample.">
          <EquityChart curve={result.curve} capital={result.config.capital} splitDate={split.date} />
        </Section>
      </div>

      <div className="tx-bt-two">
        <Section
          title="In-sample vs out-of-sample"
          info={`The last ${Math.round(split.fraction * 100)}% of the period is treated as unseen. The screens weren't fitted to the first part, so this checks whether results are stable over time: similar numbers in both columns are reassuring; a much worse out-of-sample column means the result leans on one stretch of the market.`}
        >
          <SplitTable inSample={split.inSample} outOfSample={split.outOfSample} fraction={split.fraction} />
        </Section>
        <Section title="More statistics" info="Sharpe and Sortino use daily close-to-close equity returns, annualised by √252, with a 0% risk-free rate.">
          <div className="tx-bt-statgrid">
            <Stat size="sm" label="Net P&L" value={formatRupees(trade.netPnl)} tone={toneOf(trade.netPnl)} />
            <Stat size="sm" label="Avg win" value={formatRupees(trade.avgWin)} tone="pos" />
            <Stat size="sm" label="Avg loss" value={formatRupees(trade.avgLoss)} tone="neg" />
            <Stat size="sm" label="Losing streak" value={`${trade.longestLosingStreak} trades`} />
            <Stat size="sm" label="Exposure" value={`${(equity.exposure * 100).toFixed(0)}%`} sub="sessions with a position" />
            <Stat
              size="sm"
              label="Costs paid"
              value={formatRupees(result.costs.total + result.costs.slippage)}
              sub={`${formatRupees(result.costs.slippage)} slippage`}
              title={`Charges ${formatRupees(result.costs.total)}: STT ${formatRupees(result.costs.stt)} · brokerage ${formatRupees(result.costs.brokerage)} · NSE ${formatRupees(result.costs.exchange)} · stamp ${formatRupees(result.costs.stamp)} · GST ${formatRupees(result.costs.gst)} · SEBI ${formatRupees(result.costs.sebi)}`}
            />
            <Stat size="sm" label="Best trade" value={result.best ? <TradeRef trade={result.best} /> : "—"} />
            <Stat size="sm" label="Worst trade" value={result.worst ? <TradeRef trade={result.worst} /> : "—"} />
          </div>
          <div className="tx-bt-skips" role="group" aria-label="Signals not taken">
            <span className="tx-bt-skips-title">Signals not taken</span>
            {skipped.map((entry, i) => (
              <div key={entry.label} className="tx-bt-skip">
                <span>{entry.label}</span>
                <span className="tx-bt-skip-bar" aria-hidden="true">
                  <i style={{ width: `${skipShare[i] * 100}%` }} />
                </span>
                <b>{entry.count}</b>
              </div>
            ))}
          </div>
        </Section>
      </div>

      {result.byScreen.length > 0 && (
        <Section title="By strategy" meta={`${result.byScreen.length}`}>
          <DataTable caption="Results by strategy">
            <thead>
              <tr>
                <th className="is-sticky">Strategy</th>
                <th className="is-num">Hold</th>
                <th>First signal</th>
                <th className="is-num">Signals</th>
                <th className="is-num">Trades</th>
                <th className="is-num">Win rate</th>
                <th className="tx-bt-col-r">Avg R</th>
                <th className="is-num">PF</th>
                <th className="is-num">Net P&amp;L</th>
                <th className="is-num">Avg held</th>
              </tr>
            </thead>
            <tbody>
              {result.byScreen.map((row) => (
                <tr key={row.screenId}>
                  <td className="is-sticky">
                    <span className={`tx-bt-strat tx-hz-${row.group}`}>
                      <span className="tx-hz-dot" />
                      <span className="tx-dim">{GROUP_LABEL[row.group]}</span> {row.name}
                    </span>
                  </td>
                  <td className="is-num">{row.holdBars}d</td>
                  <td>{row.firstSignal ? formatDate(row.firstSignal) : "never"}</td>
                  <td className="is-num">{row.signals}</td>
                  <td className="is-num">{row.stats.trades}</td>
                  <td className="is-num">{winRate(row.stats.winRate)}</td>
                  <td className="tx-bt-col-r">
                    <DivergingBar value={row.stats.avgR ?? 0} max={maxR} label={`Average ${formatR(row.stats.avgR)} a trade`} valueText={formatR(row.stats.avgR)} />
                  </td>
                  <td className="is-num">{profitFactor(row.stats.profitFactor, row.stats.trades)}</td>
                  <td className={`is-num ${tone(row.stats.netPnl)}`}>{formatRupees(row.stats.netPnl)}</td>
                  <td className="is-num">{formatRatio(row.stats.avgHoldDays, 1)}</td>
                </tr>
              ))}
            </tbody>
          </DataTable>
        </Section>
      )}

      <Section title="Monthly returns" info="Each month's strategy return; hover a month for NIFTY's.">
        <MonthlyHeatmap months={result.monthly} />
      </Section>

      <Section title="Trades" meta={`${result.trades.length}`} info="Click a row to open its daily chart. OOS marks an out-of-sample trade.">
        <TradeTable trades={result.trades} />
      </Section>

      {data.stamp && (
        <RunStampBar key={`${data.stamp.hash}:${data.stamp.resultHash}`} stamp={data.stamp} result={result} replay={replay(data)} slow="Scanning every stock's history again from scratch (no cache): up to ~15 s." />
      )}
    </div>
  );
}

function TradeRef({ trade }: { trade: BacktestTrade }) {
  return (
    <button type="button" className="tx-bt-traderef" onClick={() => openIdea(trade.symbol)} title={`Open ${trade.symbol}'s daily chart`}>
      {trade.symbol} <span className={tone(trade.pnl)}>{formatR(trade.r)}</span>
      <small>
        {formatDate(trade.entryDate, false)} · {formatRupees(trade.pnl)}
      </small>
    </button>
  );
}

function SplitTable({ inSample, outOfSample, fraction }: { inSample: SampleStats; outOfSample: SampleStats; fraction: number }) {
  const rows: Array<{ label: string; get: (s: SampleStats) => string; num?: (s: SampleStats) => number | null }> = [
    { label: "Period", get: (s) => `${formatDate(s.from, false)} – ${formatDate(s.to, false)}` },
    { label: "Sessions", get: (s) => String(s.equity.sessions) },
    { label: "Trades", get: (s) => String(s.trades.trades) },
    { label: "Win rate", get: (s) => winRate(s.trades.winRate) },
    { label: "Avg R", get: (s) => formatR(s.trades.avgR), num: (s) => s.trades.avgR },
    { label: "Profit factor", get: (s) => profitFactor(s.trades.profitFactor, s.trades.trades) },
    { label: "Return", get: (s) => formatPct(s.equity.totalReturn), num: (s) => s.equity.totalReturn },
    { label: "Max drawdown", get: (s) => formatPct(s.equity.maxDrawdown), num: (s) => s.equity.maxDrawdown },
    { label: "Sharpe", get: (s) => formatRatio(s.equity.sharpe) },
  ];
  return (
    <DataTable dense caption="In-sample against out-of-sample">
      <thead>
        <tr>
          <th />
          <th className="is-num">In ({Math.round((1 - fraction) * 100)}%)</th>
          <th className="is-num">Out ({Math.round(fraction * 100)}%)</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={row.label}>
            <th scope="row" className="tx-bt-rowhead">
              {row.label}
            </th>
            <td className={`is-num ${row.num ? tone(row.num(inSample)) : ""}`}>{row.get(inSample)}</td>
            <td className={`is-num ${row.num ? tone(row.num(outOfSample)) : ""}`}>{row.get(outOfSample)}</td>
          </tr>
        ))}
      </tbody>
    </DataTable>
  );
}

const MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function MonthlyHeatmap({ months }: { months: MonthReturn[] }) {
  if (!months.length) return <EmptyState title="No months in period" compact />;
  const years = [...new Set(months.map((m) => m.year))].sort();
  const scale = Math.max(0.02, ...months.map((m) => Math.abs(m.ret)));
  const yearReturn = (year: number) => months.filter((m) => m.year === year).reduce((acc, m) => acc * (1 + m.ret), 1) - 1;
  return (
    <div className="tx-table-wrap">
      <table className="tx-bt-heat">
        <thead>
          <tr>
            <th />
            {MONTH_NAMES.map((name) => (
              <th key={name}>{name}</th>
            ))}
            <th>Year</th>
          </tr>
        </thead>
        <tbody>
          {years.map((year) => (
            <tr key={year}>
              <th>{year}</th>
              {MONTH_NAMES.map((_, month) => {
                const m = months.find((entry) => entry.year === year && entry.month === month);
                if (!m) return <td key={month} className="is-empty" />;
                const strength = Math.min(1, Math.abs(m.ret) / scale);
                const color = m.ret >= 0 ? "var(--pos)" : "var(--neg)";
                return (
                  <td
                    key={month}
                    style={{ background: `color-mix(in srgb, ${color} ${Math.round(8 + strength * 52)}%, transparent)` }}
                    title={`${MONTH_NAMES[month]} ${year}: strategy ${formatPct(m.ret)}${m.bench !== null ? ` · NIFTY ${formatPct(m.bench)}` : ""}`}
                  >
                    {formatPct(m.ret, 1)}
                  </td>
                );
              })}
              <td className={`tx-bt-heat-year ${tone(yearReturn(year))}`}>{formatPct(yearReturn(year), 1)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

type SortKey = "symbol" | "screen" | "signalDate" | "entryDate" | "exitDate" | "exitReason" | "r" | "pnl" | "pnlPct" | "costs" | "holdDays";

const COLUMNS: Array<{ key: SortKey; label: string; left?: boolean }> = [
  { key: "symbol", label: "Symbol", left: true },
  { key: "screen", label: "Strategy", left: true },
  { key: "signalDate", label: "Signal" },
  { key: "entryDate", label: "Entry" },
  { key: "exitDate", label: "Exit" },
  { key: "exitReason", label: "Reason" },
  { key: "r", label: "R" },
  { key: "pnl", label: "P&L ₹" },
  { key: "pnlPct", label: "P&L %" },
  { key: "costs", label: "Costs" },
  { key: "holdDays", label: "Held" },
];

const REASON: Record<BacktestTrade["exitReason"], string> = { target: "Target", stop: "Stop", time: "Time", end: "Period end" };

function TradeTable({ trades }: { trades: BacktestTrade[] }) {
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: "exitDate", dir: -1 });
  const sorted = useMemo(() => {
    const value = (t: BacktestTrade): number | string =>
      sort.key === "screen" ? (SCREEN_MAP[t.screenId]?.name ?? t.screenId) : sort.key === "costs" ? t.costs + t.slippage : (t[sort.key] as number | string);
    return [...trades].sort((a, b) => {
      const va = value(a);
      const vb = value(b);
      return (typeof va === "string" ? va.localeCompare(vb as string) : va - (vb as number)) * sort.dir || a.id - b.id;
    });
  }, [trades, sort]);

  if (!trades.length) return <EmptyState title="No trades in period" compact />;
  return (
    <DataTable caption="Trades" maxHeight={460} className="tx-bt-trades">
        <thead>
          <tr>
            {COLUMNS.map((column) => (
              <th key={column.key} className={column.left ? (column.key === "symbol" ? "is-sticky" : "") : "is-num"} aria-sort={sort.key === column.key ? (sort.dir === 1 ? "ascending" : "descending") : undefined}>
                <button
                  type="button"
                  className="tx-bt-sort"
                  onClick={() => setSort((current) => (current.key === column.key ? { key: column.key, dir: current.dir === 1 ? -1 : 1 } : { key: column.key, dir: column.left ? 1 : -1 }))}
                >
                  {column.label}
                  {sort.key === column.key ? (sort.dir === 1 ? " ▲" : " ▼") : ""}
                </button>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {sorted.map((t) => {
            const screen = SCREEN_MAP[t.screenId];
            return (
              <tr key={t.id} className="is-clickable" onClick={() => openIdea(t.symbol)} title={`Open ${t.symbol}'s daily chart`}>
                <td className="is-sticky">
                  <button type="button" className="tx-bt-sym" onClick={(event) => (event.stopPropagation(), openIdea(t.symbol))}>
                    {t.symbol}
                  </button>
                  {t.sample === "out" && (
                    <span className="tx-bt-oos-tag" title="Out-of-sample trade">
                      OOS
                    </span>
                  )}
                </td>
                <td>
                  <span className={`tx-bt-strat tx-hz-${screen?.group ?? "swing"}`}>
                    <span className="tx-hz-dot" />
                    {screen?.name ?? t.screenId}
                  </span>
                </td>
                <td className="is-num">{formatDate(t.signalDate, false)}</td>
                <td className="is-num" title={`${t.lots !== null ? `${t.lots} lot${t.lots === 1 ? "" : "s"} · ` : ""}${t.qty} shares`}>
                  {formatDate(t.entryDate, false)} <span className="tx-dim">@ {formatPrice(t.entryPrice)}</span>
                </td>
                <td className="is-num">
                  {formatDate(t.exitDate, false)} <span className="tx-dim">@ {formatPrice(t.exitPrice)}</span>
                </td>
                <td className={`is-num ${t.exitReason === "target" ? "is-up" : t.exitReason === "stop" ? "is-down" : ""}`}>{REASON[t.exitReason]}</td>
                <td className={`is-num ${tone(t.r)}`}>{formatR(t.r)}</td>
                <td className={`is-num ${tone(t.pnl)}`}>{formatRupees(t.pnl)}</td>
                <td className={`is-num ${tone(t.pnlPct)}`}>{formatPct(t.pnlPct / 100)}</td>
                <td className="is-num tx-dim" title={`Charges ${formatRupees(t.costs)} + slippage ${formatRupees(t.slippage)}`}>
                  {formatRupees(t.costs + t.slippage)}
                </td>
                <td className="is-num">{t.holdDays}</td>
              </tr>
            );
          })}
        </tbody>
    </DataTable>
  );
}
