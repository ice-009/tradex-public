import { useCallback, useEffect, useRef, useState } from "react";
import { useSession } from "next-auth/react";
import { api } from "@/client/api";
import { useFlowRequest } from "@/client/useFlowRequest";
import { useLotSize } from "@/client/lotsFeed";
import type { FlowBoard, FlowRow, IntradaySetup } from "@/core/flow/types";
import { FLOW_DEFAULTS } from "@/core/flow/types";
import type { Bar } from "@/core/types";
import { istParts } from "@/core/market/session";
import { usePrefs } from "./uiPrefs";
import { updateActiveCell, updateScreener } from "./store";
import { dayText, istTime, num, pct, price, SIDE_LABEL, statusCell } from "./flowModel";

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
  const cap = board.instrument === "cash" ? capital : capital * leverage;
  const units = loss > 0 && ladder?.z && ladder.z > 0 ? Math.floor(Math.min(budget / loss, cap / ladder.z)) : null;
  const riskSize =
    units === null
      ? "—"
      : board.instrument === "cash"
        ? units + " shares"
        : !historical && lot
          ? Math.floor(units / lot) + " lots of " + lot
          : "Lot size unavailable for this snapshot";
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
        <FlowNote
          key={pick?.id ?? setup?.active?.id ?? row.symbol}
          reference={pick?.id ?? [board.day, board.instrument, row.symbol, setup?.active?.id ?? row.side].join("-")}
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
          <small>The Paper ledger supports daily Plan entries. Intraday Flow fills are scored in the forward record.</small>
        </div>
      </div>
    </dialog>
  );
}

function FlowNote({ reference }: { reference: string }) {
  const { data: session } = useSession();
  const key = "tradex.flow.note." + session?.user?.email + "." + reference;
  const [note, setNote] = useState(() => {
    try {
      return localStorage.getItem(key) ?? "";
    } catch {
      return "";
    }
  });
  const [message, setMessage] = useState("");
  function save() {
    try {
      localStorage.setItem(key, note);
      setMessage("Saved on this device.");
    } catch {
      setMessage("This browser could not save the note.");
    }
  }
  return (
    <section className="flow-card">
      <label>
        Setup journal · this device
        <textarea
          value={note}
          maxLength={4000}
          onChange={(e) => {
            setNote(e.target.value);
            setMessage("");
          }}
        />
      </label>
      <div>
        <button disabled={!session?.user?.email} onClick={save}>
          Save note
        </button>{" "}
        <span role="status">{message}</span>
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
