// The seals e2e/seed-ledger.mjs writes: eight trading days of close seals (and
// one final seal) a few weeks before the stub hub's last session, two ideas a
// day on stub stocks with levels from their own bars — a buy at the close and
// a buy-stop — plus the default book. Deterministic: the stub's bars are fixed.

import { DEFAULT_PLAN_SETTINGS } from "@/core/plan/builder";
import { SEAL_ENGINE, chainEntry, type SealKind, type SealedIdea, type SealedPlan } from "@/core/plan/seal";
import { istTime } from "@/core/plan/sealSchedule";
import { makeStamp } from "@/core/repro/stamp";
import { appendSeal, countSeals } from "@/server/providers/planLedger";

const HUB = process.env.HUB_URL ?? "http://127.0.0.1:8797";
const KEY = process.env.HUB_KEY ?? "mdh_e2e";
const SYMBOLS = ["INFY", "TCS", "ITC", "SBIN"];
const DAY = 86_400_000;

type Bar = { t: number; o: number; h: number; l: number; c: number };

async function get<T>(pathAndQuery: string): Promise<T> {
  // The stub hub may still be starting.
  for (let attempt = 0; ; attempt += 1) {
    try {
      const response = await fetch(`${HUB}${pathAndQuery}`, { headers: { authorization: `Bearer ${KEY}` } });
      if (!response.ok) throw new Error(`${pathAndQuery}: ${response.status}`);
      return (await response.json()) as T;
    } catch (error) {
      if (attempt >= 30) throw error;
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
  }
}

const tick = (price: number) => Math.round(price * 20) / 20;

async function main() {
  if (countSeals() > 0) return;
  const from = Date.now() - 200 * DAY;
  const bars = new Map<string, Bar[]>();
  for (const symbol of SYMBOLS) bars.set(symbol, (await get<{ candles: Bar[] }>(`/v1/candles?symbol=${symbol}&tf=1d&from=${from}`)).candles);
  const { lots } = await get<{ lots: Record<string, number> }>("/v1/lots");
  const sessions = bars.get(SYMBOLS[0])!.map((bar) => bar.t);
  const days = [30, 26, 22, 18, 14, 10, 6, 2].map((back) => sessions[sessions.length - back]);

  let head: ReturnType<typeof chainEntry> | null = null;
  const seal = (day: number, kind: SealKind, i: number) => {
    const ideaFor = (symbol: string, rank: number, buyStop: boolean): SealedIdea => {
      const bar = bars.get(symbol)!.find((one) => one.t === day)!;
      // A close seal records the 3:15 PM price: a little off the day's close.
      const seen = kind === "close" ? tick(bar.c * 0.998) : bar.c;
      const entry = buyStop ? tick(bar.h * 1.002) : seen;
      const stop = tick(entry * (buyStop ? 0.96 : 0.97));
      return {
        rank,
        symbol,
        screenId: buyStop ? "swing-nr7" : "swing-ema-pullback",
        entry: { kind: buyStop ? "buy-stop" : "close", price: entry },
        stop,
        target: buyStop ? null : tick(entry + 2 * (entry - stop)),
        exitRule: buyStop ? "time" : "stop-target",
        holdSessions: 10,
        expectedR: buyStop ? 0.12 : 0.21,
        sampleN: 400,
        recentR: 0.1,
        recentN: 60,
        lot: lots[symbol] ?? 100,
        close: seen,
        score: 60 - rank,
        alsoMatched: [],
      };
    };
    const ideas = [ideaFor(SYMBOLS[i % SYMBOLS.length], 1, false), ideaFor(SYMBOLS[(i + 1) % SYMBOLS.length], 2, true)];
    const plan: SealedPlan = {
      day,
      kind,
      live: kind === "close",
      eodDate: kind === "close" ? day - DAY : day,
      state: "up",
      eligible: ["swing-ema-pullback", "swing-nr7"],
      ideas,
      invalid: [],
      skipped: { banned: [], noLot: [] },
      demoted: [],
      heldBack: [],
      reference: { settings: DEFAULT_PLAN_SETTINGS, take: [{ symbol: ideas[0].symbol, lots: 1, qty: ideas[0].lot, risk: ideas[0].lot * (ideas[0].entry.price - ideas[0].stop), notional: ideas[0].lot * ideas[0].entry.price }], tooBig: [] },
    };
    const sealedAt = istTime(day, kind === "close" ? 15 * 60 + 20 : 19 * 60 + 30);
    const stamp = makeStamp({ kind: "plan", code: { commit: "e2e-seed", engine: SEAL_ENGINE }, data: { hash: "e2e", parts: {}, symbols: SYMBOLS, benchmark: "NIFTY", from: null, to: day, sessions: 1, bars: 1, membership: null, hub: null }, params: { seed: "e2e", day, kind }, result: plan, createdAt: sealedAt });
    const record = appendSeal(day, kind, (current) => chainEntry(current, { day, kind, sealedAt, plan, stamp }));
    if (record) head = record;
  };
  days.forEach((day, i) => {
    seal(day, "close", i);
    if (i === 2) seal(day, "final", i);
  });
  console.log(`e2e: seeded ${countSeals()} seals (newest #${head ? (head as { seq: number }).seq : "?"})`);
}

await main();
