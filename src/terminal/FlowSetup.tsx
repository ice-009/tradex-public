import { useCallback, useEffect, useRef, useState } from "react";
import { useSession } from "next-auth/react";
import { api } from "@/client/api";
import { createAlert } from "@/client/alertsFeed";
import { takeTrade } from "@/client/planFeed";
import { useFlowRequest } from "@/client/useFlowRequest";
import { useLotSize } from "@/client/lotsFeed";
import type { TradeDto } from "@/contracts/api";
import type { FlowBoard, FlowLadder, FlowRow, IntradaySetup } from "@/core/flow/types";
import type { Bar } from "@/core/types";
import { istParts } from "@/core/market/session";
import { usePrefs } from "./uiPrefs";
import { updateActiveCell, updateScreener } from "./store";
import { Button, Callout, Checks, EmptyState, Field, Glyph, IconButton, InfoTip, Pill, ProgressRing, Section, Stat, StatRow, passedCount } from "./kit";
import { dayText, istTime, ladderLayout, lastPrice, num, pct, price, setupChecks, SIDE_LABEL, statusCell } from "./flowModel";
import { flowSize } from "./flowSize";
import { ExplainButton } from "./AiExplain";
import { flowFacts } from "./aiFacts";
import "./flowSetup.css";

// The setup sheet for one Flow board row (#131), on the UI kit (#145): the
// 5-minute chart with its blocks and levels next to a vertical price ladder
// (Z, S1, T1–T3 and the last price on one scale), the size at Plan risk, the
// checks as pass / hold icons, and the actions: log it in the real trade
// journal (a Trade with source "flow", long or short, cash shares or futures
// lots, out by 3:15 PM) and set a price alert at the entry Z. Notes once kept
// only in this browser (before #131) are shown and carried into the journal
// entry, then removed once it is saved.

