import "server-only";
import { avgMoveFromDaily, flowStrength } from "@/core/flow/strength";
import type { FlowQuote, FlowReference, FlowEvent } from "@/core/flow/types";
import { DAY_MS, IST_OFFSET_MS, istParts } from "@/core/market/session";
import { median } from "@/core/value/stats";
import type { Bar } from "@/core/types";
import type { HubClient, HubCandles } from "@/server/providers/hub";
import { getUniverse } from "@/server/providers/universe";

export const sessionStart = (day: number) => day - IST_OFFSET_MS + 555 * 60_000;
const iso = (day: number) => new Date(day).toISOString().slice(0, 10);

export async function universeQuotes(hub: HubClient, now: number) {
  const snapshot = await hub.get<{
    asOf: number;
    stale: boolean;
    quotes: Array<{
      symbol: string;
      t: number;
      o: number;
      h: number;
      l: number;
      c: number;
      pc: number;
      v: number;
    }>;
  }>("/v1/quotes", { set: "fo" }, { retries: 0 });
  const quotes: FlowQuote[] = snapshot.quotes
    .filter(
      (q) =>
        q.t <= now &&
        now - q.t <= 120_000 &&
        istParts(q.t).day === istParts(now).day &&
        q.o > 0 &&
        q.l > 0 &&
        q.h >= Math.max(q.o, q.c) &&
        q.l <= Math.min(q.o, q.c) &&
        q.c > 0,
    )
    .map((q) => ({
      symbol: q.symbol,
      t: q.t,
      open: q.o,
      high: q.h,
      low: q.l,
      last: q.c,
      prevClose: q.pc,
      volume: q.v,
    }));
  return {
    asOf: snapshot.asOf,
    quotes,
    // Whole-board staleness is the hub's call (under 90% of the universe fresh) or an old
    // snapshot. One stock with an old quote is simply left out above; it must not mark
    // every row stale (rows also check their own quote's age).
    stale:
      snapshot.stale ||
      now - snapshot.asOf > 120_000 ||
      snapshot.asOf > now ||
      quotes.length < 0.9 * snapshot.quotes.length,
  };
}

// References are fixed for the day, so they are cached per day and built only for symbols
// not seen yet (the universe snapshot drops and re-adds stale quotes minute to minute; keying
// the cache on the exact symbol set used to re-download ~210 stocks' daily history each minute).
type DayShared = Awaited<ReturnType<typeof dayShared>>;
let referenceCache: {
  day: number;
  data: Record<string, FlowReference>;
  tried: Set<string>;
  shared: Promise<DayShared>;
} | null = null;

async function dayShared(hub: HubClient, day: number) {
  const [universe, ban, calendar, actions, lots] = await Promise.all([
    getUniverse("fno"),
    hub.foBan().catch(() => null),
    hub.calendar(iso(day), iso(day + 12 * DAY_MS)).catch(() => null),
    hub.corporateActions(day, day).catch(() => null),
    hub.lots().catch(() => null),
  ]);
  const next = calendar?.tradingDays.find((date) => date > iso(day));
  const results = next
    ? await hub.resultsCalendar(iso(day), next).catch(() => null)
    : null;
  return { universe, ban, actions, lots, results };
}

/** The day's facts a stock's reference is built from, besides its daily bars. */
export interface ReferenceFacts {
  sector: string;
  /** The day's F&O ban list; null = not known. */
  banned: readonly string[] | null;
  /** Stocks with an ex-date (any corporate action) on the day. */
  exDates: readonly string[];
  /** Results dates (YYYY-MM-DD) from the day up to the next session. */
  results: ReadonlyArray<{ symbol: string; date: string }>;
  lotSize: number | null;
}

/**
 * One stock's pre-open reference for `day` from its daily bars (any span; only bars before the
 * day are used) and the day's facts. Null without a previous session. Shared by the live job
 * and the replay rebuild, so both rank on the same numbers.
 */
