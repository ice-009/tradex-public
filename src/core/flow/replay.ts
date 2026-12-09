// Flow board replay (docs/flow-board.md; research gate docs/research/flow-gate.md). Pure.
//
// Rebuilds one session's boards from stored 5-minute bars, the way the live job
// (src/server/services/flow.ts) builds them each minute, so a day nobody
// recorded can be replayed and the research gate can score what the engine
// WOULD have picked. It reuses the engine as is — buildFlowBoard,
// buildFlowSetup, sameTimeVolume, flowStrength — and adds no rule of its own.
//
// What it knows at each boundary is only what had happened by then:
//
//  - Boards are built at completed 5-minute boundaries, 09:20 … 15:15. A bar
//    counts once it has closed (start + 5 min ≤ the boundary); nothing inside a
//    bar is interpolated.
//  - A stock's quote is its cumulative session OHLCV from those bars: the 09:15
//    bar's open, the high and low of the completed bars, the last completed
//    close, and the summed volume. A stock without its 09:15 bar has no known
//    open and is not quoted that day.
//  - As live: a first board without setups finds the top `boardSize` per side;
//    5-minute setups are built only for those rows (from bars of this session
//    and earlier sessions, which seed the ATR); the same-time volume baseline
//    and NIFTY's strength are added; and the final board carries the day's
//    earlier picks forward, where a stock's FIRST pick record sticks.
//
// Differences from live that the caller should state: boards every 5 minutes,
// not every minute; every stock is assumed granted on the hub's socket lease.

import { istParts, IST_OFFSET_MS } from "../market/session";
import type { Bar } from "../types";
import { buildFlowBoard } from "./board";
import { buildFlowSetup } from "./structure";
import { flowStrength } from "./strength";
import { sameTimeVolume } from "./tags";
import { FLOW_SESSION } from "./types";
import type {
  FlowBoard, FlowGateVerdict, FlowInstrument, FlowPickRecord, FlowQuote, FlowReference, FlowStrength, IntradaySetup,
} from "./types";

const FIVE_MIN = 300_000;

export interface FlowReplayIndex {
  /** The index's bars for the session (any bar length), oldest first. */
  bars: readonly Bar[];
  /** Bar length in ms (NIFTY may only be stored as 15-minute bars). */
  barMs: number;
  /** The index's avgMove from its daily bars; null = unknown. */
  avgMove: number | null;
}

export interface FlowReplayInput {
  /** Day key (UTC midnight of the IST date). */
  day: number;
  instrument: FlowInstrument;
  /** 5-minute bars per stock, oldest first: earlier sessions (ATR seed, volume baseline) and this session. */
  bars: Readonly<Record<string, readonly Bar[]>>;
  /** Pre-open facts per stock (daily references, events). Stocks without one are not ranked, as live. */
  references: Readonly<Record<string, FlowReference>>;
  /** NIFTY for its strength and the "NIFTY agrees" tag; null/omitted = unknown. */
  nifty?: FlowReplayIndex | null;
  /** Passed to buildFlowBoard (null = watch mode; omitted = the committed FLOW_GATE). */
  gate?: FlowGateVerdict | null;
  /** Called with every board in time order (e.g. to keep a pick's setup). */
  onBoard?: (board: FlowBoard) => void;
}

export interface FlowReplayResult {
  /** The day's pick log at the last boundary, in the order made. */
  picks: FlowPickRecord[];
  /** Board times built. */
  boundaries: number[];
}

/** The session's 09:15 IST start for a day key. */
export function replaySessionStart(day: number): number {
  return day - IST_OFFSET_MS + FLOW_SESSION.open * 60_000;
}

/** Completed 5-minute boundaries from the first board (09:20) to the last entry (15:15). */
export function replayBoundaries(day: number): number[] {
  const out: number[] = [];
  for (let m = FLOW_SESSION.firstBoard; m <= FLOW_SESSION.lastEntry; m += 5) out.push(day - IST_OFFSET_MS + m * 60_000);
  return out;
}

/**
 * The quote a stock had at `asOf` from its session bars of length `barMs`: cumulative OHLCV of the
 * bars closed by then. Null when the session's first bar is missing or none has closed yet.
 */
