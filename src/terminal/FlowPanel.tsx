"use client";

import { useCallback, useEffect, useState } from "react";
import { api } from "@/client/api";
import { useAsOfKey } from "@/client/timeMachine";
import { useFlowRequest } from "@/client/useFlowRequest";
import type { FlowBoard, FlowInstrument, FlowRow } from "@/core/flow/types";
import { DAY_MS, istParts } from "@/core/market/session";
import { Button, Callout, EmptyState, Glyph, IconButton, InfoTip, PanelHeader, Pill, Select, SplitBar, Stat, StatRow, TabPanel, Tabs, type Tone } from "./kit";
import { dayText, freshnessOf, istTime, lastSessionDay, nextOpenText, num, PHASES, sessionPosition, times } from "./flowModel";
import { FlowRankings, FlowMarketView } from "./FlowRankings";
import { FlowSetup } from "./FlowSetup";
import { FlowEvidence } from "./FlowEvidence";
import "./flow.css";

// The Flow tab (#130), rebuilt on the UI kit (#145) as its reference adopter:
// a PanelHeader with the views as Tabs, the instrument and Replay on the right;
// a status strip of pills and small graphics instead of sentences; every
// no-board state as an EmptyState; the replay transport as one toolbar.

const today = () => new Date(istParts().day).toISOString().slice(0, 10);
/** Replay reaches back a year: recorded days exactly, earlier ones rebuilt from 5-minute bars. */
const oldestReplayDay = () => new Date(istParts().day - 365 * DAY_MS).toISOString().slice(0, 10);
/** Playback speeds: a recorded day steps a minute, a rebuilt day 5 minutes, at this multiple of real time. */
const SPEEDS = [10, 60, 300] as const;
type Speed = (typeof SPEEDS)[number];
const VIEWS = ["Rankings", "Market", "Evidence"] as const;
type View = (typeof VIEWS)[number];
const TABS_ID = "flow-views";

export function FlowPanel() {
  const historicalDay = useAsOfKey();
  return <FlowSession key={historicalDay} historicalDay={historicalDay} />;
}

function FlowSession({ historicalDay }: { historicalDay: string }) {
  const [instrument, setInstrument] = useState<FlowInstrument>("cash");
  const [replayDay, setReplayDay] = useState(historicalDay);
  const [at, setAt] = useState<number | null>(null);
  const [play, setPlay] = useState(false);
  const [speed, setSpeed] = useState<Speed>(10);
  const [page, setPage] = useState<View>("Rankings");
  const [selected, setSelected] = useState<{ row: FlowRow; board: FlowBoard } | null>(null);
  const [retry, setRetry] = useState(0);
  const request = useCallback(
    (signal: AbortSignal) => {
      void retry;
      return replayDay ? api.flowReplay(replayDay, at ?? Date.parse(replayDay + "T15:30:00+05:30"), instrument, signal) : api.flowBoard(instrument, signal);
    },
    [at, instrument, replayDay, retry],
  );
  const { data, error } = useFlowRequest<Awaited<ReturnType<typeof api.flowBoard>> | Awaited<ReturnType<typeof api.flowReplay>>>(request, replayDay ? 0 : 60000);
  const board = data?.status === "ready" || data?.status === "closed" ? data.board : null;
  const minutes = data?.status === "ready" && "minutes" in data ? data.minutes : [];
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
  const refresh = () => setRetry((n) => n + 1);
  const rowCount = board ? board.bull.length + board.bear.length : null;

  return (
    <section className="tx-scr tx-flow" aria-label="Intraday Flow">
      <PanelHeader
        title="Flow"
        tabs={<Tabs id={TABS_ID} label="Flow views" items={VIEWS.map((value) => ({ value, label: value, count: value === "Rankings" ? rowCount : null }))} value={page} onChange={setPage} />}
        actions={
          <>
            <Select
              label="Instrument"
              size="sm"
              options={[
                { value: "cash", label: "Cash" },
                { value: "futures", label: "Futures" },
              ]}
              value={instrument}
              onChange={(value: FlowInstrument) => {
                setInstrument(value);
                setSelected(null);
              }}
            />
            {historicalDay ? (
              <Pill tone="accent" icon={<Glyph.clock size={12} />}>
                Time Machine · {historicalDay}
              </Pill>
            ) : replayDay ? (
              <Button size="sm" icon={<Glyph.live size={14} />} onClick={() => changeDay("")}>
                Return to live
              </Button>
            ) : (
              <Button size="sm" icon={<Glyph.replay size={14} />} onClick={() => changeDay(today())}>
                Replay
              </Button>
            )}
          </>
        }
      />
      {replayDay && (
        <div className="flow-replay tx-toolbar" role="group" aria-label="Replay controls">
          <input
            className="tx-input flow-replay-day"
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
          <div className="flow-transport">
            <IconButton
              label="Previous"
              size="sm"
              icon={<Glyph.stepBack size={14} />}
              disabled={index <= 0}
              onClick={() => {
                setPlay(false);
                setAt(minutes[index - 1]);
              }}
            />
            <IconButton label={play ? "Pause" : "Play"} variant="secondary" icon={play ? <Glyph.pause size={14} /> : <Glyph.play size={14} />} disabled={!next && !play} onClick={() => setPlay(!play)} />
            <IconButton
              label="Next"
              size="sm"
              icon={<Glyph.stepForward size={14} />}
              disabled={!next}
              onClick={() => {
                setPlay(false);
                setAt(next!);
              }}
            />
          </div>
          {minutes.length > 0 && (
            <div className="flow-scrub">
              <span>{istTime(minutes[0])}</span>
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
              <span>{istTime(minutes[minutes.length - 1])}</span>
            </div>
          )}
          <Select label="Replay speed" shortLabel="Speed" size="sm" options={SPEEDS.map((value) => ({ value, label: `${value}×` }))} value={speed} onChange={setSpeed} />
        </div>
      )}
      <TabPanel tabsId={TABS_ID} value={page} className="flow-scroll">
        {page === "Evidence" ? (
          replayDay ? (
            <EmptyState
              icon={<Glyph.chart size={22} />}
              title="Evidence is live only"
              action={
                historicalDay ? undefined : (
                  <Button variant="primary" icon={<Glyph.live size={14} />} onClick={() => changeDay("")}>
                    Return to live
                  </Button>
                )
              }
            >
              Forward evidence is available in the live view.
            </EmptyState>
          ) : (
            <FlowEvidence instrument={instrument} />
          )
        ) : board ? (
          <div className="flow-body tx-stack">
            <FlowStrip board={board} live={!replayDay} closed={data?.status === "closed"} source={replay?.source ?? null} />
            {replay?.source === "rebuilt" && <Callout kind="info">{replay.note ?? "Rebuilt from 5-minute bars."}</Callout>}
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
          </div>
        ) : error || data?.status === "error" ? (
          <EmptyState kind="error" title="Couldn’t load the board" onRetry={refresh}>
            {error ?? (data?.status === "error" ? data.error : "")}
          </EmptyState>
        ) : data?.status === "unavailable" ? (
          <EmptyState
            title={replayDay ? "No board at this time" : "Board unavailable"}
            action={
              <Button size="sm" icon={<Glyph.refresh size={14} />} onClick={refresh}>
                Refresh
              </Button>
            }
          >
            {data.reason}
          </EmptyState>
        ) : data?.status === "closed" ? (
          <EmptyState
            kind="closed"
            title="Market closed"
            action={
              <Button variant="primary" icon={<Glyph.replay size={14} />} onClick={() => changeDay(lastSessionDay())}>
                Replay last session
              </Button>
            }
            secondary={
              <Button variant="ghost" icon={<Glyph.refresh size={14} />} onClick={refresh}>
                Refresh
              </Button>
            }
          >
            Next board {nextOpenText(data.nextOpen)}
          </EmptyState>
        ) : (
          <EmptyState kind="loading" title={replayDay ? "Loading replay" : "Loading board"}>
            {replayDay ? "A day without a recording is rebuilt: up to a minute." : undefined}
          </EmptyState>
        )}
      </TabPanel>
      {selected && <FlowSetup row={selected.row} board={selected.board} historical={!!replayDay} onClose={() => setSelected(null)} />}
    </section>
  );
}

