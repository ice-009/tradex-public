"use client";

import { useMemo, useState } from "react";
import { formatPrice } from "@/core/format";
import { dayLabel } from "@/core/reference/timeMachine";
import type { RiskPosition } from "@/core/risk/exposure";
import { isoToDay, stressTest, type ScenarioStress } from "@/core/risk/stress";
import { useStressPaths } from "@/client/stressFeed";
import { useTimeMachine } from "@/client/timeMachine";
import { Button, DataTable, EmptyState, Glyph, Section, Stat, StatRow } from "./kit";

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
    <Section
      variant="plain"
      level={4}
      className="tx-stress"
      title="Crash test"
      info={
        <>
          These positions through past crashes, as if each started today. Each position follows its own split-adjusted bars through the crash; a stock that wasn&apos;t trading then follows its
          sector&apos;s series, else NIFTY scaled by its beta. A gap below a stop fills at the open; costs aren&apos;t charged.
          {report?.proxied.sector.length ? ` Sector stand-in somewhere: ${report.proxied.sector.join(", ")}.` : ""}
          {report?.proxied.market.length ? ` NIFTY × β stand-in somewhere: ${report.proxied.market.join(", ")}.` : ""}
          {data?.status === "ready" && data.notes.length ? ` ${data.notes.join(" ")}` : ""}
        </>
      }
      actions={
        <Button size="sm" variant={open ? "ghost" : "secondary"} icon={open ? undefined : <Glyph.play size={12} />} onClick={() => setOpen(!open)}>
          {open ? "Hide" : "Run"}
        </Button>
      }
    >
      {!open ? null : !symbols.length ? (
        <EmptyState inline title="Nothing to test" />
      ) : !data || data.status === "syncing" ? (
        <EmptyState inline kind="loading" title="Reading crash windows">
          {data?.status === "syncing" ? `${data.progress.done}/${data.progress.total}` : undefined}
        </EmptyState>
      ) : data.status === "error" ? (
        <EmptyState inline kind="error" title="No crash history">
          {data.error}
        </EmptyState>
      ) : !report?.scenarios.length ? (
        <EmptyState inline title="No crash had ended by this day" />
      ) : (
        <>
          <StatRow className="tx-stress-worst">
            <Stat label="Worst with stops" value={rupees(report.worst!.pnl)} tone="neg" sub={`${r(report.worst!.pnl)} · ${report.worst!.name}`} />
            <Stat label="Held, no stops" value={rupees(report.worstHeld!.heldPnl)} tone="neg" sub={`${r(report.worstHeld!.heldPnl)} · ${report.worstHeld!.name}`} />
          </StatRow>
          <DataTable dense caption="Crash scenarios" className="tx-stress-table">
            <thead>
              <tr>
                <th>Crash</th>
                <th className="is-num" title="NIFTY peak to trough">
                  NIFTY
                </th>
                <th className="is-num" title="₹ P&L with every position's stop (a gap fills at the open), in units of your risk per trade">
                  With stops
                </th>
                <th className="is-num" title="Positions stopped (of which through a gap)">
                  Stopped
                </th>
                <th className="is-num" title="₹ P&L with no stops, each position at its worst close of the window">
                  Held
                </th>
              </tr>
            </thead>
            <tbody>
              {report.scenarios.map((scenario) => (
                <ScenarioRow key={scenario.id} scenario={scenario} r={r} total={positions.length} expanded={expanded === scenario.id} onToggle={() => setExpanded(expanded === scenario.id ? null : scenario.id)} />
              ))}
            </tbody>
          </DataTable>
        </>
      )}
    </Section>
  );
}

function ScenarioRow({ scenario, r, total, expanded, onToggle }: { scenario: ScenarioStress; r: (value: number) => string; total: number; expanded: boolean; onToggle: () => void }) {
  return (
    <>
      <tr className="tx-stress-row is-clickable" tabIndex={0} aria-expanded={expanded} onClick={onToggle} onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); onToggle(); } }} title={`${scenario.note}\n${dayLabel(scenario.from)} → ${dayLabel(scenario.to)}. Click for each position.`}>
        <td>
          <span className="tx-stress-caret">{expanded ? "▾" : "▸"}</span> {scenario.name}
        </td>
        <td className={scenario.marketMove !== null && scenario.marketMove < 0 ? "is-num tx-tone tone-neg" : "is-num"}>{scenario.marketMove === null ? "—" : pct(scenario.marketMove)}</td>
        <td className={`is-num tx-tone ${scenario.pnl < 0 ? "tone-neg" : "tone-pos"}`}>
          {rupees(scenario.pnl)} <span className="tx-plan-quiet">{r(scenario.pnl)}</span>
        </td>
        <td className="is-num">
          {scenario.stopped}/{total}
          {scenario.gapped > 0 ? <span className="tx-plan-quiet"> ({scenario.gapped} gap)</span> : null}
        </td>
        <td className={scenario.heldPnl < 0 ? "is-num tx-tone tone-neg" : "is-num"}>{rupees(scenario.heldPnl)}</td>
      </tr>
      {expanded &&
        scenario.positions.map((row) => (
          <tr key={`${row.kind}:${row.symbol}`} className="tx-stress-detail">
            <td title={row.sourceLabel ?? undefined}>
              {row.symbol} <span className="tx-plan-quiet">{SOURCE_TEXT[row.source]}</span>
            </td>
            <td className={row.move < 0 ? "is-num tx-tone tone-neg" : "is-num"}>{pct(row.move)}</td>
            <td className={`is-num tx-tone ${row.pnl < 0 ? "tone-neg" : "tone-pos"}`}>
              {rupees(row.pnl)} <span className="tx-plan-quiet">{row.r === null ? "" : `${row.r.toFixed(1)}R`}</span>
            </td>
            <td className="is-num">{row.exit === "held" ? "—" : `${row.exit === "gap" ? "gap " : ""}${row.exitDay !== null ? dayLabel(row.exitDay) : ""}`}</td>
            <td className={row.heldPnl < 0 ? "is-num tx-tone tone-neg" : "is-num"}>{rupees(row.heldPnl)}</td>
          </tr>
        ))}
    </>
  );
}