export function cumulativeQuote(symbol: string, session: readonly Bar[], sessionStart: number, asOf: number, prevClose: number, barMs = FIVE_MIN): FlowQuote | null {
  if (!session.length || session[0].time !== sessionStart) return null;
  let high = -Infinity, low = Infinity, volume = 0, last: Bar | null = null;
  for (const bar of session) {
    if (bar.time + barMs > asOf) break;
    high = Math.max(high, bar.high);
    low = Math.min(low, bar.low);
    volume += bar.volume;
    last = bar;
  }
  if (!last) return null;
  return { symbol, t: asOf, open: session[0].open, high, low, last: last.close, prevClose, volume };
}

/** Replays one session; see the header for what each board knows. */
export function replayFlowDay(input: FlowReplayInput): FlowReplayResult {
  let picks: FlowPickRecord[] = [];
  for (const board of replayFlowBoards(input)) {
    picks = board.picksToday;
    input.onBoard?.(board);
  }
  return { picks, boundaries: replayBoundaries(input.day) };
}

/**
 * The same replay, one board at a time in time order, so a server can hand
 * control back between boards (a whole session is a few seconds of CPU).
 * `onBoard` is not called here; the caller has each board.
 */
export function* replayFlowBoards(input: FlowReplayInput): Generator<FlowBoard, void, void> {
  const { day, instrument, references } = input;
  const start = replaySessionStart(day);
  const end = start + (FLOW_SESSION.close - FLOW_SESSION.open) * 60_000;
  const sessions = new Map<string, Bar[]>();
  for (const [symbol, bars] of Object.entries(input.bars)) {
    const session = bars.filter((b) => b.time >= start && b.time < end);
    if (session.length) sessions.set(symbol, session);
  }
  const niftySession = input.nifty ? input.nifty.bars.filter((b) => b.time >= start && b.time < end) : [];
  let picks: FlowPickRecord[] = [];
  for (const asOf of replayBoundaries(day)) {
    const minute = istParts(asOf).minutes;
    const quotes: FlowQuote[] = [];
    for (const [symbol, session] of sessions) {
      const reference = references[symbol];
      const quote = cumulativeQuote(symbol, session, start, asOf, reference?.prevClose ?? 0);
      if (quote) quotes.push(quote);
    }
    const freshness = { quotesAt: asOf, stale: false, missingMinutes: 0 };
    const base = { asOf, quotes, references, freshness };
    const ranked = buildFlowBoard({ ...base, instrument: "cash", gate: null });
    const setups: Record<string, IntradaySetup> = {};
    const sparks: Record<string, number[]> = {};
    const volumeBaselines: Record<string, number> = {};
    for (const row of [...ranked.bull, ...ranked.bear]) {
      const history = (input.bars[row.symbol] ?? []).filter((b) => b.time + FIVE_MIN <= asOf);
      if (!history.length) continue;
      sparks[row.symbol] = history.filter((b) => b.time >= start).map((b) => b.close);
      const baseline = sameTimeVolume(history, start, minute);
      if (baseline !== null) volumeBaselines[row.symbol] = baseline;
      if (asOf - history[history.length - 1].time >= 600_000) continue;
      const setup = buildFlowSetup({ symbol: row.symbol, bars: history, sessionStart: start }, row.side, references[row.symbol], instrument, asOf);
      if (setup) setups[row.symbol] = setup;
    }
    const board = buildFlowBoard({
      ...base, instrument, previous: picks, setups, sparks, volumeBaselines,
      nifty: indexStrength("NIFTY", input.nifty ?? null, niftySession, start, asOf),
      gate: input.gate,
    });
    picks = board.picksToday;
    yield board;
  }
}

/** The index's one-sided strength from its completed bars, on the stocks' scale; null when unknown. */
function indexStrength(symbol: string, index: FlowReplayIndex | null, session: readonly Bar[], start: number, asOf: number): FlowStrength | null {
  if (!index || index.avgMove === null) return null;
  const quote = cumulativeQuote(symbol, session, start, asOf, 0, index.barMs);
  return quote ? flowStrength(quote, index.avgMove) : null;
}
