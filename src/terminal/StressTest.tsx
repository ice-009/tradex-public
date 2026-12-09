"use client";

import { useMemo, useState } from "react";
import { formatPrice } from "@/core/format";
import { dayLabel } from "@/core/reference/timeMachine";
import type { RiskPosition } from "@/core/risk/exposure";
import { isoToDay, stressTest, type ScenarioStress } from "@/core/risk/stress";
import { useStressPaths } from "@/client/stressFeed";
import { useTimeMachine } from "@/client/timeMachine";

// The crash stress test (issue #41): the exposure view's positions replayed
// through past crashes as if each started today — with their stops, and held
// without them. The numbers are src/core/risk/stress.ts's; this file only
// shows them. In the Time Machine only crashes that had ended by that day count.

const rupees = (value: number) => `${value < 0 ? "−" : value > 0 ? "+" : ""}₹${formatPrice(Math.abs(value), 0)}`;
const pct = (value: number) => `${value < 0 ? "−" : "+"}${Math.abs(value * 100).toFixed(0)}%`;
const SOURCE_TEXT = { stock: "own bars", sector: "its sector", market: "NIFTY × β" } as const;

export function StressTest({ positions, beta, perTrade }: { positions: readonly RiskPosition[]; beta: Record<string, number | null>; perTrade: number }) {
  const [open, setOpen] = useState(false);
  const [expanded, setExpanded] = useState<string | null>(null);
  const asOf = useTimeMachine((state) => state.asOf);
  const symbols = useMemo(() => [...new Set(positions.map((position) => position.symbol))], [positions]);
  const data = useStressPaths(symbols, open && symbols.length > 0);
  const report = useMemo(() => {
    if (data?.status !== "ready") return null;
    const cutoff = asOf ? isoToDay(asOf) : Number.POSITIVE_INFINITY;
    // The server's industries fill in positions the plan didn't classify.
    const withIndustry = positions.map((position) => (position.industry ? position : { ...position, industry: data.industries[position.symbol] ?? "" }));
    const report = stressTest(withIndustry, data.scenarios, beta);
    const scenarios = report.scenarios.filter((scenario) => scenario.to < cutoff);
    const by = (pick: (entry: ScenarioStress) => number) => (scenarios.length ? scenarios.reduce((worst, entry) => (pick(entry) < pick(worst) ? entry : worst)) : null);
    return { ...report, scenarios, worst: by((entry) => entry.pnl), worstHeld: by((entry) => entry.heldPnl) };
  }, [data, positions, beta, asOf]);
  const r = (value: number) => `${(value / perTrade).toFixed(1)}R`;

  return (
    <div className="tx-stress">
      <div className="tx-stress-head">
        <b>Crash test</b>
        <span className="tx-dim">these positions through past crashes, as if each started today</span>
        <button type="button" className="tx-scr-clear tx-exposure-toggle" onClick={() => setOpen(!open)}>
          {open ? "Hide" : "Run"}
        </button>
      </div>
      {!open ? null : !symbols.length ? (
        <p className="tx-scr-note">Nothing to test.</p>
      ) : !data || data.status === "syncing" ? (
        <p className="tx-scr-note">Reading the crash windows from the Market Data Hub{data?.status === "syncing" ? ` (${data.progress.done}/${data.progress.total})` : ""}…</p>
      ) : data.status === "error" ? (
        <p className="tx-scr-note">No crash history: {data.error}</p>
      ) : !report?.scenarios.length ? (
        <p className="tx-scr-note">No crash had ended by this day.</p>
      ) : (
        <>
          <p className="tx-stress-worst">
            Worst with stops: <b className="is-neg">{rupees(report.worst!.pnl)}</b> ({r(report.worst!.pnl)}) in the {report.worst!.name}. Held without stops: <b className="is-neg">{rupees(report.worstHeld!.heldPnl)}</b> ({r(report.worstHeld!.heldPnl)}) in the {report.worstHeld!.name}.
          </p>
          <table className="tx-scr-track tx-stress-table">
            <thead>
              <tr>
                <th className="is-left">Crash</th>
                <th title="NIFTY peak to trough">NIFTY</th>
                <th title="₹ P&L with every position's stop (a gap fills at the open), in units of your risk per trade">With stops</th>
                <th title="Positions stopped (of which through a gap)">Stopped</th>
                <th title="₹ P&L with no stops, each position at its worst close of the window">Held</th>
              </tr>
            </thead>
            <tbody>
              {report.scenarios.map((scenario) => (
                <ScenarioRow key={scenario.id} scenario={scenario} r={r} total={positions.length} expanded={expanded === scenario.id} onToggle={() => setExpanded(expanded === scenario.id ? null : scenario.id)} />
              ))}
            </tbody>
          </table>
          <p className="tx-scr-note">
            Each position follows its own split-adjusted bars through the crash; a stock that wasn&apos;t trading then follows its sector&apos;s series, else NIFTY scaled by its beta.
            {report.proxied.sector.length > 0 ? ` Sector stand-in somewhere: ${report.proxied.sector.join(", ")}.` : ""}
            {report.proxied.market.length > 0 ? ` NIFTY × β stand-in somewhere: ${report.proxied.market.join(", ")}.` : ""} A gap below a stop fills at the open; costs aren&apos;t charged. {data.notes.join(" ")}
          </p>
        </>
      )}
    </div>
  );
}

function ScenarioRow({ scenario, r, total, expanded, onToggle }: { scenario: ScenarioStress; r: (value: number) => string; total: number; expanded: boolean; onToggle: () => void }) {
  return (
    <>
      <tr className="tx-stress-row" onClick={onToggle} title={`${scenario.note}\n${dayLabel(scenario.from)} → ${dayLabel(scenario.to)}. Click for each position.`}>
        <td className="is-left">
          <span className="tx-stress-caret">{expanded ? "▾" : "▸"}</span> {scenario.name}
        </td>
        <td className={scenario.marketMove !== null && scenario.marketMove < 0 ? "is-neg" : undefined}>{scenario.marketMove === null ? "—" : pct(scenario.marketMove)}</td>
        <td className={scenario.pnl < 0 ? "is-neg" : "is-pos"}>
          {rupees(scenario.pnl)} <span className="tx-dim">{r(scenario.pnl)}</span>
        </td>
        <td>
          {scenario.stopped}/{total}
          {scenario.gapped > 0 ? <span className="tx-dim"> ({scenario.gapped} gap)</span> : null}
        </td>
        <td className={scenario.heldPnl < 0 ? "is-neg" : undefined}>{rupees(scenario.heldPnl)}</td>
      </tr>
      {expanded &&
        scenario.positions.map((row) => (
          <tr key={`${row.kind}:${row.symbol}`} className="tx-stress-detail">
            <td className="is-left" title={row.sourceLabel ?? undefined}>
              {row.symbol} <span className="tx-dim">{SOURCE_TEXT[row.source]}</span>
            </td>
            <td className={row.move < 0 ? "is-neg" : undefined}>{pct(row.move)}</td>
            <td className={row.pnl < 0 ? "is-neg" : "is-pos"}>
              {rupees(row.pnl)} <span className="tx-dim">{row.r === null ? "" : `${row.r.toFixed(1)}R`}</span>
            </td>
            <td>{row.exit === "held" ? "—" : `${row.exit === "gap" ? "gap " : ""}${row.exitDay !== null ? dayLabel(row.exitDay) : ""}`}</td>
            <td className={row.heldPnl < 0 ? "is-neg" : undefined}>{rupees(row.heldPnl)}</td>
          </tr>
        ))}
    </>
  );
}
