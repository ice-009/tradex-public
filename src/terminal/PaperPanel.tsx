"use client";

import { useState } from "react";
import "./replay.css";
import type { PaperResponse, PaperTradeDto } from "@/contracts/api";
import { formatPrice } from "@/core/format";
import { signedR } from "@/core/plan/evidence";
import { paperCsv } from "@/core/plan/paper";
import { exitShort } from "@/core/plan/instructions";
import { dayLabel, isoDay } from "@/core/reference/timeMachine";
import { SCREEN_MAP } from "@/core/screener/screens";
import { newPaperSession, paperRemove, usePaperFeed } from "@/client/paperFeed";
import { useTimeMachine } from "@/client/timeMachine";
import { Button, EmptyState, Glyph, IconButton, InfoTip, PanelHeader, Stat, StatRow, toneOf } from "./kit";
import { openIdea } from "./ideaActions";
import { useTerminal } from "./store";
import { TradeCard, TradeDetail } from "./trade/TradeCard";
import { exitLabel, paperStatus, rCell, sizeText } from "./trade/tradeModel";

// Trade › Positions in a replay (the Paper tab of issue #32): the paper trades
// of the current replay session, graded by the server as of the day shown —
// pending buy-stops, open trades with their mark, closed ones with how they
// closed — each a TradeCard (#162), and the session's summary as kit Stats:
// trades, hit rate, net R, ₹ P&L after costs, max drawdown, and what the
// plan's evidence expected of the same trades. Export as CSV or JSON. Paper
// trades live apart from your real journal.

const rupees = (value: number) => `${value < 0 ? "−" : ""}₹${formatPrice(Math.abs(value), 0)}`;

function download(name: string, type: string, text: string) {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([text], { type }));
  link.download = name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

export function PaperPanel() {
  const height = useTerminal((state) => state.screener.height);
  const maximized = useTerminal((state) => state.screener.maximized);
  const asOf = useTimeMachine((state) => state.asOf);
  const data = usePaperFeed((feed) => feed.data);
  const error = usePaperFeed((feed) => feed.error);
  const loading = usePaperFeed((feed) => feed.loading);
  return (
    <section className="tx-scr tx-paper" aria-label="Paper trades" style={{ height: maximized ? undefined : `min(${height}px, 42vh)` }} data-testid="paper-panel">
      <PanelHeader
        title="Paper trades"
        subtitle={asOf && data ? `Graded as of ${dayLabel(data.day)} close${loading ? " · updating…" : ""}` : undefined}
        actions={
          <>
            {data && data.trades.length > 0 && (
              <>
                <Button size="sm" variant="ghost" onClick={() => download(`paper-${isoDay(data.day)}.csv`, "text/csv", paperCsv(data.trades))}>
                  Export CSV
                </Button>
                <Button size="sm" variant="ghost" onClick={() => download(`paper-${isoDay(data.day)}.json`, "application/json", JSON.stringify(data, null, 2))}>
                  JSON
                </Button>
              </>
            )}
            {asOf && (
              <Button size="sm" title="Start a new paper session (this one is kept)" onClick={() => void newPaperSession()}>
                New session
              </Button>
            )}
            {data && (
              <InfoTip label="How paper trades fill">
                Fills follow the plan: a close entry buys at that session&apos;s close; a buy-stop fills only if the next session trades through it (at the open if it opens above); BTST sells at the next open. Exits: the
                stop (at the open if it gaps below), the target, a trailing low where the setup has one, else the close after the holding period. Net of slippage and charges ({data.costs.label}).
              </InfoTip>
            )}
          </>
        }
      />
      {!asOf ? (
        <EmptyState icon={<Glyph.clock size={22} />} title="Replay only">
          Pick a past day, then &quot;Paper take&quot; ideas in Today.
        </EmptyState>
      ) : error ? (
        <EmptyState kind="error" title="Couldn't load paper trades">
          {error}
        </EmptyState>
      ) : !data ? (
        <EmptyState kind="loading" title="Grading paper trades" />
      ) : (
        <div className="tx-paper-body">
          <Summary data={data} />
          {data.trades.length ? (
            <ul className="tx-trade-list" aria-label="Paper trades">
              {data.trades.map((trade) => (
                <PaperTrade key={trade.id} trade={trade} />
              ))}
            </ul>
          ) : (
            <EmptyState compact title="No paper trades yet">
              &quot;Paper take&quot; an idea in Today; it fills as you step forward.
            </EmptyState>
          )}
          {data.notes.map((note) => (
            <p key={note} className="tx-scr-note">
              {note}
            </p>
          ))}
        </div>
      )}
    </section>
  );
}