export function referenceFrom(
  symbol: string,
  candles: ReadonlyArray<{ t: number; o: number; h: number; l: number; c: number; v: number; dp?: number | null }>,
  day: number,
  facts: ReferenceFacts,
): FlowReference | null {
  const bars = candles
    .filter((b) => b.t < day)
    .map((b) => ({ ...b, dp: b.dp ?? undefined }));
  const prev = bars.at(-1);
  if (!prev) return null;
  const avg = avgMoveFromDaily(bars);
  const ma = (n: number) =>
    bars.length >= n
      ? bars.slice(-n).reduce((sum, b) => sum + b.c, 0) / n
      : null;
  const events: FlowEvent[] = [];
  if (facts.banned?.includes(symbol))
    events.push({ kind: "fo_ban", note: "F&O ban" });
  if (facts.exDates.includes(symbol))
    events.push({ kind: "ex_date", note: "Corporate action today" });
  for (const event of facts.results)
    if (event.symbol === symbol)
      events.push({
        kind: event.date === iso(day) ? "results_today" : "results_next",
        note: "Results " + event.date,
      });
  return {
    symbol,
    sector: facts.sector,
    avgMove: avg.avgMove ?? 0,
    sessions: avg.sessions,
    prevHigh: prev.h,
    prevLow: prev.l,
    prevClose: prev.c,
    ma20: ma(20),
    ma50: ma(50),
    ma200: ma(200),
    lotSize: facts.lotSize,
    turnoverCr:
      bars.length >= 20
        ? median(bars.slice(-20).map((b) => (b.v * b.c) / 1e7))
        : null,
    events,
  };
}

export async function referencesFor(
  hub: HubClient,
  symbols: string[],
  day: number,
) {
  if (referenceCache?.day !== day)
    referenceCache = { day, data: {}, tried: new Set(), shared: dayShared(hub, day) };
  const cache = referenceCache;
  const need = [...new Set(symbols)].filter((symbol) => !cache.tried.has(symbol));
  if (!need.length) return cache.data;
  let shared: DayShared;
  try {
    shared = await cache.shared;
  } catch (error) {
    // Don't cache a failed day-level read: try again next minute.
    referenceCache = null;
    throw error;
  }
  const { universe, ban, actions, lots, results } = shared;
  const series = await hub.candlesBatch(need, "1d", day - 380 * DAY_MS, day - 1);
  const industries = new Map(universe.map((row) => [row.symbol, row.industry]));
  for (const symbol of need) {
    cache.tried.add(symbol);
    const reference = referenceFrom(symbol, series.series[symbol]?.candles ?? [], day, {
      sector: industries.get(symbol) || "Unknown",
      banned: ban?.tradeDate === iso(day) ? ban.symbols : null,
      exDates: actions?.actions.filter((a) => a.exDay === day).map((a) => a.symbol) ?? [],
      results: (results?.events ?? []).map((event) => ({ symbol: event.symbol, date: event.date })),
      lotSize: lots?.lots[symbol] ?? null,
    });
    if (reference) cache.data[symbol] = reference;
  }
  return cache.data;
}

/** NIFTY and BANKNIFTY strength on the same scale as the stocks, plus India VIX, for the market strip and "NIFTY agrees". */
let indexMoves: { day: number; avg: Record<string, number | null> } | null = null;
export async function marketContext(hub: HubClient, day: number, now: number) {
  if (indexMoves?.day !== day) {
    const series = await hub.candlesBatch(["NIFTY", "BANKNIFTY"], "1d", day - 120 * DAY_MS, day - 1);
    const avg: Record<string, number | null> = {};
    for (const symbol of ["NIFTY", "BANKNIFTY"]) {
      const bars = (series.series[symbol]?.candles ?? []).filter((b) => b.t < day).map((b) => ({ ...b, dp: b.dp ?? undefined }));
      avg[symbol] = avgMoveFromDaily(bars).avgMove;
    }
    indexMoves = { day, avg };
  }
  const { quotes } = await hub.quotes(["NIFTY", "BANKNIFTY", "INDIAVIX"]);
  const fresh = (symbol: string) => quotes.find((q) => q.symbol === symbol && !q.stale && istParts(q.ts).day === day && q.ts <= now + 60_000);
  const strength = (symbol: string) => {
    const q = fresh(symbol);
    if (!q || !(q.open > 0)) return null;
    const quote = { symbol, t: q.ts, open: q.open, high: q.high, low: q.low, last: q.ltp, prevClose: q.prevClose, volume: q.volume };
    return flowStrength(quote, indexMoves?.avg[symbol] ?? null);
  };
  return { nifty: strength("NIFTY"), bank: strength("BANKNIFTY"), vix: fresh("INDIAVIX")?.ltp ?? null };
}

export async function storedBars(
  hub: HubClient,
  symbol: string,
  day: number,
  asOf: number,
): Promise<Bar[]> {
  const response = await hub.get<HubCandles>(
    "/v1/candles",
    { symbol, tf: "5m", from: day - 35 * DAY_MS, to: asOf, storedOnly: 1 },
    { retries: 0 },
  );
  return response.candles
    .filter((b) => b.t + 300_000 <= asOf)
    .map((b) => ({
      time: b.t,
      open: b.o,
      high: b.h,
      low: b.l,
      close: b.c,
      volume: b.v,
    }));
}