export function FlowSetup({ row, board, historical, onClose }: { row: FlowRow; board: FlowBoard; historical: boolean; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = dialog.current;
    el?.showModal();
    return () => el?.close();
  }, []);
  const request = useCallback((signal: AbortSignal) => api.flowSetup(row.symbol, board.asOf, board.instrument, signal), [row.symbol, board.asOf, board.instrument]);
  const { data, error } = useFlowRequest(request);
  const detail = data?.status === "ready" ? data : null;
  const setup = detail?.setup ?? row.setup;
  const ladder = setup?.ladder;
  const budget = usePrefs((p) => (p.capital * p.riskPct) / 100);
  const capital = usePrefs((p) => p.capital);
  const leverage = usePrefs((p) => p.maxLeverage);
  const { lot } = useLotSize(row.symbol);
  // Today's lot size doesn't apply to an earlier day's snapshot.
  const sizeLot = historical && board.day !== istParts().day ? null : lot;
  const size = flowSize({ instrument: board.instrument, ladder: ladder ?? null, budget, capital, leverage, lot: sizeLot });
  const riskSize = board.instrument === "futures" && !sizeLot && ladder ? "Lot size unavailable for this snapshot" : size.text;
  const reasons = row.status.kind === "watch" ? row.status.reasons : [];
  const status = statusCell(row, board.mode);
  const checks = setupChecks(row, setup ?? null);
  const pick = board.picksToday.find((p) => p.symbol === row.symbol && p.blockId === setup?.active?.id);
  const bars = detail?.bars.filter((b) => istParts(b.time).day === board.day && b.time + 300000 <= board.asOf) ?? [];
  const last = bars.length ? bars[bars.length - 1].close : lastPrice(row);
  const sideTone = row.side === "bull" ? "pos" : "neg";
  return (
    <dialog
      className="flow-sheet"
      ref={dialog}
      aria-label={row.symbol + " setup"}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
    >
      <header className="flow-sheet-head">
        <h2>{row.symbol}</h2>
        <Pill tone={sideTone}>{SIDE_LABEL[row.side]}</Pill>
        <span className="flow-sheet-meta">
          {row.sector} · {dayText(board.day)} · {istTime(board.asOf)} IST
        </span>
        {ladder && <ExplainButton symbol={row.symbol} kind="flow" asOf={board.asOf} facts={() => flowFacts({ ...row, setup: setup ?? null }, board, checks, size, status.label)!} />}
        <IconButton className="flow-sheet-close" label="Close" icon={<Glyph.close size={16} />} onClick={onClose} />
      </header>
      <div className="flow-sheet-body">
        <div className="flow-sheet-grid">
          <Section title="5-minute structure" variant="plain">
            {detail ? (
              <SetupChart bars={bars} setup={detail.setup} />
            ) : (
              <EmptyState compact kind={error || data?.status === "error" ? "error" : data ? "empty" : "loading"} title={data || error ? "No chart" : "Loading candles"}>
                {error ?? (data?.status === "unavailable" ? data.reason : data?.status === "error" ? data.error : undefined)}
              </EmptyState>
            )}
          </Section>
          <Section title="Price ladder" variant="plain" meta={ladder ? `${board.instrument} · ${pct(ladder.costPct)} round trip` : undefined}>
            {ladder ? <PriceLadder ladder={ladder} last={last} /> : <EmptyState compact title="No entry ladder" />}
          </Section>
        </div>
        <StatRow className="flow-sheet-stats">
          <Stat label="Size at Plan risk" value={size.quantity ? riskSize : "None"} sub={size.quantity ? undefined : riskSize} />
          <Stat label="Risk budget" value={`₹${price(budget)}`} sub="before open positions" />
          <Stat
            label="Daily averages"
            value={
              <span className="flow-trend">
                {Object.entries(row.tags.dailyTrend).map(([key, above]) => (
                  <Pill key={key} tone={above === null ? "neutral" : above ? "pos" : "neg"} title={`${key.slice(5)}-day average: ${above === null ? "unknown" : above ? "price above" : "price below"}`}>
                    {key.slice(5)}d {above === null ? "–" : above ? "▲" : "▼"}
                  </Pill>
                ))}
              </span>
            }
          />
        </StatRow>
        <Section
          title="Checks"
          variant="plain"
          meta={
            <>
              <ProgressRing value={passedCount(checks)} max={checks.length} label={`${passedCount(checks)} of ${checks.length} checks pass`} tone={passedCount(checks) === checks.length ? "pos" : "warn"} />
              {status.kind === "pick" ? (
                <Pill tone={board.mode === "picks" ? sideTone : "accent"} solid={board.mode === "picks"} title={status.title}>
                  {status.label}
                </Pill>
              ) : (
                <span title={status.title}>
                  {status.label}
                  {reasons.length > 1 && " · " + reasons.slice(1).map((r) => r.text).join(" · ")}
                </span>
              )}
            </>
          }
        >
          <Checks items={checks} label="Setup checks" />
        </Section>
        <FlowJournal
          key={pick?.id ?? setup?.active?.id ?? row.symbol}
          reference={pick?.id ?? [board.day, board.instrument, row.symbol, setup?.active?.id ?? row.side].join("-")}
          row={row}
          board={board}
          ladder={ladder ?? null}
          quantity={size.quantity}
          lot={sizeLot}
        />
        {!historical && (
          <div className="tx-toolbar">
            <Button
              icon={<Glyph.chart size={14} />}
              onClick={() => {
                updateActiveCell({ symbol: row.symbol, interval: "5m" });
                updateScreener({ open: false, maximized: false });
                onClose();
              }}
            >
              Open five-minute chart
            </Button>
            <InfoTip label="Paper trading">Paper trading: the Paper ledger takes daily Plan ideas in a Time Machine replay, not intraday entries, so a Flow setup can&apos;t be paper-traded there. Every pick&apos;s fill is scored in the Flow forward record instead.</InfoTip>
          </div>
        )}
      </div>
    </dialog>
  );
}

