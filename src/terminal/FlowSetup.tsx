import { useCallback, useEffect, useRef, useState } from "react";
import { useSession } from "next-auth/react";
import { api } from "@/client/api";
import { createAlert } from "@/client/alertsFeed";
import { takeTrade } from "@/client/planFeed";
import { useFlowRequest } from "@/client/useFlowRequest";
import { useLotSize } from "@/client/lotsFeed";
import type { TradeDto } from "@/contracts/api";
import type { FlowBoard, FlowLadder, FlowRow, IntradaySetup } from "@/core/flow/types";
import { FLOW_DEFAULTS } from "@/core/flow/types";
import type { Bar } from "@/core/types";
import { istParts } from "@/core/market/session";
import { usePrefs } from "./uiPrefs";
import { updateActiveCell, updateScreener } from "./store";
import { dayText, istTime, num, pct, price, SIDE_LABEL, statusCell } from "./flowModel";
import { flowSize } from "./flowSize";
import "./flowSetup.css";

// The setup sheet for one Flow board row (#131): the 5-minute chart with its
// blocks and ladder, the checks, the size at Plan risk, and the actions —
// log it in the real trade journal (a Trade with source "flow", long or short,
// cash shares or futures lots, out by 3:15 PM) and set a price alert at the
// entry Z. Notes once kept only in this browser (before #131) are shown and
// carried into the journal entry, then removed once it is saved.

