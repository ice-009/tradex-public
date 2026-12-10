"use client";

import { useState } from "react";
import "./labCard.css";
import { QuantileBars } from "./LabCardCharts";
import { DataTable, Disclosure, EmptyState, InfoTip, Pill, Section, Select, Stat, toneOf } from "./kit";
import type { LabResponse } from "@/contracts/api";
import type { HorizonReport, LabReport, SpreadPair } from "@/core/lab/engine";
import { isoDay, num, pct, share, turnoverRows, verdictOf } from "@/core/lab/format";
import { api } from "@/client/api";
import { cardHref } from "./labLinks";
import { LabTrials } from "./LabTrials";
import { RunStampBar, type Replay } from "./RunStampBar";

// A Signal Lab report (src/core/lab/engine.ts), as tables — the same numbers
// the CLI prints (src/core/lab/format.ts). Charts are kept to one: the decay
// of the spread by horizon; the report card (LabCards.tsx, #23) has the rest.

type Ready = Extract<LabResponse, { status: "ready" }>;

const replay =
  (data: Ready) =>
  async (signal: AbortSignal): Promise<Replay> => {
    const answer = await api.replayLab({ stamp: data.stamp }, signal);
    return answer.status === "error" ? { error: answer.error } : { stamp: answer.stamp, result: answer.report };
  };

/** Buckets some stock fell in (a binary signal uses only Q1 and the top one). */
const usedBuckets = (report: LabReport) => Array.from({ length: report.quantiles }, (_, b) => b).filter((b) => (report.byHorizon[0]?.quantiles[b]?.stocks ?? 0) > 0);

const tone = (value: number | null | undefined) => (value === null || value === undefined || !Number.isFinite(value) || value === 0 ? "" : value > 0 ? "is-pos" : "is-neg");
/** A t-stat beyond ±2 is shown bold. */
const tCell = (t: number | null) => <td className={Math.abs(t ?? 0) >= 2 ? "tx-lab-strong" : ""}>{num(t)}</td>;

const VERDICT: Record<ReturnType<typeof verdictOf>, { label: string; title: string }> = {
  PASS: { label: "Edge", title: "Net spread > 0 in the first 60% and the last 40% of the period, Newey–West t > 2, at least 30 days" },
  weak: { label: "Weak", title: "Net spread above zero, but not in both parts or not with t > 2" },
  none: { label: "None", title: "Net spread at or below zero" },
};

