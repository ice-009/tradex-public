"use client";

import { useState } from "react";
import type { EvidenceResponse, TradesResponse } from "@/contracts/api";
import { formatPrice } from "@/core/format";
import { istParts } from "@/core/market/session";
import type { PlanIdea } from "@/core/plan/builder";
import { signedR } from "@/core/plan/evidence";
import { exitShort, trailSessions } from "@/core/plan/instructions";
import { BTST_WINDOW } from "@/core/screener/btstAlerts";
import { SCREEN_MAP } from "@/core/screener/screens";
import { takeTrade } from "@/client/planFeed";
import { paperTake, usePaperFeed } from "@/client/paperFeed";
import { riskReward } from "@/client/screenerFeed";
import { useTimeMachine } from "@/client/timeMachine";
import { Button, Field, Glyph, IconButton, InfoTip, Pill, PriceRange, cx } from "./kit";
import { openIdea } from "./ideaActions";
import { drawPlanOnChart } from "./SetupCard";
import { useTerminal } from "./store";
import { useVisibleLiveTick } from "./LivePrice";
import { Icons } from "./icons";
import { ReceiptLine } from "./Receipt";
import { ExplainButton } from "./AiExplain";
import { planIdeaFacts } from "./aiFacts";
import { useScreenReceipts } from "./useReceipts";
import { clockLabel, clockNow, dateValue, entryMoment, liveLine, rewardRisk, rupees, signedPct, spanLabel } from "./planFormat";

// One plan idea as a card (#147): line 1 is the symbol, the setup, today's
// move, the lots, the evidence as an R badge (its detail behind an ⓘ) and the
// actions; line 2 is the stop, entry and target as a small price bar with the
// numbers aligned in columns, so a list of cards reads like a table. "I took
// it" opens the form that records the trade (a paper take in the Time Machine).

type Ready = Extract<EvidenceResponse, { status: "ready" }>;

/** "Trail 10d", "Next open", "10 sessions": the exit when there is no target price. */
function exitLabel(idea: PlanIdea): string {
  if (idea.exitRule === "next-open") return "Next open";
  if (idea.exitRule === "intraday") return "3:15 PM";
  const trail = trailSessions(idea.exitRule);
  if (trail) return `Trail ${trail}d`;
  return `${idea.holdSessions} sessions`;
}

