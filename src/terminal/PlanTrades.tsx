"use client";

import { useMemo, useState } from "react";
import type { TradeDto, TradesResponse } from "@/contracts/api";
import { formatPrice } from "@/core/format";
import { istParts } from "@/core/market/session";
import { signedR } from "@/core/plan/evidence";
import { trailSessions } from "@/core/plan/instructions";
import { EXIT_REASONS, realisedR, type ExitReason } from "@/core/plan/journal";
import { withLivePrice, type TradeTrack } from "@/core/plan/tracker";
import { closeTrade, editTrade, removeTrade } from "@/client/planFeed";
import { useTimeMachine } from "@/client/timeMachine";
import { Button, EmptyState, Field, Glyph, Pill, Section, Select, cx } from "./kit";
import { openIdea } from "./ideaActions";
import { useLiveTick } from "./LivePrice";
import { Icons } from "./icons";
import { Coach } from "./Coach";
import { Journal } from "./PlanJournal";
import { ExplainButton } from "./AiExplain";
import { positionFacts } from "./aiFacts";
import { dateValue, day, entryTime, setupName } from "./planFormat";
import { TradeCard, TradeDetail } from "./trade/TradeCard";
import { exitLabel, rCell, sizeText, urgentLabel } from "./trade/tradeModel";

// Trade › Positions and Journal: your open trades as TradeCards (#162: the
// day of the hold in the status, the stop → target bar with the price now, R
// so far, the size, Close; today's action, Edit and ✦ Explain behind the
// chevron, an urgent exit as a pill on line 1), the journal and the coach.
// Live records, so the Time Machine shows one quiet line instead.

const REASON_FOR: Record<TradeTrack["action"], ExitReason> = { "sell-open": "open", overnight: "open", stop: "stop", target: "target", trail: "trail", time: "time", hold: "manual" };


/** Your open trades, journal and coach; in the Time Machine (a past day) they're live records, so not shown. */
/** Open trades, the journal and the coach; `part` shows one Trade sub-view's share (#159): Positions or Journal. */
export function JournalColumn({ trades, error, part }: { trades: TradesResponse | null; error: string | null; part?: "positions" | "journal" }) {
  const pastDay = useTimeMachine((state) => state.info?.label ?? state.asOf);
  if (pastDay)
    return (
      <EmptyState inline className="tx-tm-note" icon={<Glyph.clock size={14} />} title="Live records only">
        Trades and coach aren&apos;t shown as of {pastDay}.
      </EmptyState>
    );
  return (
    <>
      {part !== "journal" && <OpenTrades trades={trades} error={error} />}
      {part !== "positions" && <Journal trades={trades} />}
      {part !== "positions" && <Coach trades={trades} />}
    </>
  );
}

function OpenTrades({ trades, error }: { trades: TradesResponse | null; error: string | null }) {
  const open = useMemo(() => (trades?.trades ?? []).filter((trade) => trade.status === "open"), [trades]);
  const urgent = open.filter((trade) => trades?.tracks[trade.id]?.urgent).length;
  return (
    <Section
      className="tx-plan-section tx-plan-open-section"
      variant="plain"
      title="Open trades"
      meta={
        open.length ? (
          <>
            <span>{open.length}</span>
            {urgent > 0 && (
              <Pill tone="warn" dot>
                {urgent} to act on
              </Pill>
            )}
          </>
        ) : undefined
      }
    >
      {error && !trades ? (
        <EmptyState inline kind="error" title="Couldn't load your trades">
          {error}
        </EmptyState>
      ) : !trades ? (
        <EmptyState inline kind="loading" title="Loading trades" />
      ) : !open.length ? (
        <EmptyState inline title="No open trades">
          Press “I took it” after you order.
        </EmptyState>
      ) : (
        <ul className="tx-trade-list tx-plan-open">
          {open.map((trade) => (
            <OpenTradeRow key={trade.id} trade={trade} track={trades.tracks[trade.id] ?? null} />
          ))}
        </ul>
      )}
    </Section>
  );
}

