import "server-only";
import { avgMoveFromDaily } from "@/core/flow/strength";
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
    stale:
      snapshot.stale ||
      now - snapshot.asOf > 120_000 ||
      snapshot.asOf > now ||
      quotes.length !== snapshot.quotes.length,
  };
}

let referenceCache: {
  day: number;
  symbols: string;
  until: number;
  data: Record<string, FlowReference>;
} | null = null;
export async function referencesFor(
  hub: HubClient,
  symbols: string[],
  day: number,
) {
  const key = [...symbols].sort().join(",");
  if (
    referenceCache?.day === day &&
    referenceCache.symbols === key &&
    referenceCache.until > Date.now()
  )
    return referenceCache.data;
  const [series, universe, ban, calendar, actions, lots] = await Promise.all([
    hub.candlesBatch(symbols, "1d", day - 380 * DAY_MS, day - 1),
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
  const industries = new Map(universe.map((row) => [row.symbol, row.industry]));
  const data: Record<string, FlowReference> = {};
  for (const symbol of symbols) {
    const bars = (series.series[symbol]?.candles ?? [])
      .filter((b) => b.t < day)
      .map((b) => ({ ...b, dp: b.dp ?? undefined }));
    const prev = bars.at(-1);
    if (!prev) continue;
    const avg = avgMoveFromDaily(bars);
    const ma = (n: number) =>
      bars.length >= n
        ? bars.slice(-n).reduce((sum, b) => sum + b.c, 0) / n
        : null;
    const events: FlowEvent[] = [];
    if (ban?.tradeDate === iso(day) && ban.symbols.includes(symbol))
      events.push({ kind: "fo_ban", note: "F&O ban" });
    if (actions?.actions.some((a) => a.symbol === symbol && a.exDay === day))
      events.push({ kind: "ex_date", note: "Corporate action today" });
    for (const event of results?.events ?? [])
      if (event.symbol === symbol)
        events.push({
          kind: event.date === iso(day) ? "results_today" : "results_next",
          note: "Results " + event.date,
        });
    data[symbol] = {
      symbol,
      sector: industries.get(symbol) || "Unknown",
      avgMove: avg.avgMove ?? 0,
      sessions: avg.sessions,
      prevHigh: prev.h,
      prevLow: prev.l,
      prevClose: prev.c,
      ma20: ma(20),
      ma50: ma(50),
      ma200: ma(200),
      lotSize: lots?.lots[symbol] ?? null,
      turnoverCr:
        bars.length >= 20
          ? median(bars.slice(-20).map((b) => (b.v * b.c) / 1e7))
          : null,
      events,
    };
  }
  referenceCache = { day, symbols: key, until: Date.now() + 15 * 60_000, data };
  return data;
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