export function IdeaCard({ idea, rank, evidence, trades }: { idea: PlanIdea; rank: number; evidence: Ready; trades: TradesResponse | null }) {
  const { ref, tick } = useVisibleLiveTick<HTMLLIElement>(idea.symbol);
  const [taking, setTaking] = useState(false);
  const active = useTerminal((state) => state.cells[state.activeCell].symbol === idea.symbol);
  const screen = SCREEN_MAP[idea.screenId];
  // Receipt (#29): tested period, market, net expectancy, sample, live record and a link to the report card.
  const receipt = useScreenReceipts()?.[idea.screenId] ?? null;
  const span = spanLabel(evidence.table);
  const live = liveLine(idea.screenId, evidence.live, trades);
  const { size } = idea;
  const dayPct = tick?.chp ?? idea.row.changePct;
  const buyStop = idea.entry.kind === "buy-stop";
  const rr = rewardRisk(idea.entry.price, idea.stop, idea.target);
  const exit = exitShort(idea.exitRule, idea, idea.holdSessions);
  const sizeText = size.status === "ok" ? `${size.lots} lot${size.lots === 1 ? "" : "s"}${idea.correlation ? ` (of ${idea.correlation.lotsBefore})` : ""}` : size.status === "too-big" ? "Too big" : "No room";
  const sizeTitle =
    size.status === "ok"
      ? `${size.lots} × ${size.lot} = ${size.qty} shares · ${rupees(size.notional)} notional · loses ${rupees(size.risk)} at the stop`
      : size.status === "too-big"
        ? `One lot (${size.lot} shares) loses ${rupees(size.oneLotRisk)} at the stop, more than your risk per trade`
        : "Your open trades already use the leverage cap: total notional ≤ capital × the cap.";
  const below = buyStop && tick && tick.ltp < idea.entry.price ? ` · now ${(((idea.entry.price - tick.ltp) / tick.ltp) * 100).toFixed(1)}% below the buy-stop` : "";
  const rangeLabel = `Stop ${formatPrice(idea.stop)}, ${buyStop ? "buy-stop" : "entry"} ${formatPrice(idea.entry.price)}, ${idea.target !== null ? `target ${formatPrice(idea.target)}` : `exit: ${exit}`}${tick ? `, now ${formatPrice(tick.ltp)}` : ""}${below}`;
  return (
    <li ref={ref} className={cx("tx-plan-idea", active && "is-active", size.status !== "ok" && "is-unsized")}>
      <span className="tx-plan-rank" aria-hidden="true">
        {rank}
      </span>
      <button type="button" className="tx-plan-idea-main" onClick={() => openIdea(idea.symbol, idea.screenId)} title="Open the chart with this plan">
        <b className="tx-plan-symbol">{idea.symbol}</b>
        <Pill className="tx-plan-setup">{screen.name}</Pill>
        {Number.isFinite(dayPct) && (
          <span
            className={cx("tx-plan-day tx-tone", dayPct >= 0 ? "tone-pos" : "tone-neg")}
            title={Math.abs(dayPct) >= 3 ? `Already ${dayPct >= 0 ? "up" : "down"} ${Math.abs(dayPct).toFixed(1)}% today. The tested trades bought at the close, after the whole day's move; before ${clockLabel(BTST_WINDOW.from)} the move can still fade and the setup drop out.` : "Change since yesterday's close"}
          >
            {signedPct(dayPct)}
          </span>
        )}
      </button>
      <span className={cx("tx-plan-size", `is-${size.status}`)} title={sizeTitle}>
        {sizeText}
      </span>
      <span className="tx-plan-proof">
        <Pill tone={idea.expectedR >= 0 ? "pos" : "neg"} title={`${span} net R per trade in this market`}>
          {signedR(idea.expectedR)}
        </Pill>
        <InfoTip label={`Evidence for ${idea.symbol}`}>
          <span className="tx-plan-tip-line">
            <b>
              {span} {signedR(idea.expectedR)}/trade
            </b>{" "}
            in this market · {idea.sampleN.toLocaleString("en-IN")} trades
          </span>
          <span className="tx-plan-tip-line">
            Last 12 months {signedR(idea.recentR)}
            {live ? ` · ${live}` : ""}
          </span>
          {receipt && <ReceiptLine receipt={receipt} className="tx-plan-receipt" />}
          <span className="tx-plan-tip-line">
            {idea.entry.text}. Exit: {idea.exitText}.
          </span>
          {idea.scoreRanks && <span className="tx-plan-tip-line">Within this setup, higher scores did better.</span>}
          {idea.alsoMatched.length > 0 && <span className="tx-plan-tip-line">Also matches: {idea.alsoMatched.map((id) => SCREEN_MAP[id]?.name).join(", ")}</span>}
        </InfoTip>
      </span>
      <span className="tx-plan-actions">
        <IconButton size="sm" label="Save this plan on the chart as a Long Position" icon={<Icons.long size={15} />} onClick={() => drawPlanOnChart({ screen, row: idea.row, rr: riskReward(idea.row) })} />
        <ExplainButton symbol={idea.symbol} kind="plan" asOf={idea.row.live ? undefined : idea.row.date} facts={(context) => planIdeaFacts(idea, context)} />
        <TookItButton idea={idea} taking={taking} onClick={() => setTaking(!taking)} />
      </span>
      <div className="tx-plan-levels">
        <PriceRange stop={idea.stop} entry={idea.entry.price} target={idea.target} last={tick?.ltp ?? null} label={rangeLabel} className="tx-plan-range" />
        <Level label={buyStop ? "Buy-stop" : "Entry"} value={formatPrice(idea.entry.price)} title={idea.entry.text} />
        <Level label="Stop" value={formatPrice(idea.stop)} tone="neg" />
        {idea.target !== null ? <Level label="Target" value={formatPrice(idea.target)} tone="pos" title={exit} /> : <Level label="Exit" value={exitLabel(idea)} tone="pos" title={exit} />}
        {rr !== null ? <Level label="R:R" value={rr.toFixed(1)} title={`${rr.toFixed(2)}R to the target`} /> : <Level label="Hold" value={`≤${idea.holdSessions}d`} title={`At most ${idea.holdSessions} sessions`} />}
      </div>
      {idea.correlation && (
        <span className="tx-plan-corr">
          <Pill tone="warn">Cut by correlation</Pill>
          <InfoTip label={`Correlation cut for ${idea.symbol}`}>
            {idea.correlation.text} The cluster&apos;s correlated risk with this idea: {rupees(idea.correlation.clusterRisk)} of a {rupees(idea.correlation.budget)} budget.
          </InfoTip>
        </span>
      )}
      {taking && <TakeForm idea={idea} price={tick?.ltp ?? null} onDone={() => setTaking(false)} />}
    </li>
  );
}

function Level({ label, value, tone, title }: { label: string; value: string; tone?: "pos" | "neg"; title?: string }) {
  return (
    <span className="tx-plan-level" title={title}>
      <small className={tone ? `is-${tone}` : undefined}>{label}</small>
      <b>{value}</b>
    </span>
  );
}