function OpenTradeRow({ trade, track: stored }: { trade: TradeDto; track: TradeTrack | null }) {
  const tick = useLiveTick(trade.symbol, 2);
  const [mode, setMode] = useState<"close" | "edit" | null>(null);
  const track = stored ? withLivePrice(stored, trade, tick?.ltp) : null;
  const btst = trade.exitRule === "next-open";
  const flow = trade.source === "flow";
  const trail = trailSessions(trade.exitRule);
  const trailNote = trail && track?.action === "hold" && track.trailStop === null ? `Trail starts after ${trail} sessions` : null;
  // The status carries where the trade is: the day of a swing's hold, or what kind of trade it is.
  const statusText = track && !btst && !flow ? `Open · day ${track.session}/${trade.holdSessions}` : btst ? "Open · BTST" : flow ? "Open · Flow" : undefined;
  const size = sizeText(trade);
  return (
    <TradeCard
      symbol={trade.symbol}
      side={trade.side}
      instrument={trade.instrument}
      status="open"
      statusText={statusText}
      statusTitle={track ? track.text : undefined}
      urgent={track?.urgent}
      className="tx-plan-trade"
      onOpen={() => openIdea(trade.symbol)}
      openTitle={`${setupName(trade)} · ${size.title} ${trade.side === "short" ? "sold short" : "bought"} at ${formatPrice(trade.entryPrice)} on ${day(trade.entryDay)}`}
      flags={
        track?.urgent ? (
          <Pill tone="warn" icon={<Glyph.warning size={12} />} className="tx-trade-urgent" title={trailNote ? `${track.text} · ${trailNote}` : track.text}>
            {urgentLabel(track.action, trade.exitRule)}
          </Pill>
        ) : undefined
      }
      levels={{ stop: trade.stop, entry: trade.entryPrice, target: trade.target, last: track?.price ?? null, entryName: "Fill", exitText: exitLabel(trade.exitRule, trade.holdSessions) }}
      r={track ? { ...rCell("now", track.r), title: `${signedR(track.r, 2)} at ${formatPrice(track.price)}${track.live ? " (live)" : " (last close)"}` } : rCell("now", null)}
      size={size}
      action={
        <Button size="sm" variant={mode === "close" ? "ghost" : "secondary"} onClick={() => setMode(mode === "close" ? null : "close")}>
          {mode === "close" ? "Cancel" : "Close"}
        </Button>
      }
      onShowOnChart={() => openIdea(trade.symbol)}
      explain={<ExplainButton symbol={trade.symbol} kind="position" facts={(context) => positionFacts(trade, track, context)} />}
      more={
        <Button size="sm" variant="ghost" icon={<Icons.gear size={14} />} pressed={mode === "edit"} onClick={() => setMode(mode === "edit" ? null : "edit")} title="Edit fill, lots or notes">
          Edit
        </Button>
      }
      details={
        <>
          <TradeDetail label="Setup">{setupName(trade)}</TradeDetail>
          {track && <TradeDetail label="Today">{track.text}</TradeDetail>}
          {trailNote && <TradeDetail label="Trail">{trailNote}</TradeDetail>}
          <TradeDetail label="Taken">
            {day(trade.entryDay)} · fill {formatPrice(trade.entryPrice)} (plan {formatPrice(trade.plannedEntry)}) · {size.title}
          </TradeDetail>
          {trade.notes && <TradeDetail label="Notes">{trade.notes}</TradeDetail>}
        </>
      }
    >
      {mode === "close" && <CloseForm trade={trade} price={tick?.ltp ?? track?.price ?? trade.entryPrice} reason={track ? REASON_FOR[track.action] : "manual"} onDone={() => setMode(null)} />}
      {mode === "edit" && <EditForm trade={trade} onDone={() => setMode(null)} />}
    </TradeCard>
  );
}

