import "server-only";
import { buildFlowBoard } from "@/core/flow/board";
import { buildFlowSetup } from "@/core/flow/structure";
import { FLOW_GATE } from "@/core/flow/gate";
import { flowStats, scoreFlowPick } from "@/core/flow/score";
import {
  FLOW_SESSION,
  type FlowInstrument,
  type IntradaySetup,
} from "@/core/flow/types";
import { DAY_MS, istParts, isWeekday } from "@/core/market/session";
import type { Bar } from "@/core/types";
import type {
  FlowBoardResponse,
  FlowSetupResponse,
  FlowPicksResponse,
  FlowReplayResponse,
} from "@/contracts/api";
import { prisma } from "@/server/db/prisma";
import { hubClient, type HubClient } from "@/server/providers/hub";
import { log } from "@/server/log";
import { calendarSet } from "./brief";
import {
  marketContext,
  referencesFor,
  sessionStart,
  storedBars,
  universeQuotes,
} from "./flowData";
import { sameTimeVolume } from "@/core/flow/tags";
import { deliverFlowBoard, deliverFlowRecap } from "./flowAlerts";
import { pruneBoards, saveBoard, storedBoard, storedPicks } from "./flowRecord";
import { RebuildCache, RebuildUnavailable, rebuildBlocked, rebuildDay, rebuiltBoardAt, type RebuiltDay } from "./flowRebuild";

const instruments = ["cash", "futures"] as const;
const state = globalThis as typeof globalThis & {
  flowTimer?: NodeJS.Timeout;
  flowPending?: Promise<void>;
};

async function tick(hub: HubClient, now: number) {
  const { day, minutes } = istParts(now);
  if (
    !isWeekday(day) ||
    minutes < FLOW_SESSION.open ||
    minutes > FLOW_SESSION.recap + 10
  )
    return;
  const calendar = await calendarSet();
  if (calendar && !calendar.has(day)) return;
  if (minutes >= FLOW_SESSION.recap) return;
  if (minutes > FLOW_SESSION.close) return;
  const snapshot = await universeQuotes(hub, Date.now());
  if (
    !snapshot.quotes.length ||
    !snapshot.asOf ||
    istParts(snapshot.asOf).day !== day
  )
    return;
  const asOf = Math.max(snapshot.asOf, ...snapshot.quotes.map((q) => q.t));
  const references = await referencesFor(
    hub,
    snapshot.quotes.map((q) => q.symbol),
    day,
  );
  const freshness = {
    quotesAt: snapshot.asOf,
    stale: snapshot.stale,
    missingMinutes: Math.max(0, Math.floor((now - snapshot.asOf) / 60_000)),
  };
  const base = { asOf, quotes: snapshot.quotes, references, freshness };
  const ranked = buildFlowBoard({ ...base, instrument: "cash", gate: null });
  const rows = [...ranked.bull, ...ranked.bear];
  const previous = await Promise.all(
    instruments.map((instrument) => storedPicks(instrument, day, day)),
  );
  const wanted = [
    ...new Set([
      ...previous.flat().map((p) => p.symbol),
      ...rows.map((r) => r.symbol),
    ]),
  ];
  const grants = wanted.length ? (await hub.flowLease(wanted)).granted : [];
  const bars = new Map<string, Bar[]>();
  for (let i = 0; i < grants.length; i += 6) {
    await Promise.all(
      grants.slice(i, i + 6).map(async (symbol) => {
        try {
          bars.set(symbol, await storedBars(hub, symbol, day, asOf));
        } catch (error) {
          log.warn("Flow bars unavailable", { symbol, error });
        }
      }),
    );
  }
  const start = sessionStart(day);
  const market = await marketContext(hub, day, now).catch((error) => {
    log.warn("Flow market context unavailable", { error });
    return { nifty: null, bank: null, vix: null };
  });
  // Usual cumulative volume by this minute over the last 20 sessions (relative volume tag).
  const volumeBaselines: Record<string, number> = {};
  for (const [symbol, history] of bars) {
    const baseline = sameTimeVolume(history, start, minutes);
    if (baseline !== null) volumeBaselines[symbol] = baseline;
  }
  for (const [i, instrument] of instruments.entries()) {
    const setups: Record<string, IntradaySetup> = {};
    const sparks: Record<string, number[]> = {};
    for (const row of rows) {
      const history = bars.get(row.symbol);
      if (!history?.length) continue;
      sparks[row.symbol] = history
        .filter((b) => b.time >= start)
        .map((b) => b.close);
      if (asOf - history[history.length - 1].time >= 600_000) continue;
      const setup = buildFlowSetup(
        { symbol: row.symbol, bars: history, sessionStart: start },
        row.side,
        references[row.symbol],
        instrument,
        asOf,
      );
      if (setup) setups[row.symbol] = setup;
    }
    // Futures use underlying cash levels until contract-price execution has independent evidence.
    const board = buildFlowBoard({
      ...base,
      instrument,
      previous: previous[i],
      setups,
      sparks,
      volumeBaselines,
      ...market,
      gate: instrument === "cash" ? FLOW_GATE : null,
    });
    await saveBoard(board);
    await deliverFlowBoard(board, Object.fromEntries(bars));
  }
}

