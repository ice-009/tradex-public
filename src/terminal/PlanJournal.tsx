"use client";

import { useMemo, useState } from "react";
import type { TradeDto, TradesResponse } from "@/contracts/api";
import { formatPrice } from "@/core/format";
import { istParts } from "@/core/market/session";
import { signedR } from "@/core/plan/evidence";
import { EXIT_REASONS, realisedR, slippageR } from "@/core/plan/journal";
import { Button, EmptyState, ProgressRing, Section, Sparkline, Stat, StatRow, cx, toneOf } from "./kit";
import { openIdea } from "./ideaActions";
import { TradeCard, TradeDetail } from "./trade/TradeCard";
import { closedStatus, rCell, sizeText } from "./trade/tradeModel";
import { cumulative, day, setupName, signedRupees } from "./planFormat";

// The journal of closed trades in the Plan tab: the record at a glance (won as
// a ring, R per trade and in total, the path of R trade by trade as a
// sparkline, slippage against the plan) and the trades themselves behind
// "Show trades", each a TradeCard (#162): how it closed, the bar with the
// exit on it, the R it made; the plan against your fills behind the chevron.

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
        <ul className="tx-trade-list tx-plan-closed" aria-label="Closed trades">
          {closed.map((trade) => (
            <ClosedTrade key={trade.id} trade={trade} />
          ))}
        </ul>
      )}
    </Section>
  );
}

/** A closed trade as a TradeCard: how it closed, the bar with the exit on it, the R it made and the size; the plan against your fills, slippage and notes behind the chevron. */
function ClosedTrade({ trade }: { trade: TradeDto }) {
  const exitPrice = trade.exitPrice ?? trade.entryPrice;
  const r = realisedR({ ...trade, exitPrice });
  const s = slippageR({ ...trade, exitPrice, plannedExit: trade.plannedExit });
  const total = s.entry + (s.exit ?? 0);
  const why = EXIT_REASONS.find((entry) => entry.id === trade.exitReason)?.label ?? "—";
  const closedOn = trade.exitAt ? day(istParts(trade.exitAt).day) : "—";
  return (
    <TradeCard
      symbol={trade.symbol}
      side={trade.side}
      instrument={trade.instrument}
      status={closedStatus(trade.exitReason)}
      meta={`${setupName(trade)} · ${closedOn}`}
      onOpen={() => openIdea(trade.symbol)}
      levels={{ stop: trade.stop, entry: trade.entryPrice, target: trade.target, last: trade.exitPrice, entryName: "Fill", lastName: "exit", exitText: why }}
      r={{ ...rCell("final", r, 2), title: "Before charges, on the planned risk" }}
      size={sizeText(trade)}
      details={
        <>
          <TradeDetail label="Closed">
            {closedOn} · {why}
          </TradeDetail>
          <TradeDetail label="Entry">
            {formatPrice(trade.entryPrice)} <span className="tx-plan-quiet">(plan {formatPrice(trade.plannedEntry)})</span>
          </TradeDetail>
          <TradeDetail label="Exit">
            {formatPrice(trade.exitPrice ?? NaN)} {trade.plannedExit !== null && <span className="tx-plan-quiet">(plan {formatPrice(trade.plannedExit)})</span>}
          </TradeDetail>
          <TradeDetail label="Slippage">
            <span className={cx(total > 0 && "tx-tone tone-neg")} title="Entry + exit slippage against the plan, R (negative = worse)">
              {slip(total)}
            </span>
          </TradeDetail>
          {trade.notes && <TradeDetail label="Notes">{trade.notes}</TradeDetail>}
        </>
      }
    />
  );
}