/** The vertical price ladder: Z, S1 and the targets on one price scale, risk and reward bands, and the last price. */
function PriceLadder({ ladder, last }: { ladder: FlowLadder; last: number | null }) {
  const { marks, lastY } = ladderLayout(ladder, last);
  const at = (key: string) => marks.find((m) => m.key === key);
  const z = at("z")!;
  const s1 = at("s1")!;
  const t1 = at("t1");
  const band = (a: number, b: number) => ({ top: `${Math.min(a, b) * 100}%`, height: `${Math.abs(a - b) * 100}%` });
  const summary = [`Entry Z ${price(ladder.z)}`, `stop S1 ${price(ladder.s1)}`, ...ladder.targets.map((t, i) => `T${i + 1} ${price(t.price)}`), ...(last !== null ? [`last ${price(last)}`] : [])].join(", ");
  return (
    <div className="flow-ladder" role="img" aria-label={`Price ladder: ${summary}`}>
      <div className="flow-ladder-scale">
        <span className="flow-ladder-rail">
          {t1 && <span className="flow-ladder-band is-reward" style={band(z.y, t1.y)} />}
          <span className="flow-ladder-band is-risk" style={band(z.y, s1.y)} />
          {marks.map((m) => (
            <span key={m.key} className={`flow-ladder-tick is-${m.kind}`} style={{ top: `${m.y * 100}%` }} />
          ))}
          {lastY !== null && last !== null && (
            <>
              <span className="flow-ladder-now" style={{ top: `${lastY * 100}%` }} />
              <span className="flow-ladder-last" style={{ top: `${lastY * 100}%` }}>
                {price(last)}
              </span>
            </>
          )}
        </span>
        <span className="flow-ladder-labels">
          {marks.map((m) => (
            <span key={m.key} className={`flow-ladder-label is-${m.kind}`} style={{ top: `${m.labelY * 100}%` }}>
              <b>{m.name}</b>
              <span className="flow-ladder-price">{price(m.price)}</span>
              <small>{m.kind === "target" ? `${m.detail}${m.rr === null ? "" : ` · ${num(m.rr, 1)}R`}` : m.detail}</small>
            </span>
          ))}
        </span>
      </div>
    </div>
  );
}

/** The note key used before #131, when the setup journal lived only in this browser. */
const legacyKey = (email: string | null, reference: string) => "tradex.flow.note." + email + "." + reference;

function readLegacy(key: string): string {
  try {
    return localStorage.getItem(key) ?? "";
  } catch {
    return "";
  }
}

type JournalProps = {
  reference: string;
  row: FlowRow;
  board: FlowBoard;
  ladder: FlowLadder | null;
  quantity: number | null;
  lot: number | null;
};

/** Waits for the session: the old browser-only note is stored under the account's email. */
function FlowJournal(props: JournalProps) {
  const { data: session, status } = useSession();
  if (status === "loading") return null;
  const email = session?.user?.email ?? null;
  return <FlowJournalForm key={email ?? ""} email={email} {...props} />;
}