/**
 * Scores every unscored pick whose session is over (today after 15:35, or any earlier day),
 * so a day is scored even when the server wasn't running at 15:35. A pick whose bars are
 * still incomplete stays unscored and is retried; after 10 days it is given up on.
 */
let lastCatchUp = 0;
async function scorePending(hub: HubClient, now: number) {
  if (now - lastCatchUp < 15 * 60_000) return;
  lastCatchUp = now;
  const { day, minutes } = istParts(now);
  const through = minutes >= FLOW_SESSION.recap ? day : day - DAY_MS;
  const pending = await prisma.flowPick.findMany({
    where: { scored: false, day: { gte: new Date(day - 10 * DAY_MS), lte: new Date(through) } },
  });
  for (const row of pending) {
    const pick = JSON.parse(row.record);
    try {
      const outcome = scoreFlowPick(pick, await storedBars(hub, pick.symbol, pick.day, Math.min(now, pick.day + DAY_MS)));
      if (outcome)
        await prisma.flowPick.update({
          where: { id: row.id },
          data: { scored: true, record: JSON.stringify({ ...pick, outcome }) },
        });
    } catch (error) {
      log.warn("Flow pick not scored yet", { id: row.id, error });
    }
  }
  if (minutes >= FLOW_SESSION.recap) {
    await deliverFlowRecap(await storedPicks("cash", day, day), now);
    await pruneBoards(day - 15 * DAY_MS);
  }
}

export function startFlowJob() {
  const hub = hubClient();
  if (!hub || state.flowTimer || process.env.FLOW_BOARD === "off") return;
  const run = () => {
    const now = Date.now();
    state.flowPending ??= tick(hub, now)
      .then(() => scorePending(hub, now))
      .catch((error) => log.warn("Flow update failed", { error }))
      .finally(() => {
        state.flowPending = undefined;
      });
  };
  state.flowTimer = setInterval(run, 60_000);
  state.flowTimer.unref();
  run();
}

export async function liveBoard(
  instrument: FlowInstrument,
  now = Date.now(),
): Promise<FlowBoardResponse> {
  const { day, minutes } = istParts(now);
  const calendar = await calendarSet();
  const open =
    (calendar?.has(day) ?? isWeekday(day)) &&
    minutes >= FLOW_SESSION.open &&
    minutes <= FLOW_SESSION.close;
  const board = await storedBoard(instrument, open ? day : undefined);
  if (!open) return { status: "closed", board, nextOpen: null };
  if (!board)
    return {
      status: "unavailable",
      reason: "Waiting for the hub’s first F&O universe snapshot.",
    };
  const age = Math.max(0, Math.floor((now - board.asOf) / 60_000));
  if (age >= 2)
    return {
      status: "unavailable",
      reason:
        "The last Flow board is " +
        age +
        " minutes old. Waiting for fresh quotes.",
    };
  return { status: "ready", board };
}

