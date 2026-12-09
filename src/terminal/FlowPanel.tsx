"use client";

import { useCallback, useEffect, useState } from "react";
import { api } from "@/client/api";
import { useAsOfKey } from "@/client/timeMachine";
import { useFlowRequest } from "@/client/useFlowRequest";
import type { FlowBoard, FlowInstrument, FlowRow } from "@/core/flow/types";
import { istParts } from "@/core/market/session";
import { dayText, freshnessOf, istTime, num, PHASES, times } from "./flowModel";
import { FlowRankings, FlowMarketView } from "./FlowRankings";
import { FlowSetup } from "./FlowSetup";
import { FlowEvidence } from "./FlowEvidence";
import "./flow.css";

const today = () => new Date(istParts().day).toISOString().slice(0, 10);
export function FlowPanel() {
  const historicalDay = useAsOfKey();
  return <FlowSession key={historicalDay} historicalDay={historicalDay} />;
}
function FlowSession({ historicalDay }: { historicalDay: string }) {
  const [instrument, setInstrument] = useState<FlowInstrument>("cash");
  const [replayDay, setReplayDay] = useState(historicalDay);
  const [at, setAt] = useState<number | null>(null);
  const [play, setPlay] = useState(false);
  const [page, setPage] = useState("Rankings");
  const [selected, setSelected] = useState<{ row: FlowRow; board: FlowBoard } | null>(null);
  const [retry, setRetry] = useState(0);
  const request = useCallback(
    (signal: AbortSignal) => {
      void retry;
      return replayDay ? api.flowReplay(replayDay, at ?? Date.parse(replayDay + "T15:30:00+05:30"), instrument, signal) : api.flowBoard(instrument, signal);
    },
    [at, instrument, replayDay, retry],
  );
  const { data, error } = useFlowRequest<Awaited<ReturnType<typeof api.flowBoard>> | Awaited<ReturnType<typeof api.flowReplay>>>(
    request,
    replayDay ? 0 : 60000,
  );
  const board = data?.status === "ready" || data?.status === "closed" ? data.board : null;
  const minutes = data?.status === "ready" && "minutes" in data ? data.minutes : [];
  const index = board ? minutes.indexOf(board.asOf) : -1;
  const next = index >= 0 ? minutes[index + 1] : undefined;
  useEffect(() => {
    if (!play || !next) return;
    const timer = setTimeout(() => setAt(next), 6000);
    return () => clearTimeout(timer);
  }, [next, play]);
  function changeDay(day: string) {
    setReplayDay(day);
    setPlay(false);
    setAt(null);
    setSelected(null);
  }
  const message =
    error ??
    (data?.status === "error"
      ? data.error
      : data?.status === "unavailable"
        ? data.reason
        : data?.status === "closed"
          ? "Market closed. No saved board is available."
          : "Loading Flow board…");
  const fresh = board && freshnessOf(board);
  return (
    <section className="tx-scr tx-flow" aria-label="Intraday Flow">
      <header className="flow-head">
        <h2>Flow</h2>
        <div className="tx-seg" aria-label="Flow views">
          {["Rankings", "Market", "Evidence"].map((item) => (
            <button key={item} aria-pressed={page === item} onClick={() => setPage(item)}>
              {item}
            </button>
          ))}
        </div>
        <label>
          Instrument{" "}
          <select
            value={instrument}
            onChange={(e) => {
              setInstrument(e.target.value as FlowInstrument);
              setSelected(null);
            }}
          >
            <option value="cash">Cash</option>
            <option value="futures">Futures</option>
          </select>
        </label>
        {historicalDay ? (
          <span>Time Machine · {historicalDay}</span>
        ) : (
          <button onClick={() => changeDay(replayDay ? "" : today())}>{replayDay ? "Return to live" : "Replay"}</button>
        )}
      </header>
      <div className="flow-scroll">
        {replayDay && (
          <div className="flow-controls">
            <label>
              Replay day{" "}
              <input
                aria-label="Replay day"
                type="date"
                max={today()}
                value={replayDay}
                disabled={!!historicalDay}
                onChange={(e) => {
                  if (e.target.value) changeDay(e.target.value);
                }}
              />
            </label>
            <button
              disabled={index <= 0}
              onClick={() => {
                setPlay(false);
                setAt(minutes[index - 1]);
              }}
            >
              Previous minute
            </button>
            <button
              disabled={!next}
              onClick={() => {
                setPlay(false);
                setAt(next!);
              }}
            >
              Next minute
            </button>
            <button disabled={!next && !play} onClick={() => setPlay(!play)}>
              {play ? "Pause" : "Play 10×"}
            </button>
            {minutes.length > 0 && (
              <input
                aria-label="Replay minute"
                type="range"
                value={Math.max(index, 0)}
                min={0}
                max={minutes.length - 1}
                onChange={(e) => {
                  setAt(minutes[Number(e.target.value)]);
                  setPlay(false);
                }}
              />
            )}
          </div>
        )}
        {page === "Evidence" ? (
          replayDay ? (
            <p>Forward evidence is available in the live view.</p>
          ) : (
            <FlowEvidence instrument={instrument} />
          )
        ) : board ? (
          <>
            <div className="flow-strip">
              <strong>
                {dayText(board.day)} · {istTime(board.asOf)} IST
              </strong>
              <span>{replayDay ? "Replay" : data?.status === "closed" ? "Closed" : PHASES[board.market.phase].label}</span>
              <span title={fresh?.title}>{replayDay || data?.status === "closed" ? "Archived quotes" : fresh?.label}</span>
              {[
                ["NIFTY", board.market.nifty],
                ["BANKNIFTY", board.market.bank],
              ].map(
                ([name, value]) =>
                  typeof name === "string" &&
                  typeof value !== "string" && (
                    <span key={name}>
                      {name}{" "}
                      <b>
                        {value?.side ?? "—"} {times(value?.strength)}
                      </b>
                    </span>
                  ),
              )}
              <span>
                VIX <b>{num(board.market.vix, 1)}</b>
              </span>
              <span>
                Advancing {board.market.breadth.up} · Declining {board.market.breadth.down}
              </span>
            </div>
            {board.mode === "watch" && (
              <p className="flow-notice">Watch list · No proven edge. The research gate has not passed for engine v{board.engineVersion}.</p>
            )}
            {page === "Rankings" ? (
              <FlowRankings
                board={board}
                onSelect={(row) => {
                  setSelected({ row, board });
                  setPlay(false);
                }}
              />
            ) : (
              <FlowMarketView board={board} />
            )}
            {selected && <FlowSetup row={selected.row} board={selected.board} historical={!!replayDay} onClose={() => setSelected(null)} />}
          </>
        ) : (
          <div className="flow-empty" role="status">
            {message}
            {(error || data) && <button onClick={() => setRetry((n) => n + 1)}>Refresh board</button>}
          </div>
        )}
      </div>
    </section>
  );
}