export function FlowSetup({ row, board, historical, onClose }: { row: FlowRow; board: FlowBoard; historical: boolean; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = dialog.current;
    el?.showModal();
    return () => el?.close();
  }, []);
  const request = useCallback(
    (signal: AbortSignal) => api.flowSetup(row.symbol, board.asOf, board.instrument, signal),
    [row.symbol, board.asOf, board.instrument],
  );
  const { data, error } = useFlowRequest(request);
  const detail = data?.status === "ready" ? data : null;
  const setup = detail?.setup ?? row.setup;
  const ladder = setup?.ladder;
  const budget = usePrefs((p) => (p.capital * p.riskPct) / 100);
  const capital = usePrefs((p) => p.capital);
  const leverage = usePrefs((p) => p.maxLeverage);
  const { lot } = useLotSize(row.symbol);
  const loss = ladder ? Math.abs(ladder.z - ladder.s1) + ladder.z * ladder.costPct : 0;
  // Today's lot size doesn't apply to an earlier day's snapshot.
  const sizeLot = historical && board.day !== istParts().day ? null : lot;
  const size = flowSize({ instrument: board.instrument, ladder: ladder ?? null, budget, capital, leverage, lot: sizeLot });
  const riskSize = board.instrument === "futures" && !sizeLot && ladder ? "Lot size unavailable for this snapshot" : size.text;
  const reasons = row.status.kind === "watch" ? row.status.reasons : [];
  const status = statusCell(row, board.mode);
  const check = (id: string) => (reasons.some((r) => r.code === id) ? "Held" : "Clear");
  const tests = [
    ["Opening range complete", check("before_start")],
    ["Daily history", check("thin_history")],
    ["Event risk", check("event")],
    ["Opening gap", check("news_gap")],
    ["Active zone", setup?.active?.state ?? "Missing"],
    ["Net R:R ≥ " + FLOW_DEFAULTS.minRr, ladder?.rr1 == null ? "Unknown" : ladder.rr1 >= FLOW_DEFAULTS.minRr ? "Pass" : "Low"],
    ["Rank and sector cap", reasons.find((r) => r.code === "sector_cap" || r.code === "outside_top")?.text ?? "Clear"],
  ];
  const pick = board.picksToday.find((p) => p.symbol === row.symbol && p.blockId === setup?.active?.id);
  return (
    <dialog
      className="flow-sheet tx-flow"
      ref={dialog}
      aria-label={row.symbol + " setup"}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
    >
      <header className="flow-head">
        <div>
          <h2>{row.symbol}</h2>
          <small>
            {SIDE_LABEL[row.side]} · {row.sector} · {dayText(board.day)} · {istTime(board.asOf)} IST
          </small>
        </div>
        <button onClick={onClose}>Close</button>
      </header>
      <div className="flow-scroll">
        <h3>Five-minute structure</h3>
        {detail ? (
          <SetupChart bars={detail.bars.filter((b) => istParts(b.time).day === board.day && b.time + 300000 <= board.asOf)} setup={detail.setup} />
        ) : (
          <p role="status">{error ?? (data?.status === "unavailable" ? data.reason : data?.status === "error" ? data.error : "Loading candles…")}</p>
        )}
        <div className="flow-market">
          <section className="flow-card">
            <h3>Price ladder</h3>
            {ladder ? (
              <>
                <table>
                  <thead>
                    <tr>
                      <th>Level</th>
                      <th>Price ₹</th>
                      <th>Net R:R</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr>
                      <td>Entry Z</td>
                      <td>{price(ladder.z)}</td>
                      <td>—</td>
                    </tr>
                    <tr>
                      <td>Stop S1</td>
                      <td>{price(ladder.s1)}</td>
                      <td>—</td>
                    </tr>
                    {ladder.targets.map((t, i) => (
                      <tr key={i}>
                        <td>
                          T{i + 1} · {t.label}
                        </td>
                        <td>{price(t.price)}</td>
                        <td>{num((Math.abs(t.price - ladder.z) - ladder.z * ladder.costPct) / loss)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <p>
                  {board.instrument} · {pct(ladder.costPct)} round trip
                </p>
                <p>
                  Size at Plan risk · <strong>{riskSize}</strong>
                </p>
                <small>₹{price(budget)} risk budget before existing positions. Levels use the cash chart.</small>
              </>
            ) : (
              <p>No entry ladder for this snapshot.</p>
            )}
          </section>
          <section className="flow-card">
            <h3>Setup checks</h3>
            {tests.map(([label, value]) => (
              <div className="flow-line" key={label}>
                <span>{label}</span>
                <b>{value}</b>
              </div>
            ))}
            <p>
              {status.label}
              {reasons.length > 1 &&
                " · " +
                  reasons
                    .slice(1)
                    .map((r) => r.text)
                    .join(" · ")}
            </p>
          </section>
        </div>
        <p>
          Daily averages ·{" "}
          {Object.entries(row.tags.dailyTrend)
            .map(([key, above]) => key.slice(5) + "d " + (above === null ? "unknown" : above ? "above" : "below"))
            .join(" · ")}
        </p>
        <FlowJournal
          key={pick?.id ?? setup?.active?.id ?? row.symbol}
          reference={pick?.id ?? [board.day, board.instrument, row.symbol, setup?.active?.id ?? row.side].join("-")}
          row={row}
          board={board}
          ladder={ladder ?? null}
          quantity={size.quantity}
          lot={sizeLot}
        />
        <div className="flow-controls">
          {!historical && (
            <button
              onClick={() => {
                updateActiveCell({ symbol: row.symbol, interval: "5m" });
                updateScreener({ open: false, maximized: false });
                onClose();
              }}
            >
              Open five-minute chart
            </button>
          )}
          <small>Paper trading: the Paper ledger takes daily Plan ideas in a Time Machine replay, not intraday entries, so a Flow setup can&apos;t be paper-traded there. Every pick&apos;s fill is scored in the Flow forward record instead.</small>
        </div>
      </div>
    </dialog>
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
    <section className="flow-card flow-journal" aria-label="Trade journal">
      <h3>Trade journal</h3>
      {legacy && (
        <div className="flow-legacy">
          <small>Earlier note saved only in this browser (kept until you log the setup):</small>
          <blockquote>{legacy}</blockquote>
        </div>
      )}
      {logged ? (
        <p>
          In your journal: {logged.side} {cash ? logged.quantity + " shares" : logged.lots + " lot" + (logged.lots === 1 ? "" : "s")} at {price(logged.entryPrice)}, stop {price(logged.stop)}
          {logged.target !== null ? ", target " + price(logged.target) : ""} · {logged.status}. Track or close it in the Plan tab.
        </p>
      ) : (
        <>
          <p>
            {SIDE_LABEL[row.side]} setup · {side} {cash ? "cash shares" : "futures lots"} · stop {ladder ? price(ladder.s1) : "—"} · target T1 {target === null ? "—" : price(target)} · out by 3:15 PM.
          </p>
          <div className="flow-journal-fields">
            <label>
              Your fill ₹
              <input type="number" step="0.05" min="0" value={fill} onChange={(e) => setFill(e.target.value)} disabled={!!blocked} />
            </label>
            <label>
              {cash ? "Shares" : "Lots of " + (lot ?? "—")}
              <input type="number" step="1" min="1" value={qty} onChange={(e) => setQty(e.target.value)} disabled={!!blocked} />
            </label>
          </div>
          <label className="flow-journal-note">
            Note
            <textarea value={note} maxLength={4000} onChange={(e) => setNote(e.target.value)} disabled={!!blocked} />
          </label>
        </>
      )}
      <div className="flow-journal-actions">
        {!logged && (
          <button disabled={!!blocked || busy !== null || !(Number(fill) > 0) || !(Number(qty) >= 1)} onClick={() => void log()}>
            {busy === "journal" ? "Logging…" : "Log in journal"}
          </button>
        )}
        <button disabled={!email || !ladder || !today || busy !== null} onClick={() => void alertAtZ()}>
          {busy === "alert" ? "Setting…" : "Set alert at Z" + (ladder ? " " + price(ladder.z) : "")}
        </button>
        <span role="status">{message || (!logged && blocked) || ""}</span>
      </div>
    </section>
  );
}

function SetupChart({ bars, setup }: { bars: Bar[]; setup: IntradaySetup }) {
  if (!bars.length) return <p>No completed five-minute candles for this snapshot.</p>;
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
    ...(ladder
      ? [{ name: "Z", value: ladder.z }, { name: "S1", value: ladder.s1 }, ...ladder.targets.map((t, i) => ({ name: "T" + (i + 1), value: t.price }))].map(
          (l) => ({ ...l, group: "ladder" }),
        )
      : []),
  ];
  const max = Math.max(...bars.map((b) => b.high), ...levels.map((l) => l.value)),
    min = Math.min(...bars.map((b) => b.low), ...levels.map((l) => l.value));
  const y = (v: number) => 192 - ((v - min) / (max - min || 1)) * 165;
  const start = bars[0].time,
    end = bars[bars.length - 1].time + 300000;
  const x = (t: number) => 15 + ((t - start) / (end - start)) * 590;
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
          fill={b.side === "bull" ? "var(--pos-soft)" : "var(--neg-soft)"}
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
          <line
            x1="15"
            x2="605"
            y1={y(l.value)}
            y2={y(l.value)}
            stroke={l.group === "vwap" ? "var(--info)" : l.group === "ladder" ? "var(--accent-text)" : "var(--border-strong)"}
            strokeDasharray={l.group === "ladder" ? "5 3" : "2 4"}
          />
          {l.group === "ladder" && (
            <text x="610" y={y(l.value)} fontSize="10" fill="currentColor">
              {l.name} {price(l.value)}
            </text>
          )}
        </g>
      ))}
      {bars.map((b) => (
        <g key={b.time} fill={b.close >= b.open ? "var(--pos)" : "var(--neg)"}>
          <title>
            {istTime(b.time)} · O {price(b.open)} H {price(b.high)} L {price(b.low)} C {price(b.close)}
          </title>
          <rect x={x(b.time)} y={y(b.high)} width="1" height={Math.max(1, y(b.low) - y(b.high))} />
          <rect x={x(b.time) - w / 2} y={y(Math.max(b.open, b.close))} width={w} height={Math.max(1, Math.abs(y(b.open) - y(b.close)))} />
        </g>
      ))}
      <g fill="currentColor" fontSize="11">
        <text x="10" y="214">
          {istTime(start)}
        </text>
        <text x="565" y="214">
          {istTime(end)} IST
        </text>
      </g>
    </svg>
  );
}
