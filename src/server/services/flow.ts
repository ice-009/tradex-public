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
  referencesFor,
  sessionStart,
  storedBars,
  universeQuotes,
} from "./flowData";
import { deliverFlowBoard } from "./flowAlerts";
import { saveBoard, storedBoard, storedPicks } from "./flowRecord";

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
  if (minutes >= FLOW_SESSION.recap) {
    const pending = await prisma.flowPick.findMany({
      where: { day: new Date(day), scored: false },
    });
    for (const row of pending) {
      const pick = JSON.parse(row.record);
      const outcome = scoreFlowPick(
        pick,
        await storedBars(hub, pick.symbol, day, now),
      );
      if (outcome)
        await prisma.flowPick.update({
          where: { id: row.id },
          data: { scored: true, record: JSON.stringify({ ...pick, outcome }) },
        });
    }
    return;
  }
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
      gate: instrument === "cash" ? FLOW_GATE : null,
    });
    await saveBoard(board);
    await deliverFlowBoard(board);
  }
}

export function startFlowJob() {
  const hub = hubClient();
  if (!hub || state.flowTimer || process.env.FLOW_BOARD === "off") return;
  const run = () => {
    state.flowPending ??= tick(hub, Date.now())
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

export async function replayBoard(
  instrument: FlowInstrument,
  day: number,
  at: number,
): Promise<FlowReplayResponse> {
  const records = await prisma.flowMinute.findMany({
    where: { instrument, day: new Date(day) },
    select: { at: true },
    orderBy: { at: "asc" },
  });
  const minutes = records.map((r) => r.at.getTime());
  const board = await storedBoard(instrument, day, at);
  return board
    ? { status: "ready", board, minutes }
    : {
        status: "unavailable",
        reason: "No recorded board at or before this time.",
      };
}

export async function setupFor(
  instrument: FlowInstrument,
  symbol: string,
  at?: number,
): Promise<FlowSetupResponse> {
  const hub = hubClient();
  const board = await storedBoard(
    instrument,
    at === undefined ? undefined : istParts(at).day,
    at,
  );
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
