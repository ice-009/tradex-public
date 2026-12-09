import "server-only";
import { gunzipSync, gzipSync } from "node:zlib";
import { avgMoveFromDaily } from "@/core/flow/strength";
import { FLOW_GATE } from "@/core/flow/gate";
import { replayFlowBoards } from "@/core/flow/replay";
import { FLOW_SESSION, type FlowBoard, type FlowInstrument, type FlowReference } from "@/core/flow/types";
import { DAY_MS, istParts } from "@/core/market/session";
import type { Bar } from "@/core/types";
import type { HubClient } from "@/server/providers/hub";
import { banHistory, calendarBetween, lotHistory, renames } from "@/server/providers/referenceHistory";
import { getUniverse } from "@/server/providers/universe";
import { log } from "@/server/log";
import { referenceFrom, sessionStart, storedBars } from "./flowData";

// Replay of a day the server never recorded (issue #133; docs/flow-board.md "Replay").
//
// Recorded days (FlowMinute, kept 15 days) replay their exact saved boards. Any other completed
// session of the last year is REBUILT here: the hub's stored 5-minute bars and the day's
// point-in-time reference data go through the pure replay (src/core/flow/replay.ts), which builds a
// board at every completed 5-minute boundary (09:20 … 15:15) from only what had happened by then.
// A board never sees a later bar, so stepping a rebuilt day has no look-ahead.
//
// Point in time, as far as the hub's HTTP API allows:
//   F&O list        GET /v1/fo/members (that day's F&O bhavcopy). Unknown → today's list, said in the note.
//   Daily references /v1/candles/batch 1d, bars before the day (the series the live job reads).
//   F&O ban         GET /v1/fo/ban/history (stored since the hub started keeping it); earlier → unknown.
//   Results, ex-dates GET /v1/results-calendar and /v1/corporate-actions for the day (live rules),
//                   joined across ticker changes (/v1/symbols/changes).
//   Lot sizes       GET /v1/lots/history at the day.
//   NIFTY           stored 5-minute bars only (storedOnly, never the broker); none → the tag is unknown.
// Gaps: sectors are today's classification, ASM/GSM is unknown (as live), BANKNIFTY and VIX are
// not rebuilt, and every stock is assumed granted on the socket lease.
//
// A rebuilt day is a few seconds of CPU and ~200 hub requests, so it is cached in memory: the
// last REBUILD_CACHE_DAYS (instrument, day) pairs, each board gzipped (~2 MB a day). Nothing is
// written to disk, and rebuilt picks never enter the forward record (FlowPick).

export const REBUILD_CACHE_DAYS = 4;
/** How far back a day can be rebuilt (the hub keeps about a year of 5-minute bars). */
export const REBUILD_MAX_AGE_DAYS = 366;
const FIVE_MIN = 300_000;
const iso = (day: number) => new Date(day).toISOString().slice(0, 10);

/** A day that cannot be rebuilt, with the reason to show. */
export class RebuildUnavailable extends Error {}

export interface RebuiltDay {
  instrument: FlowInstrument;
  day: number;
  /** Board times, ascending (completed 5-minute boundaries). */
  minutes: number[];
  /** The gzipped board for each minute. */
  boards: Buffer[];
  /** What the rebuild knew and didn't (shown under the board). */
  note: string;
}

/** Why `day` cannot be rebuilt at `now` (null when it can): only completed sessions of the last year. */
export function rebuildBlocked(day: number, now: number): string | null {
  const { day: today, minutes } = istParts(now);
  if (day > today || (day === today && minutes < FLOW_SESSION.recap))
    return "The session isn't over yet: a day is rebuilt from 5-minute bars once it has closed.";
  if (day < today - REBUILD_MAX_AGE_DAYS * DAY_MS) return "Replay reaches back one year, as far as the hub keeps 5-minute bars.";
  return null;
}

/** Index of the last minute at or before `at` (−1 when `at` is before the first). */
export function minuteIndexAt(minutes: readonly number[], at: number): number {
  let index = -1;
  for (let i = 0; i < minutes.length && minutes[i] <= at; i++) index = i;
  return index;
}

/** The rebuilt board at or before `at`, or null before the first boundary. */
export function rebuiltBoardAt(rebuilt: RebuiltDay, at: number): FlowBoard | null {
  const index = minuteIndexAt(rebuilt.minutes, at);
  return index < 0 ? null : (JSON.parse(gunzipSync(rebuilt.boards[index]).toString()) as FlowBoard);
}

/**
 * A bounded cache of rebuilt days: least recently used out first, one build at a time per
 * (instrument, day) however many requests ask for it, and failures not kept (the next request
 * tries again).
 */
export class RebuildCache {
  readonly #days = new Map<string, RebuiltDay>();
  readonly #pending = new Map<string, Promise<RebuiltDay>>();
  constructor(
    private readonly build: (instrument: FlowInstrument, day: number) => Promise<RebuiltDay>,
    private readonly max = REBUILD_CACHE_DAYS,
  ) {}

  get size() {
    return this.#days.size;
  }

  has(instrument: FlowInstrument, day: number) {
    return this.#days.has(instrument + ":" + day);
  }