export function LabResults({ data }: { data: Ready }) {
  const { report, stamp, trials } = data;
  const { period, universe, signal } = report;
  const [selected, setSelected] = useState(report.byHorizon[0]?.horizon);
  const horizon = report.byHorizon.find((h) => h.horizon === selected) ?? report.byHorizon[0];
  const params = Object.entries(signal.params)
    .map(([key, value]) => `${key} ${value}`)
    .join(", ");
  return (
    <div className="tx-bt-results tx-lab-results">
      <div className="tx-lab-head">
        <Pill>{signal.name}</Pill>
        <span className="tx-bt-quiet">{isoDay(period.from)} – {isoDay(period.to)}</span>
        <InfoTip label="Run details">
          {params || "Default parameters"} · {period.days} ranked sessions · {universe.symbols} stocks,
          {universe.perDay.mean.toFixed(0)} a day · Q{report.quantiles} = highest values ·
          {pct(report.costPerTrade, 3)} round trip ({data.costs.label}) ·
          {report.observations.toLocaleString("en-IN")} observations {data.runtime.cached ? "· cached" : ""}
        </InfoTip>
        <div className="tx-lab-links">
          <a href={cardHref(signal.id, signal.variantKey)} target="_blank" rel="noreferrer">Open report card ↗</a>
          <a href="/lab" target="_blank" rel="noreferrer">All report cards ↗</a>
        </div>
      </div>
      {horizon ? (
        <div className="tx-lab-hero">
          <Section title="Bucket returns" info="Gross forward returns, ranked lowest to highest. Hover or focus each bar for numbers." actions={
            <Select label="Result horizon" shortLabel="Horizon" size="sm" options={report.byHorizon.map((h) => ({value: h.horizon, label: `${h.horizon}d`}))} value={horizon.horizon} onChange={setSelected} />
          }>
            <QuantileBars report={report} horizon={horizon} />
          </Section>
          <div className="tx-lab-tiles">
            <Stat className="tx-bt-tile" size="lg" label="Net spread" value={pct(horizon.spread.net.mean, 3)} tone={toneOf(horizon.spread.net.mean)} sub={`${horizon.horizon} sessions · Q${report.quantiles} − Q1`} />
            <Stat className="tx-bt-tile" size="lg" label="Hit rate" value={share(horizon.spread.net.hitRate)} />
            <Stat className="tx-bt-tile" size="lg" label="Net t-stat" value={num(horizon.spread.net.t)} sub={VERDICT[verdictOf(horizon)].label} />
            <Stat className="tx-bt-tile" size="lg" label="Ranked sessions" value={horizon.spread.net.n.toLocaleString("en-IN")} sub={`${universe.symbols} stocks`} />
          </div>
        </div>
      ) : <EmptyState title="No horizons returned" compact />}

      <RunStampBar key={`${stamp.hash}:${stamp.resultHash}`} stamp={stamp} result={report} replay={replay(data)} slow="Reading and computing again from scratch (no cache)." />

      {report.notes.length > 0 && (
        <Disclosure summary={`${report.notes.length} data notes`}><ul className="tx-bt-notes">
          {report.notes.map((note) => (
            <li key={note}>{note}</li>
          ))}
        </ul></Disclosure>
      )}

      <Section title="Long–short spread" info="Q highest minus Q1, per formation day. Newey–West t-stats correct for overlapping returns at lag h − 1.">
        <div className="tx-lab-wrap">
          <DataTable className="tx-lab-table">
            <thead>
              <tr>
                <th className="is-left">Horizon</th>
                <th className="is-num">Gross</th>
                <th className="is-num">Net</th>
                <th className="is-num">t (net)</th>
                <th className="is-num">Days</th>
                <th title="Net spread, non-overlapping, annualised">Sharpe / yr</th>
                <th title="Share of days the net spread was positive">Hit</th>
                <th title="Rank correlation of signal and forward return per day (information coefficient)">IC</th>
                <th className="is-num">IC t</th>
                <th title="If each leg is held between rebalances every h sessions and only replaced stocks pay costs">Net @ turnover</th>
                <th className="is-num">Verdict</th>
              </tr>
            </thead>
            <tbody>
              {report.byHorizon.map((h) => {
                const verdict = VERDICT[verdictOf(h)];
                return (
                  <tr key={h.horizon} className="is-static">
                    <th className="is-left">{h.horizon}d</th>
                    <td className={`is-num ${tone(h.spread.gross.mean)}`}>{pct(h.spread.gross.mean, 3)}</td>
                    <td className={`is-num ${tone(h.spread.net.mean)}`}>{pct(h.spread.net.mean, 3)}</td>
                    {tCell(h.spread.net.t)}
                    <td className="is-num">{h.spread.net.n}</td>
                    <td className="is-num">{num(h.sharpeAnnual)}</td>
                    <td className="is-num">{share(h.spread.net.hitRate)}</td>
                    <td className="is-num">{num(h.ic.mean, 3)}</td>
                    {tCell(h.ic.t)}
                    <td className={`is-num ${tone(h.netAtTurnover)}`}>{pct(h.netAtTurnover, 3)}</td>
                    <td title={verdict.title} className={verdictOf(h) === "PASS" ? "is-pos" : ""}>
                      {verdict.label}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </DataTable>
        </div>
      </Section>

      <div className="tx-bt-two">
        <Section title="Bucket details" info="Gross mean per day, with t-statistics.">
          <QuantileTable report={report} />
        </Section>
        <Section title="Decay" info="Gross spread by horizon; bars show that session alone.">
          <DecayChart report={report} />
        </Section>
      </div>

      <Section title="Regime and time" info={`NIFTY above or below its 200-day average; first 60% and last 40% of sessions. Split ${isoDay(report.byHorizon[0]?.split.splitDate)}. Each group shows net spread, t-stat, days.`}>
        <div className="tx-lab-wrap">
          <DataTable className="tx-lab-table">
            <thead>
              <tr>
                <th className="is-left">Horizon</th>
                <th colSpan={3}>NIFTY up</th>
                <th colSpan={3}>NIFTY down</th>
                <th colSpan={3}>First 60%</th>
                <th colSpan={3}>Last 40%</th>
              </tr>
            </thead>
            <tbody>
              {report.byHorizon.map((h) => (
                <tr key={h.horizon} className="is-static">
                  <th className="is-left">{h.horizon}d</th>
                  <SplitCells pair={h.regimes.up} />
                  <SplitCells pair={h.regimes.down} />
                  <SplitCells pair={h.split.first} />
                  <SplitCells pair={h.split.last} />
                </tr>
              ))}
            </tbody>
          </DataTable>
        </div>
      </Section>

      <div className="tx-bt-two">
        <Section title="Turnover" info="Share of a leg replaced since the last rebalance.">
          <DataTable className="tx-lab-table">
            <thead>
              <tr>
                <th className="is-left">Rebalance</th>
                <th className="is-num">Long</th>
                <th className="is-num">Short</th>
                {usedBuckets(report).map((b) => (
                  <th key={b}>Q{b + 1}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {turnoverRows(report).map(({ label, turnover }) => (
                <tr key={label} className="is-static">
                  <th className="is-left">{label}</th>
                  <td className="is-num">{share(turnover.long)}</td>
                  <td className="is-num">{share(turnover.short)}</td>
                  {usedBuckets(report).map((b) => (
                    <td key={b}>{share(turnover.buckets[b])}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </DataTable>
        </Section>
        <Section title="Multiple testing" info="Every run is a trial. The deflated Sharpe ratio counts all variants and horizons.">
          {trials.error ? (
            <EmptyState kind="error" title="Trials were not recorded" compact><InfoTip label="Trial error details">{trials.error}</InfoTip></EmptyState>
          ) : (
            <LabTrials ideaId={trials.ideaId} reloadKey={stamp.hash} />
          )}
          {trials.skipped.length > 0 && (
            <Disclosure summary="Unrecorded trials">{trials.skipped.map((entry) => `${entry.horizon}d (${entry.reason})`).join("; ")}</Disclosure>
          )}
        </Section>
      </div>
    </div>
  );
}

function SplitCells({ pair }: { pair: SpreadPair }) {
  return (
    <>
      <td className={`is-num ${tone(pair.net.mean)}`}>{pct(pair.net.mean, 3)}</td>
      {tCell(pair.net.t)}
      <td className="tx-dim">{pair.net.n}</td>
    </>
  );
}

function QuantileTable({ report }: { report: LabReport }) {
  const first = report.byHorizon[0];
  return (
    <div className="tx-lab-wrap">
      <DataTable className="tx-lab-table">
        <thead>
          <tr>
            <th className="is-left">Bucket</th>
            <th className="is-num">Stocks</th>
            {report.byHorizon.map((h) => (
              <th key={h.horizon}>{h.horizon}d</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {usedBuckets(report).map((b) => (
            <tr key={b} className="is-static">
              <th className="is-left">Q{b + 1}</th>
              <td className="is-num">{first ? first.quantiles[b].stocks.toFixed(1) : "—"}</td>
              {report.byHorizon.map((h: HorizonReport) => (
                <td key={h.horizon} className={tone(h.quantiles[b].gross)}>
                  {pct(h.quantiles[b].gross, 3)} <span className="tx-dim">({num(h.quantiles[b].t, 1)})</span>
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </DataTable>
    </div>
  );
}

/** Cumulative gross spread by horizon (line) and each session's own spread (bars), as an SVG. */
function DecayChart({ report }: { report: LabReport }) {
  const points = report.decay;
  if (!points.length) return <EmptyState title="No decay measured yet" compact />;
  const width = 420;
  const height = 150;
  const pad = { left: 44, right: 8, top: 8, bottom: 20 };
  const values = points.flatMap((p) => [p.gross ?? 0, p.marginal ?? 0, 0]);
  const lo = Math.min(...values);
  const hi = Math.max(...values);
  const span = hi - lo || 1;
  const x = (i: number) => pad.left + ((i + 0.5) / points.length) * (width - pad.left - pad.right);
  const y = (v: number) => pad.top + ((hi - v) / span) * (height - pad.top - pad.bottom);
  const barWidth = Math.max(2, ((width - pad.left - pad.right) / points.length) * 0.6);
  const line = points.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(p.gross ?? 0).toFixed(1)}`).join("");
  return (
    <div className="tx-bt-chart tx-lab-decay">
      <svg viewBox={`0 0 ${width} ${height}`} width="100%" role="img" aria-label="Spread by horizon">
        <line x1={pad.left} x2={width - pad.right} y1={y(0)} y2={y(0)} className="tx-lab-axis" />
        <text x={pad.left - 6} y={y(hi) + 4} className="tx-lab-tick" textAnchor="end">
          {pct(hi, 2)}
        </text>
        <text x={pad.left - 6} y={y(lo) + 4} className="tx-lab-tick" textAnchor="end">
          {pct(lo, 2)}
        </text>
        {points.map((p, i) => (
          <rect
            key={p.horizon}
            x={x(i) - barWidth / 2}
            width={barWidth}
            y={Math.min(y(0), y(p.marginal ?? 0))}
            height={Math.abs(y(p.marginal ?? 0) - y(0))}
            className={(p.marginal ?? 0) >= 0 ? "tx-lab-bar is-pos" : "tx-lab-bar is-neg"}
          >
            <title>{`Session ${p.horizon} alone: ${pct(p.marginal, 3)} (t ${num(p.marginalT)}); cumulative ${pct(p.gross, 3)} (t ${num(p.t)}), net ${pct(p.net, 3)}`}</title>
          </rect>
        ))}
        <path d={line} className="tx-lab-line" />
        {points.map((p, i) =>
          p.horizon === 1 || p.horizon % 5 === 0 || p.horizon === points.length ? (
            <text key={p.horizon} x={x(i)} y={height - 6} className="tx-lab-tick" textAnchor="middle">
              {p.horizon}
            </text>
          ) : null,
        )}
      </svg>
    </div>
  );
}