function TakeForm({ idea, price, onDone }: { idea: PlanIdea; price: number | null; onDone: () => void }) {
  const [fill, setFill] = useState(String(Math.round((price ?? idea.entry.price) * 100) / 100));
  const [lots, setLots] = useState(String(Math.max(1, idea.size.lots)));
  const [date, setDate] = useState(dateValue(istParts().day));
  const [clock, setClock] = useState(clockNow);
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      const moment = entryMoment(date, clock);
      await takeTrade({
        symbol: idea.symbol,
        screenId: idea.screenId,
        plannedEntry: idea.entry.price,
        stop: idea.stop,
        target: idea.target,
        exitRule: idea.exitRule,
        holdSessions: idea.holdSessions,
        entryPrice: Number(fill),
        entryAt: moment.at,
        entryTimeKnown: moment.timed,
        lots: Number(lots),
        lotSize: idea.size.lot,
        notes: notes || null,
        // For the coach (#42): how the plan said to buy, and the lots it sized (0 = none).
        entryKind: idea.entry.kind,
        planLots: idea.size.status === "ok" ? idea.size.lots : 0,
      });
      onDone();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const risk = (Number(fill) - idea.stop) * Number(lots) * idea.size.lot;
  return (
    <form
      className="tx-plan-form"
      aria-label={`Record ${idea.symbol} trade`}
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <Field label="Fill price">
        <input className="tx-input tx-input-num" type="number" step="0.05" min="0" value={fill} onChange={(event) => setFill(event.target.value)} required />
      </Field>
      <Field label={`Lots (${idea.size.lot})`}>
        <input className="tx-input tx-input-num" type="number" step="1" min="1" value={lots} onChange={(event) => setLots(event.target.value)} required />
      </Field>
      <Field label="Date">
        <input
          className="tx-input"
          type="date"
          value={date}
          onChange={(event) => {
            setDate(event.target.value);
            // Another day: its time isn't "now"; leave it blank unless you know it.
            if (event.target.value !== dateValue(istParts().day)) setClock("");
          }}
          required
        />
      </Field>
      <Field label="Time" hint="Blank if unknown">
        <input className="tx-input" type="time" value={clock} onChange={(event) => setClock(event.target.value)} title="When the order filled (IST). Blank: the coach won't check the 3:15–3:25 PM window for it." />
      </Field>
      <Field label="Notes" className="tx-plan-notes">
        <input className="tx-input" value={notes} onChange={(event) => setNotes(event.target.value)} placeholder="Optional" />
      </Field>
      <div className="tx-plan-form-actions">
        <Button type="submit" variant="primary" size="sm" busy={busy}>
          Save trade
        </Button>
        {Number.isFinite(risk) && risk > 0 && (
          <span className="tx-plan-form-note">
            Risks <b className="tx-tone tone-neg">{rupees(risk)}</b> to {formatPrice(idea.stop)}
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

/** "I took it" records a real trade; in the Time Machine it becomes "Paper take" (#32), into the replay's paper session. */
function TookItButton({ idea, taking, onClick }: { idea: PlanIdea; taking: boolean; onClick: () => void }) {
  const pastDay = useTimeMachine((state) => state.asOf !== null);
  if (pastDay) return <PaperTakeButton idea={idea} />;
  return (
    <Button size="sm" variant={taking ? "ghost" : "secondary"} icon={taking ? undefined : <Glyph.check size={14} />} className="tx-plan-took" onClick={onClick} title="Record that you took this trade">
      {taking ? "Cancel" : "I took it"}
    </Button>
  );
}

/**
 * Paper-take a plan idea on the day shown, with the plan's own levels and
 * size (one lot when the plan couldn't size it). It fills by the plan's entry
 * rule as the replay steps forward; the Paper tab grades it.
 */
function PaperTakeButton({ idea }: { idea: PlanIdea }) {
  const paperDay = usePaperFeed((feed) => feed.data?.day ?? null);
  const taken = usePaperFeed((feed) => Boolean(feed.data?.trades.some((trade) => trade.symbol === idea.symbol && trade.screenId === idea.screenId && trade.signalDay === feed.data?.day)));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const lots = Math.max(1, idea.size.lots);
  const take = async () => {
    setBusy(true);
    setError(null);
    try {
      await paperTake({
        symbol: idea.symbol,
        screenId: idea.screenId,
        entryKind: idea.entry.kind,
        plannedEntry: idea.entry.price,
        stop: idea.stop,
        target: idea.target,
        exitRule: idea.exitRule,
        holdSessions: idea.holdSessions,
        lots,
        lotSize: idea.size.lot,
        expectedR: idea.expectedR,
      });
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <Button
        size="sm"
        className="tx-plan-took"
        pressed={taken}
        busy={busy}
        icon={taken ? <Glyph.check size={14} /> : undefined}
        onClick={() => void take()}
        disabled={taken || paperDay === null}
        title={taken ? "Paper-taken on this day: see the Paper tab" : `Paper-take ${lots} lot${lots === 1 ? "" : "s"} at the plan's levels: it fills by the plan's entry rule as the replay steps forward. Your real journal isn't touched.`}
        data-testid="paper-take"
      >
        {taken ? "Paper-taken" : "Paper take"}
      </Button>
      {error && (
        <span className="tx-plan-error" role="alert">
          {error}
        </span>
      )}
    </>
  );
}

