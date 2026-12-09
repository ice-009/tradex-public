"use client";

import { useCallback, useEffect, useState } from "react";
import { api } from "@/client/api";
import { useAsOfKey } from "@/client/timeMachine";
import { useFlowRequest } from "@/client/useFlowRequest";
import type { FlowBoard, FlowInstrument, FlowRow } from "@/core/flow/types";
import { DAY_MS, istParts } from "@/core/market/session";
import { dayText, freshnessOf, istTime, num, PHASES, times } from "./flowModel";
import { FlowRankings, FlowMarketView } from "./FlowRankings";
import { FlowSetup } from "./FlowSetup";
import { FlowEvidence } from "./FlowEvidence";
import "./flow.css";

const today = () => new Date(istParts().day).toISOString().slice(0, 10);
/** Replay reaches back a year: recorded days exactly, earlier ones rebuilt from 5-minute bars. */
const oldestReplayDay = () =>
  new Date(istParts().day - 365 * DAY_MS).toISOString().slice(0, 10);
/** Playback speeds: a recorded day steps a minute, a rebuilt day 5 minutes, at this multiple of real time. */
const SPEEDS = [10, 60, 300] as const;
export function FlowPanel() {
  const historicalDay = useAsOfKey();
  return <FlowSession key={historicalDay} historicalDay={historicalDay} />;
}
function FlowSession({ historicalDay }: { historicalDay: string }) {
  const [instrument, setInstrument] = useState<FlowInstrument>("cash");
  const [replayDay, setReplayDay] = useState(historicalDay);
  const [at, setAt] = useState<number | null>(null);
  const [play, setPlay] = useState(false);
  const [speed, setSpeed] = useState<(typeof SPEEDS)[number]>(10);
  const [page, setPage] = useState("Rankings");
  const [selected, setSelected] = useState<{
    row: FlowRow;
    board: FlowBoard;
  } | null>(null);
  const [retry, setRetry] = useState(0);
  const request = useCallback(
    (signal: AbortSignal) => {
      void retry;
      return replayDay
        ? api.flowReplay(
            replayDay,
            at ?? Date.parse(replayDay + "T15:30:00+05:30"),
            instrument,
            signal,
          )
        : api.flowBoard(instrument, signal);
    },
    [at, instrument, replayDay, retry],
  );
  const { data, error } = useFlowRequest<
    | Awaited<ReturnType<typeof api.flowBoard>>
    | Awaited<ReturnType<typeof api.flowReplay>>
  >(request, replayDay ? 0 : 60000);
  const board =
    data?.status === "ready" || data?.status === "closed" ? data.board : null;
  const minutes =
    data?.status === "ready" && "minutes" in data ? data.minutes : [];
  const replay = data?.status === "ready" && "source" in data ? data : null;
  const index = board ? minutes.indexOf(board.asOf) : -1;
  const next = index >= 0 ? minutes[index + 1] : undefined;
  const delay = board && next ? (next - board.asOf) / speed : 0;
  useEffect(() => {
    if (!play || !next) return;
    const timer = setTimeout(() => setAt(next), delay);
    return () => clearTimeout(timer);
  }, [next, play, delay]);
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
          : replayDay
            ? "Loading replay… A day the server didn't record is rebuilt from 5-minute bars, which can take up to a minute the first time."
            : "Loading Flow board…");
  const fresh = board && freshnessOf(board);
  return (
    <section className="tx-scr tx-flow" aria-label="Intraday Flow">
      <header className="flow-head">
        <h2>Flow</h2>
        <div className="tx-seg" aria-label="Flow views">
          {["Rankings", "Market", "Evidence"].map((item) => (
            <button
              key={item}
              aria-pressed={page === item}
              onClick={() => setPage(item)}
            >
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
          <button onClick={() => changeDay(replayDay ? "" : today())}>
            {replayDay ? "Return to live" : "Replay"}
          </button>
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
                min={oldestReplayDay()}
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
              Previous
            </button>
            <button
              disabled={!next}
              onClick={() => {
                setPlay(false);
                setAt(next!);
              }}
            >
              Next
            </button>
            <button disabled={!next && !play} onClick={() => setPlay(!play)}>
              {play ? "Pause" : "Play"}
            </button>
            <label>
              Speed{" "}
              <select
                aria-label="Replay speed"
                value={speed}
                onChange={(e) =>
                  setSpeed(Number(e.target.value) as (typeof SPEEDS)[number])
                }
              >
                {SPEEDS.map((value) => (
                  <option key={value} value={value}>
                    {value}×
                  </option>
                ))}
              </select>
            </label>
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
              <span>
                {replayDay
                  ? "Replay"
                  : data?.status === "closed"
                    ? "Closed"
                    : PHASES[board.market.phase].label}
              </span>
              <span title={fresh?.title}>
                {replay?.source === "rebuilt"
                  ? "Rebuilt from 5-minute bars"
                  : replayDay
                    ? "Recorded board"
                    : data?.status === "closed"
                      ? "Archived quotes"
                      : fresh?.label}
              </span>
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
                Advancing {board.market.breadth.up} · Declining{" "}
                {board.market.breadth.down}
              </span>
            </div>
            {replay?.source === "rebuilt" && (
              <p className="flow-notice" role="note">
                {replay.note ?? "Rebuilt from 5-minute bars."}
              </p>
            )}
            {board.mode === "watch" && (
              <p className="flow-notice">
                Watch list · No proven edge. The research gate has not passed
                for engine v{board.engineVersion}.
              </p>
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
            {selected && (
              <FlowSetup
                row={selected.row}
                board={selected.board}
                historical={!!replayDay}
                onClose={() => setSelected(null)}
              />
            )}
          </>
        ) : (
          <div className="flow-empty" role="status">
            {message}
            {(error || data) && (
              <button onClick={() => setRetry((n) => n + 1)}>
                Refresh board
              </button>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