const rebuildState = globalThis as typeof globalThis & { flowRebuilds?: RebuildCache };
function rebuilds(hub: HubClient) {
  rebuildState.flowRebuilds ??= new RebuildCache((instrument, day) => rebuildDay(hub, instrument, day));
  return rebuildState.flowRebuilds;
}

async function recordedMinutes(instrument: FlowInstrument, day: number) {
  const records = await prisma.flowMinute.findMany({
    where: { instrument, day: new Date(day) },
    select: { at: true },
    orderBy: { at: "asc" },
  });
  return records.map((r) => r.at.getTime());
}

/** A day the server never recorded, rebuilt from 5-minute bars (cached), or why it can't be. */
async function rebuilt(instrument: FlowInstrument, day: number, now = Date.now()): Promise<RebuiltDay | string> {
  const hub = hubClient();
  if (!hub) return "No recorded board for this day, and no Market Data Hub to rebuild it from.";
  const blocked = rebuildBlocked(day, now);
  if (blocked) return blocked;
  try {
    return await rebuilds(hub).get(instrument, day);
  } catch (error) {
    if (error instanceof RebuildUnavailable) return error.message;
    log.warn("Flow rebuild failed", { day, error });
    return "Couldn't rebuild this day from the Market Data Hub. Try again shortly.";
  }
}

/**
 * The board at or before `at` on `day`. Recorded days replay their exact saved minute boards;
 * any other completed session of the last year is rebuilt from 5-minute bars (flowRebuild.ts).
 */
export async function replayBoard(
  instrument: FlowInstrument,
  day: number,
  at: number,
): Promise<FlowReplayResponse> {
  const minutes = await recordedMinutes(instrument, day);
  if (minutes.length) {
    const board = await storedBoard(instrument, day, at);
    return board
      ? { status: "ready", board, minutes, source: "recorded" }
      : { status: "unavailable", reason: "No recorded board at or before this time." };
  }
  const found = await rebuilt(instrument, day);
  if (typeof found === "string") return { status: "unavailable", reason: found };
  const board = rebuiltBoardAt(found, at);
  return board
    ? { status: "ready", board, minutes: found.minutes, source: "rebuilt", note: found.note }
    : { status: "unavailable", reason: "A rebuilt day starts at 09:20: no board before this time." };
}

export async function setupFor(
  instrument: FlowInstrument,
  symbol: string,
  at?: number,
): Promise<FlowSetupResponse> {
  const hub = hubClient();
  const day = at === undefined ? undefined : istParts(at).day;
  let board = await storedBoard(instrument, day, at);
  // A replayed day without recorded boards: the rebuilt board (cached by the replay view).
  if (!board && at !== undefined && day !== undefined && !(await recordedMinutes(instrument, day)).length) {
    const found = await rebuilt(instrument, day);
    board = typeof found === "string" ? null : rebuiltBoardAt(found, at);
  }
  const row =
    board && [...board.bull, ...board.bear].find((r) => r.symbol === symbol);
  if (!hub || !board || !row?.setup)
    return {
      status: "unavailable",
      reason: "No completed setup for this stock on the selected board.",
    };
  const bars = (await storedBars(hub, symbol, board.day, board.asOf)).filter(
    (b) => b.time >= sessionStart(board.day) && b.time <= row.setup!.asOf,
  );
  return { status: "ready", symbol, bars, setup: row.setup };
}

export async function flowPicks(
  instrument: FlowInstrument,
  from = istParts().day - 365 * DAY_MS,
  to = istParts().day,
): Promise<FlowPicksResponse> {
  const picks = await storedPicks(instrument, from, to);
  return {
    status: "ready",
    picks,
    stats: flowStats(picks),
    gate: instrument === "cash" ? FLOW_GATE : null,
  };
}
