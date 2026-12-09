// Rebuild the Flow board for any stored day and minute from the hub's 5-minute bars, using
// only the pure engine (src/core/flow). Quotes are what the bars knew by that minute: the
// day's open, the high/low of completed bars, the last completed close, and the volume so far.
//
//   npx jiti scripts/research/flow/reconstruct.ts 2026-12-09 11:30 [--json out.json]
//
// Reads HUB_URL / HUB_KEY from .env.local. Read-only: GET requests to the hub only.
import { readFileSync, writeFileSync } from "node:fs";
import { buildFlowBoard } from "../../../src/core/flow/board";
import { buildFlowSetup } from "../../../src/core/flow/structure";
import { avgMoveFromDaily } from "../../../src/core/flow/strength";
import { sameTimeVolume } from "../../../src/core/flow/tags";
import type { FlowQuote, FlowReference, IntradaySetup } from "../../../src/core/flow/types";
import type { Bar } from "../../../src/core/types";

const env = Object.fromEntries(
  readFileSync(".env.local", "utf8")
    .split("\n")
    .filter((line) => /^[A-Z_]+=/.test(line))
    .map((line) => [line.slice(0, line.indexOf("=")), line.slice(line.indexOf("=") + 1).trim()]),
);
const HUB = env.HUB_URL ?? "http://127.0.0.1:8787";
const KEY = env.HUB_KEY;
const DAY_MS = 86_400_000;
const FIVE = 300_000;

async function get<T>(path: string, query: Record<string, string | number>): Promise<T> {
  const url = new URL(path, HUB);
  for (const [k, v] of Object.entries(query)) url.searchParams.set(k, String(v));
  const res = await fetch(url, { headers: { Authorization: `Bearer ${KEY}` } });
  if (!res.ok) throw new Error(`${path} ${res.status} ${await res.text()}`);
  return res.json() as Promise<T>;
}

type Candle = { t: number; o: number; h: number; l: number; c: number; v: number };