function CloseForm({ trade, price, reason: initialReason, onDone }: { trade: TradeDto; price: number; reason: ExitReason; onDone: () => void }) {
  const [exit, setExit] = useState(String(Math.round(price * 100) / 100));
  const [reason, setReason] = useState<ExitReason>(initialReason);
  const [date, setDate] = useState(dateValue(istParts().day));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const r = realisedR({ plannedEntry: trade.plannedEntry, stop: trade.stop, entryPrice: trade.entryPrice, exitPrice: Number(exit), side: trade.side });
  return (
    <form
      className="tx-plan-form"
      aria-label={`Close ${trade.symbol}`}
      onSubmit={async (event) => {
        event.preventDefault();
        setBusy(true);
        setError(null);
        try {
          await closeTrade(trade.id, { exitPrice: Number(exit), reason, exitAt: entryTime(date) });
          onDone();
        } catch (err) {
          setError((err as Error).message);
        } finally {
          setBusy(false);
        }
      }}
    >
      <Field label="Exit fill">
        <input className="tx-input tx-input-num" type="number" step="0.05" min="0" value={exit} onChange={(event) => setExit(event.target.value)} required />
      </Field>
      <Field label="Date">
        <input className="tx-input" type="date" value={date} onChange={(event) => setDate(event.target.value)} required />
      </Field>
      <Select label="Why" options={EXIT_REASONS.map((entry) => ({ value: entry.id, label: entry.label }))} value={reason} onChange={setReason} className="tx-plan-why" />
      <div className="tx-plan-form-actions">
        <Button type="submit" variant="primary" size="sm" busy={busy}>
          Close trade
        </Button>
        {Number.isFinite(r) && (
          <span className="tx-plan-form-note">
            <b className={cx("tx-tone", r >= 0 ? "tone-pos" : "tone-neg")}>{signedR(r)}</b> before costs
          </span>
        )}
        {error && (
          <span className="tx-plan-error" role="alert">
            {error}
          </span>
        )}
      </div>
    </form>
  );
}

function EditForm({ trade, onDone }: { trade: TradeDto; onDone: () => void }) {
  const [fill, setFill] = useState(String(trade.entryPrice));
  const [lots, setLots] = useState(String(trade.lots));
  const [stop, setStop] = useState(String(trade.stop));
  const [notes, setNotes] = useState(trade.notes ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async (job: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await job();
      onDone();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <form
      className="tx-plan-form"
      aria-label={`Edit ${trade.symbol}`}
      onSubmit={(event) => {
        event.preventDefault();
        void run(() => editTrade(trade.id, { entryPrice: Number(fill), lots: Number(lots), stop: Number(stop), notes }));
      }}
    >
      <Field label="Fill price">
        <input className="tx-input tx-input-num" type="number" step="0.05" min="0" value={fill} onChange={(event) => setFill(event.target.value)} required />
      </Field>
      <Field label={trade.instrument === "cash" ? "Shares" : `Lots (${trade.lotSize})`}>
        <input className="tx-input tx-input-num" type="number" step="1" min="1" value={lots} onChange={(event) => setLots(event.target.value)} required />
      </Field>
      <Field label="Stop">
        <input className="tx-input tx-input-num" type="number" step="0.05" min="0" value={stop} onChange={(event) => setStop(event.target.value)} required />
      </Field>
      <Field label="Notes" className="tx-plan-notes">
        <input className="tx-input" value={notes} onChange={(event) => setNotes(event.target.value)} />
      </Field>
      <div className="tx-plan-form-actions">
        <Button type="submit" variant="primary" size="sm" busy={busy}>
          Save
        </Button>
        <Button
          variant="danger"
          size="sm"
          disabled={busy}
          onClick={() => {
            if (window.confirm(`Delete the ${trade.symbol} trade? Use this only for a trade entered by mistake.`)) void run(() => removeTrade(trade.id));
          }}
        >
          Delete
        </Button>
        {error && (
          <span className="tx-plan-error" role="alert">
            {error}
          </span>
        )}
      </div>
    </form>
  );
}