const PHASE_TONE: Record<FlowBoard["market"]["phase"], Tone> = { pre: "neutral", opening_range: "warn", prime: "pos", midday: "info", last_hour: "warn", closed: "neutral" };
const FRESH_TONE = { live: "pos", gaps: "warn", stale: "neg" } as const;

/** The board's clock, market and mode at a glance: pills, numbers and two small graphics. */
function FlowStrip({ board, live, closed, source }: { board: FlowBoard; live: boolean; closed: boolean; source: "recorded" | "rebuilt" | null }) {
  const fresh = freshnessOf(board);
  const phase = PHASES[board.market.phase];
  const position = sessionPosition(board.asOf);
  const { breadth } = board.market;
  const index = (name: string, value: FlowBoard["market"]["nifty"]) => {
    const tone: Tone = value?.side === "bull" ? "pos" : value?.side === "bear" ? "neg" : "neutral";
    return (
      <Stat
        size="sm"
        label={name}
        tone={tone}
        title={value?.side ? `${name}: ${value.side === "bull" ? "bullish" : "bearish"} one-sided move, ${times(value.strength)} its usual` : `${name}: no one-sided move`}
        value={value?.side ? `${value.side === "bull" ? "▲" : "▼"} ${times(value.strength)}` : "–"}
      />
    );
  };
  return (
    <div className="flow-strip">
      <div className="flow-clock">
        {live ? (
          <Pill tone={closed ? "neutral" : PHASE_TONE[board.market.phase]} dot title={phase.title}>
            {closed ? "Closed" : phase.label}
          </Pill>
        ) : (
          <Pill tone="accent" icon={<Glyph.replay size={12} />}>
            Replay
          </Pill>
        )}
        <strong className="flow-when">
          {dayText(board.day)} · {istTime(board.asOf)} IST
        </strong>
        {live && !closed ? (
          <Pill tone={FRESH_TONE[fresh.level]} title={fresh.title}>
            {fresh.label}
          </Pill>
        ) : (
          <span className="flow-source">{source === "rebuilt" ? "Rebuilt from 5-minute bars" : live ? "Archived quotes" : "Recorded board"}</span>
        )}
        <span className="flow-session" role="img" aria-label={`Session ${Math.round(position * 100)}% through`} title="09:15 – 15:30 IST">
          <span style={{ width: `${position * 100}%` }} />
        </span>
      </div>
      <StatRow className="flow-market-stats">
        {index("NIFTY", board.market.nifty)}
        {index("BANKNIFTY", board.market.bank)}
        <Stat size="sm" label="VIX" value={num(board.market.vix, 1)} />
        <Stat size="sm" label="Breadth" value={<SplitBar up={breadth.up} down={breadth.down} label={`Advancing ${breadth.up} · Declining ${breadth.down}`} />} />
      </StatRow>
      {board.mode === "watch" && (
        <span className="flow-mode">
          <Pill tone="warn">Unproven</Pill>
          <InfoTip label="Why the board is unproven">
            Watch list · No proven edge. The research gate has not passed for engine v{board.engineVersion}, so the top rows are logged as setups, not picks. See Evidence.
          </InfoTip>
        </span>
      )}
    </div>
  );
}