function Summary({ data }: { data: PaperResponse }) {
  const s = data.summary;
  return (
    <div data-testid="paper-summary">
      <StatRow className="tx-paper-summary" label="Paper session summary">
        <Stat
          size="sm"
          label="Trades"
          value={s.taken}
          sub={`${s.closed} closed · ${s.open} open${s.pending ? ` · ${s.pending} working` : ""}${s.unfilled ? ` · ${s.unfilled} not filled` : ""}`}
        />
        <Stat size="sm" label="Hit rate" value={s.hitRate === null ? "—" : `${Math.round(s.hitRate * 100)}%`} sub={s.closed ? `${s.wins} of ${s.closed}` : "none closed"} />
        <Stat
          size="sm"
          label="Net R"
          value={signedR(s.netR)}
          tone={toneOf(s.netR)}
          sub={`${s.avgNetR === null ? "" : `${signedR(s.avgNetR)} a trade`}${s.expectedR !== null ? ` · plan expected ${signedR(s.expectedR)}` : ""}`}
        />
        <Stat size="sm" label="P&L" value={rupees(s.pnl)} tone={toneOf(s.pnl)} sub={`after ${rupees(s.charges)} charges${s.open ? ` · open ${rupees(s.openPnl)}` : ""}`} />
        <Stat size="sm" label="Max drawdown" value={rupees(s.maxDrawdown)} sub={signedR(-s.maxDrawdownR)} />
      </StatRow>
    </div>
  );
}

/** One paper trade as a TradeCard: its grade as the status, the bar with the mark (open) or the exit (closed), R and the lots. */
function PaperTrade({ trade }: { trade: PaperTradeDto }) {
  const [busy, setBusy] = useState(false);
  const g = trade.grade;
  const status = paperStatus(g);
  const entryName = g.entryPrice !== null ? "Fill" : trade.entryKind === "buy-stop" ? "Buy-stop" : "Entry";
  const exit = exitShort(trade.exitRule, trade, trade.holdSessions);
  const r =
    g.status === "closed"
      ? { ...rCell("final", g.netR, 2), title: "Net of costs" }
      : g.grossR !== null
        ? { ...rCell("now", g.grossR, 2), title: "The move at the last close, before costs" }
        : null;
  return (
    <TradeCard
      data-testid="paper-row"
      symbol={trade.symbol}
      side="long"
      instrument="futures"
      status={status}
      statusText={g.status === "open" ? `Open · ${g.sessions}/${trade.holdSessions}` : undefined}
      statusTitle={g.text || undefined}
      meta={`${SCREEN_MAP[trade.screenId]?.name ?? trade.screenId} · ${dayLabel(trade.signalDay)}`}
      muted={g.status === "later" || g.status === "unfilled"}
      onOpen={() => openIdea(trade.symbol, trade.screenId)}
      levels={{
        stop: trade.stop,
        entry: g.entryPrice ?? trade.plannedEntry,
        target: trade.target,
        last: g.status === "closed" ? g.exitPrice : g.status === "open" ? g.mark : null,
        lastName: g.status === "closed" ? "exit" : "mark",
        entryName,
        exitText: exitLabel(trade.exitRule, trade.holdSessions),
      }}
      r={r}
      size={sizeText({ instrument: "futures", lots: trade.lots, lotSize: trade.lotSize })}
      onShowOnChart={() => openIdea(trade.symbol, trade.screenId)}
      details={
        <>
          <TradeDetail label="Taken">
            {dayLabel(trade.signalDay)} · {trade.entryKind === "buy-stop" ? "buy-stop" : trade.entryKind === "btst" ? "BTST: bought at the close" : "bought at the close"} · {trade.lots} × {trade.lotSize}
          </TradeDetail>
          <TradeDetail label="Exit">{g.exitPrice !== null ? `${formatPrice(g.exitPrice)} ${g.exitReason}${g.gap ? " (gap)" : ""}` : exit}</TradeDetail>
          {g.pnl !== null && (
            <TradeDetail label="P&L">
              <span className={g.pnl >= 0 ? "is-up" : "is-down"}>{rupees(g.pnl)}</span>
              {g.charges !== null ? ` after ${rupees(g.charges)} charges` : ""}
            </TradeDetail>
          )}
          {g.text && <TradeDetail label="Why">{g.text}</TradeDetail>}
        </>
      }
      more={
        <IconButton
          size="sm"
          variant="danger"
          label={`Remove ${trade.symbol}`}
          title="Remove this paper trade"
          icon={<Glyph.close size={14} />}
          disabled={busy}
          onClick={() => {
            setBusy(true);
            void paperRemove(trade.id).finally(() => setBusy(false));
          }}
        />
      }
    />
  );
}