  get(instrument: FlowInstrument, day: number): Promise<RebuiltDay> {
    const key = instrument + ":" + day;
    const hit = this.#days.get(key);
    if (hit) {
      this.#days.delete(key);
      this.#days.set(key, hit);
      return Promise.resolve(hit);
    }
    let pending = this.#pending.get(key);
    if (!pending) {
      pending = this.build(instrument, day)
        .then((rebuilt) => {
          this.#days.set(key, rebuilt);
          while (this.#days.size > this.max) this.#days.delete(this.#days.keys().next().value!);
          return rebuilt;
        })
        .finally(() => this.#pending.delete(key));
      this.#pending.set(key, pending);
    }
    return pending;
  }
}

/** The lot in force on `day` from a stock's change points (oldest first). */
export function lotOn(changes: ReadonlyArray<{ day: number; lot: number }> | undefined, day: number): number | null {
  let lot: number | null = null;
  for (const change of changes ?? []) if (change.day <= day) lot = change.lot;
  return lot;
}

/**
 * Facts name a stock as it was called that day; the F&O list and candles use today's ticker.
 * Adds, for every old name in `symbols`, the names it was later changed to.
 */
export function withLaterNames(symbols: Iterable<string>, changes: ReadonlyArray<{ oldSymbol: string; newSymbol: string }>): string[] {
  const out = new Set(symbols);
  for (let grew = true; grew; ) {
    grew = false;
    for (const change of changes)
      if (out.has(change.oldSymbol) && !out.has(change.newSymbol)) {
        out.add(change.newSymbol);
        grew = true;
      }
  }
  return [...out];
}

/** Rebuild one day's boards from the hub (see the header). */
export async function rebuildDay(hub: HubClient, instrument: FlowInstrument, day: number): Promise<RebuiltDay> {
  const start = sessionStart(day);
  const end = start + (FLOW_SESSION.close - FLOW_SESSION.open) * 60_000;
  const [members, calendar, bans, lots, changes, actions, universe] = await Promise.all([
    hub.foMembers(day, day).catch(() => null),
    calendarBetween(day, day + 12 * DAY_MS),
    banHistory(),
    lotHistory(),
    renames(),
    hub.corporateActions(day, day).catch(() => null),
    getUniverse("fno"),
  ]);
  if (calendar && !calendar.includes(day)) throw new RebuildUnavailable(`${iso(day)} was not an NSE trading day.`);
  const gaps: string[] = [];
  let symbols = members?.days.find((entry) => entry.day === day)?.symbols ?? null;
  if (!symbols?.length) {
    symbols = universe.map((row) => row.symbol);
    gaps.push("that day's F&O list isn't stored, so today's list was used");
  }
  const next = calendar?.find((d) => d > day);
  const results = next ? await hub.resultsCalendar(iso(day), iso(next)).catch(() => null) : null;
  if (!results) gaps.push("results dates unknown");
  if (!actions) gaps.push("ex-dates unknown");
  const banned = bans?.knownFrom != null && day >= bans.knownFrom ? (bans.byDay.get(day) ?? null) : null;
  if (!banned) gaps.push("F&O ban list not stored for this day");
  const renamed = changes ?? [];
  const facts = {
    banned: banned && withLaterNames(banned, renamed),
    exDates: withLaterNames((actions?.actions ?? []).filter((a) => a.exDay === day).map((a) => a.symbol), renamed),
    results: (results?.events ?? []).flatMap((event) =>
      withLaterNames([event.symbol], renamed).map((symbol) => ({ symbol, date: event.date })),
    ),
  };
  const industries = new Map(universe.map((row) => [row.symbol, row.industry]));
  const daily = await hub.candlesBatch([...symbols, "NIFTY"], "1d", day - 380 * DAY_MS, day - 1);
  const references: Record<string, FlowReference> = {};
  for (const symbol of symbols) {
    const reference = referenceFrom(symbol, daily.series[symbol]?.candles ?? [], day, {
      ...facts,
      sector: industries.get(symbol) || "Unknown",
      lotSize: lotOn(lots?.changes.get(symbol), day),
    });
    if (reference) references[symbol] = reference;
  }
  const bars: Record<string, Bar[]> = {};
  let covered = 0;
  for (let i = 0; i < symbols.length; i += 6) {
    await Promise.all(
      symbols.slice(i, i + 6).map(async (symbol) => {
        try {
          const history = await storedBars(hub, symbol, day, end);
          if (history.some((b) => b.time === start)) covered += 1;
          bars[symbol] = history;
        } catch (error) {
          log.warn("Flow rebuild: bars unavailable", { symbol, error });
        }
      }),
    );
  }
  if (!covered) throw new RebuildUnavailable(`The hub has no 5-minute bars for ${iso(day)}.`);
  if (covered < symbols.length) gaps.push(`${covered} of ${symbols.length} F&O stocks had 5-minute bars`);
  const niftyBars = await storedBars(hub, "NIFTY", day, end).catch(() => []);
  const niftyAvg = avgMoveFromDaily((daily.series.NIFTY?.candles ?? []).filter((b) => b.t < day).map((b) => ({ ...b, dp: b.dp ?? undefined }))).avgMove;
  const nifty = niftyBars.some((b) => b.time >= start) ? { bars: niftyBars, barMs: FIVE_MIN, avgMove: niftyAvg } : null;
  if (!nifty) gaps.push("NIFTY unknown (no stored 5-minute bars)");
  const minutes: number[] = [];
  const boards: Buffer[] = [];
  for (const board of replayFlowBoards({ day, instrument, bars, references, nifty, gate: instrument === "cash" ? FLOW_GATE : null })) {
    minutes.push(board.asOf);
    boards.push(gzipSync(JSON.stringify(board)));
    // A session is a few seconds of CPU: let other requests and the live job run between boards.
    await new Promise((resolve) => setImmediate(resolve));
  }
  const note =
    "Rebuilt from 5-minute bars: a board every 5 minutes, not every minute; all stocks assumed on the live socket; " +
    "BANKNIFTY and VIX not rebuilt; sectors are today's" +
    (gaps.length ? "; " + gaps.join("; ") : "") +
    ".";
  return { instrument, day, minutes, boards, note };
}