export async function reconstruct(dayIso: string, hhmm: string) {
  const day = Date.parse(dayIso + "T00:00:00Z");
  const [hh, mm] = hhmm.split(":").map(Number);
  const asOf = day - 5.5 * 3600_000 + (hh * 60 + mm) * 60_000;
  const sessionStart = day - 5.5 * 3600_000 + 555 * 60_000;

  const universe = await get<{ members: Array<{ symbol: string; industry: string }> }>("/v1/universe/fno", {});
  const symbols = universe.members.map((m) => m.symbol);
  const industry = new Map(universe.members.map((m) => [m.symbol, m.industry]));

  const daily: Record<string, { candles: Candle[] }> = {};
  for (let i = 0; i < symbols.length; i += 300) {
    const part = await get<{ series: Record<string, { candles: Candle[] }> }>("/v1/candles/batch", {
      symbols: symbols.slice(i, i + 300).join(","), tf: "1d", from: day - 380 * DAY_MS, to: day - 1,
    });
    Object.assign(daily, part.series);
  }

  const bars = new Map<string, Bar[]>();
  const queue = [...symbols];
  await Promise.all(Array.from({ length: 8 }, async () => {
    for (let s = queue.shift(); s; s = queue.shift()) {
      try {
        const r = await get<{ candles: Candle[] }>("/v1/candles", { symbol: s, tf: "5m", storedOnly: 1, from: day - 35 * DAY_MS, to: asOf });
        bars.set(s, r.candles.filter((b) => b.t + FIVE <= asOf).map((b) => ({ time: b.t, open: b.o, high: b.h, low: b.l, close: b.c, volume: b.v })));
      } catch { /* no 5m history */ }
    }
  }));

  const references: Record<string, FlowReference> = {};
  const quotes: FlowQuote[] = [];
  for (const symbol of symbols) {
    const d = (daily[symbol]?.candles ?? []).filter((b) => b.t < day).map((b) => ({ ...b }));
    const prev = d.at(-1);
    const today = (bars.get(symbol) ?? []).filter((b) => b.time >= sessionStart);
    if (!prev || !today.length || today[0].time !== sessionStart) continue;
    const avg = avgMoveFromDaily(d);
    const ma = (n: number) => (d.length >= n ? d.slice(-n).reduce((a, b) => a + b.c, 0) / n : null);
    references[symbol] = {
      symbol, sector: industry.get(symbol) || "Unknown", avgMove: avg.avgMove ?? 0, sessions: avg.sessions,
      prevHigh: prev.h, prevLow: prev.l, prevClose: prev.c, ma20: ma(20), ma50: ma(50), ma200: ma(200),
      lotSize: null, turnoverCr: null, events: [],
    };
    quotes.push({
      symbol, t: asOf, open: today[0].open, high: Math.max(...today.map((b) => b.high)), low: Math.min(...today.map((b) => b.low)),
      last: today.at(-1)!.close, prevClose: prev.c, volume: today.reduce((a, b) => a + b.volume, 0),
    });
  }

  const freshness = { quotesAt: asOf, stale: false, missingMinutes: 0 };
  const first = buildFlowBoard({ asOf, instrument: "cash", quotes, references, freshness, gate: null });
  const setups: Record<string, IntradaySetup> = {};
  const sparks: Record<string, number[]> = {};
  const volumeBaselines: Record<string, number> = {};
  for (const row of [...first.bull, ...first.bear]) {
    const history = bars.get(row.symbol) ?? [];
    const setup = buildFlowSetup({ symbol: row.symbol, bars: history, sessionStart }, row.side, references[row.symbol], "cash", asOf);
    if (setup) setups[row.symbol] = setup;
    sparks[row.symbol] = history.filter((b) => b.time >= sessionStart).map((b) => b.close);
    const base = sameTimeVolume(history, sessionStart, hh * 60 + mm);
    if (base !== null) volumeBaselines[row.symbol] = base;
  }
  const board = buildFlowBoard({ asOf, instrument: "cash", quotes, references, setups, sparks, volumeBaselines, freshness, gate: null });
  return { board, quotes: quotes.length, withBars: bars.size };
}

if (process.argv.some((a) => a.endsWith("reconstruct.ts"))) {
  const [dayIso, hhmm] = process.argv.slice(2);
  const out = process.argv.includes("--json") ? process.argv[process.argv.indexOf("--json") + 1] : null;
  reconstruct(dayIso, hhmm).then(({ board, quotes, withBars }) => {
    console.log(`${dayIso} ${hhmm} IST: ${quotes} stocks quoted (${withBars} with 5m bars); mode ${board.mode}`);
    console.log(`breadth up ${board.market.breadth.up} down ${board.market.breadth.down}; one-sided up ${board.market.breadth.oneSidedUp} down ${board.market.breadth.oneSidedDown}`);
    for (const side of ["bull", "bear"] as const) {
      console.log(`\n${side.toUpperCase()}`);
      for (const r of board[side].slice(0, 12)) {
        const a = r.setup?.active, l = r.setup?.ladder;
        const status = r.status.kind === "pick" ? `TOP #${r.status.rank}` : r.status.reasons.map((x) => x.text).join("; ");
        console.log(
          `${r.symbol.padEnd(12)} str ${r.strength.strength.toFixed(2).padStart(5)} p${(r.strength.percentile ?? 0).toFixed(0).padStart(3)} ` +
          `blocks ${r.setup?.blocks.length ?? "-"} ${a ? `${a.state} ${a.bottom}-${a.top} (${a.displacement})` : "no active"} ` +
          `${l ? `Z ${l.z} S1 ${l.s1.toFixed(2)} T ${l.targets.map((t) => `${t.label}@${t.price}`).join(",")} rr ${l.rr1?.toFixed(2)}` : ""} | ${status}`,
        );
      }
    }
    if (out) writeFileSync(out, JSON.stringify(board));
  });
}
