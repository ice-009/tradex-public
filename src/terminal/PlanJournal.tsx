"use client";

import { useMemo, useState } from "react";
import type { TradesResponse } from "@/contracts/api";
import { formatPrice } from "@/core/format";
import { istParts } from "@/core/market/session";
import { signedR } from "@/core/plan/evidence";
import { EXIT_REASONS, realisedR, slippageR } from "@/core/plan/journal";
import { Button, DataTable, EmptyState, ProgressRing, Section, Sparkline, Stat, StatRow, cx, toneOf } from "./kit";
import { cumulative, day, setupName, signedRupees } from "./planFormat";

// The journal of closed trades in the Plan tab: the record at a glance (won as
// a ring, R per trade and in total, the path of R trade by trade as a
// sparkline, slippage against the plan) and the trades themselves behind
// "Show trades".

/** Slippage in R, signed for the reader: positive = you did better than the plan. */
const slip = (value: number | null) => (value === null ? "—" : `${value > 0 ? "−" : "+"}${Math.abs(value).toFixed(2)}R`);

export function Journal({ trades }: { trades: TradesResponse | null }) {
  const [open, setOpen] = useState(false);
  const closed = useMemo(() => (trades?.trades ?? []).filter((trade) => trade.status === "closed").sort((a, b) => (b.exitAt ?? 0) - (a.exitAt ?? 0)), [trades]);
  const path = useMemo(() => cumulative([...closed].reverse().map((trade) => realisedR({ ...trade, exitPrice: trade.exitPrice ?? trade.entryPrice }))), [closed]);
  const summary = trades?.journal;
  if (!summary || !summary.trades) {
    return (
      <Section className="tx-plan-section tx-plan-journal" variant="plain" title="Journal">
        <EmptyState inline title="No closed trades yet">
          R and slippage show here.
        </EmptyState>
      </Section>
    );
  }
  return (
    <Section
      className="tx-plan-section tx-plan-journal" variant="plain"
      title="Journal"
      meta={`${summary.trades} closed`}
      actions={
        <Button size="sm" variant="ghost" pressed={open} onClick={() => setOpen(!open)}>
          {open ? "Hide trades" : "Show trades"}
        </Button>
      }
    >
      <StatRow className="tx-plan-summary" label="Journal summary">
        <Stat
          label="Won"
          size="sm"
          title="Share of closed trades that made money after charges"
          value={
            <span className="tx-plan-won">
              <ProgressRing value={summary.wins} max={summary.trades} text="" size={18} label={`${summary.wins} of ${summary.trades} won`} tone={summary.wins * 2 >= summary.trades ? "pos" : "neg"} />
              {summary.wins}/{summary.trades}
            </span>
          }
        />
        <Stat label="Avg / trade" size="sm" title="Average R per trade after charges (your fills include your slippage)" value={signedR(summary.avgNetR)} tone={toneOf(summary.avgNetR)} />
        <Stat label="Total" size="sm" value={signedR(summary.totalNetR, 1)} tone={toneOf(summary.totalNetR)} sub={`${signedRupees(summary.pnl)} gross`} />
        {path.length > 1 && (
          <Stat label="Path" size="sm" title="Running total of R, trade by trade (before charges)" value={<Sparkline values={[0, ...path]} width={72} height={20} tone={toneOf(path[path.length - 1])} label={`R trade by trade, ending ${signedR(path[path.length - 1], 1)}`} />} />
        )}
        <Stat
          label="Slippage in / out"
          size="sm"
          title={`Your fills vs the plan's, in R (negative = worse than planned). Exit compared on ${summary.exitCompared} trades.`}
          value={`${slip(summary.entrySlipR)} / ${slip(summary.exitSlipR)}`}
        />
      </StatRow>
      {open && (
        <DataTable dense caption="Closed trades" className="tx-plan-closed">
          <thead>
            <tr>
              <th>Closed</th>
              <th className="is-sticky">Stock</th>
              <th>Setup</th>
              <th className="is-num" title="Your fill (plan)">
                Entry
              </th>
              <th className="is-num" title="Your fill (plan)">
                Exit
              </th>
              <th>Why</th>
              <th className="is-num" title="Before charges, on the planned risk">
                R
              </th>
              <th className="is-num" title="Entry + exit slippage against the plan, R (negative = worse)">
                Slip
              </th>
            </tr>
          </thead>
          <tbody>
            {closed.map((trade) => {
              const r = realisedR({ ...trade, exitPrice: trade.exitPrice ?? trade.entryPrice });
              const s = slippageR({ ...trade, exitPrice: trade.exitPrice ?? trade.entryPrice, plannedExit: trade.plannedExit });
              const total = s.entry + (s.exit ?? 0);
              return (
                <tr key={trade.id} title={trade.notes ?? undefined}>
                  <td>{trade.exitAt ? day(istParts(trade.exitAt).day) : "—"}</td>
                  <td className="is-sticky">{trade.symbol}</td>
                  <td>{setupName(trade)}</td>
                  <td className="is-num">
                    {formatPrice(trade.entryPrice)} <span className="tx-plan-quiet">({formatPrice(trade.plannedEntry)})</span>
                  </td>
                  <td className="is-num">
                    {formatPrice(trade.exitPrice ?? NaN)} {trade.plannedExit !== null && <span className="tx-plan-quiet">({formatPrice(trade.plannedExit)})</span>}
                  </td>
                  <td>{EXIT_REASONS.find((entry) => entry.id === trade.exitReason)?.label ?? "—"}</td>
                  <td className={cx("is-num tx-tone", `tone-${toneOf(r)}`)}>{signedR(r)}</td>
                  <td className={cx("is-num", total > 0 && "tx-tone tone-neg")}>{slip(total)}</td>
                </tr>
              );
            })}
          </tbody>
        </DataTable>
      )}
    </Section>
  );
}