function FlowJournalForm({ reference, row, board, ladder, quantity, lot, email }: JournalProps & { email: string | null }) {
  const cash = board.instrument === "cash";
  const [legacy, setLegacy] = useState(() => readLegacy(legacyKey(email, reference)));
  const [note, setNote] = useState(legacy);
  const [fill, setFill] = useState(ladder ? String(ladder.z) : "");
  const [qty, setQty] = useState(String(Math.max(1, quantity ?? 1)));
  const [logged, setLogged] = useState<TradeDto | null>(null);
  const [busy, setBusy] = useState<"journal" | "alert" | null>(null);
  const [message, setMessage] = useState("");
  // Already logged from this setup? (one journal entry per setup)
  useEffect(() => {
    if (!email) return;
    let cancelled = false;
    api
      .trades()
      .then((answer) => {
        if (!cancelled) setLogged(answer.trades.find((t) => t.source === "flow" && t.setupId === reference) ?? null);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [email, reference]);

  const today = board.day === istParts().day;
  const side = row.side === "bull" ? "long" : "short";
  const target = ladder?.targets[0]?.price ?? null;
  const blocked = !email ? "Sign in to use the journal." : !ladder ? "No entry ladder for this snapshot." : !today ? "The journal records trades taken today: this is an earlier day's board." : !cash && !lot ? "Lot size unavailable." : null;

  async function log() {
    if (!ladder) return;
    setBusy("journal");
    setMessage("");
    try {
      await takeTrade({
        symbol: row.symbol,
        screenId: "flow",
        source: "flow",
        setupId: reference,
        side,
        instrument: board.instrument,
        plannedEntry: ladder.z,
        stop: ladder.s1,
        target,
        exitRule: "intraday",
        holdSessions: 1,
        entryPrice: Number(fill),
        lots: Number(qty),
        lotSize: cash ? 1 : lot!,
        planLots: quantity,
        notes: note.trim() || null,
      });
      // The note now lives in the journal: drop the browser-only copy.
      try {
        localStorage.removeItem(legacyKey(email, reference));
      } catch {}
      setLegacy("");
      const answer = await api.trades().catch(() => null);
      setLogged(answer?.trades.find((t) => t.source === "flow" && t.setupId === reference) ?? null);
      setMessage("Logged in your journal: it is tracked under Open trades in the Plan tab.");
    } catch (error) {
      setMessage((error as Error).message);
    } finally {
      setBusy(null);
    }
  }

  async function alertAtZ() {
    if (!ladder) return;
    setBusy("alert");
    setMessage("");
    // Price still on the far side of Z (positive distance) comes back to it: down for a long, up for a short.
    const away = (row.distToZPct ?? 1) >= 0;
    try {
      await createAlert({
        kind: "price",
        symbol: row.symbol,
        level: ladder.z,
        direction: (row.side === "bull") === away ? "below" : "above",
        label: "Flow entry Z (" + side + ")",
        tag: "entry",
      });
      setMessage("Alert set at " + price(ladder.z) + ": it fires on the server, also with this tab closed.");
    } catch (error) {
      setMessage((error as Error).message);
    } finally {
      setBusy(null);
    }
  }

  return (
    <Section
      title="Trade journal"
      className="flow-journal"
      meta={
        logged ? (
          <Pill tone="pos" icon={<Glyph.check size={11} />}>
            Logged
          </Pill>
        ) : (
          <span>
            {side} {cash ? "cash shares" : "futures lots"} · out by 3:15 PM
          </span>
        )
      }
      info="A Flow setup is logged as a real trade in your journal (source Flow), tracked under Open trades in the Plan tab. One entry per setup."
    >
      {legacy && (
        <Callout kind="warning" title="Earlier note saved only in this browser">
          <span className="flow-legacy">{legacy}</span>
        </Callout>
      )}
      {logged ? (
        <p className="flow-lede">
          In your journal: {logged.side} {cash ? logged.quantity + " shares" : logged.lots + " lot" + (logged.lots === 1 ? "" : "s")} at {price(logged.entryPrice)}, stop {price(logged.stop)}
          {logged.target !== null ? ", target " + price(logged.target) : ""} · {logged.status}. Track or close it in the Plan tab.
        </p>
      ) : (
        <div className="flow-journal-fields">
          <Field label="Your fill ₹">
            <input className="tx-input tx-input-num" type="number" step="0.05" min="0" value={fill} onChange={(e) => setFill(e.target.value)} disabled={!!blocked} />
          </Field>
          <Field label={cash ? "Shares" : "Lots of " + (lot ?? "—")}>
            <input className="tx-input tx-input-num" type="number" step="1" min="1" value={qty} onChange={(e) => setQty(e.target.value)} disabled={!!blocked} />
          </Field>
          <Field label="Note" className="flow-journal-note">
            <textarea className="tx-input" rows={2} value={note} maxLength={4000} onChange={(e) => setNote(e.target.value)} disabled={!!blocked} />
          </Field>
        </div>
      )}
      <div className="tx-toolbar flow-journal-actions">
        {!logged && (
          <Button variant="primary" icon={<Glyph.book size={14} />} busy={busy === "journal"} disabled={!!blocked || busy !== null || !(Number(fill) > 0) || !(Number(qty) >= 1)} onClick={() => void log()}>
            Log in journal
          </Button>
        )}
        <Button icon={<Glyph.bell size={14} />} busy={busy === "alert"} disabled={!email || !ladder || !today || busy !== null} onClick={() => void alertAtZ()}>
          {"Set alert at Z" + (ladder ? " " + price(ladder.z) : "")}
        </Button>
        <span role="status" className="flow-journal-status">
          {message || (!logged && blocked) || ""}
        </span>
      </div>
    </Section>
  );
}

function SetupChart({ bars, setup }: { bars: Bar[]; setup: IntradaySetup }) {
  if (!bars.length) return <EmptyState compact title="No completed candles" />;
  const ladder = setup.ladder,
    vwap = setup.vwap;
  const levels = [
    ...setup.liquidity.map((l) => ({ name: l.label, value: l.price, group: "liquidity" })),
    ...(vwap
      ? [
          { name: "VWAP", value: vwap.value },
          { name: "+1σ", value: vwap.upper },
          { name: "−1σ", value: vwap.lower },
        ].map((l) => ({ ...l, group: "vwap" }))
      : []),
    ...(ladder ? [{ name: "Z", value: ladder.z }, { name: "S1", value: ladder.s1 }, ...ladder.targets.map((t, i) => ({ name: "T" + (i + 1), value: t.price }))].map((l) => ({ ...l, group: "ladder" })) : []),
  ];
  const max = Math.max(...bars.map((b) => b.high), ...levels.map((l) => l.value)),
    min = Math.min(...bars.map((b) => b.low), ...levels.map((l) => l.value));
  const y = (v: number) => 192 - ((v - min) / (max - min || 1)) * 165;
  const start = bars[0].time,
    end = bars[bars.length - 1].time + 300000;
  const x = (t: number) => 15 + ((t - start) / (end - start)) * 620;
  const w = Math.min(9, (x(start + 300000) - x(start)) * 0.65);
  return (
    <svg className="flow-chart" viewBox="0 0 690 220" role="img" aria-label="Five-minute candlesticks, order blocks, liquidity, snapshot VWAP and trade levels">
      {setup.blocks.map((b) => (
        <rect
          key={b.id}
          x={Math.max(10, x(b.formedAt))}
          y={y(b.top)}
          width={Math.max(1, x(b.brokenAt ?? end) - Math.max(10, x(b.formedAt)))}
          height={Math.max(1, y(b.bottom) - y(b.top))}
          className={b.side === "bull" ? "flow-chart-block-bull" : "flow-chart-block-bear"}
        >
          <title>
            {b.side} block · {b.state} · {price(b.bottom)}–{price(b.top)}
          </title>
        </rect>
      ))}
      {levels.map((l, i) => (
        <g key={i}>
          <title>
            {l.name} · {price(l.value)}
          </title>
          <line x1="15" x2="640" y1={y(l.value)} y2={y(l.value)} className={`flow-chart-level is-${l.group}`} />
          {l.group === "ladder" && (
            <text x="644" y={y(l.value) + 3} className="flow-chart-label">
              {l.name}
            </text>
          )}
        </g>
      ))}
      {bars.map((b) => (
        <g key={b.time} className={b.close >= b.open ? "flow-chart-up" : "flow-chart-down"}>
          <title>
            {istTime(b.time)} · O {price(b.open)} H {price(b.high)} L {price(b.low)} C {price(b.close)}
          </title>
          <rect x={x(b.time)} y={y(b.high)} width="1" height={Math.max(1, y(b.low) - y(b.high))} />
          <rect x={x(b.time) - w / 2} y={y(Math.max(b.open, b.close))} width={w} height={Math.max(1, Math.abs(y(b.open) - y(b.close)))} />
        </g>
      ))}
      <g className="flow-chart-axis">
        <text x="10" y="214">
          {istTime(start)}
        </text>
        <text x="640" y="214" textAnchor="end">
          {istTime(end)} IST
        </text>
      </g>
    </svg>
  );
}
