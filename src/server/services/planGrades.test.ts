import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { DAY_MS } from "@/core/market/session";
import type { EvidenceBucket, ScreenEvidence } from "@/core/plan/evidence";
import { chainEntry, sealablePlan } from "@/core/plan/seal";
import { istTime } from "@/core/plan/sealSchedule";
import { makeStamp } from "@/core/repro/stamp";
import type { ScreenerRow } from "@/core/screener/screens";
import type { DailyBar } from "@/core/types";

// The grades service end to end on a throwaway ledger, with the store, the
// split/bonus factors and the evidence faked: seals are graded on the stored
// bars, a split after the seal doesn't change a grade, and the Time Machine
// reads neither a seal made after the day's close nor a bar after the day.

const dir = mkdtempSync(path.join(tmpdir(), "tradex-plan-grades-"));
const MON = Date.UTC(2026, 10, 2);
const day = (i: number) => MON + i * DAY_MS;

let bars: Record<string, DailyBar[]> = {};
const scales = new Map<string, number>();
vi.mock("@/server/providers/dailyStore", () => ({ screenerStore: { getBars: (symbol: string) => bars[symbol] ?? [], hasData: async () => true } }));
vi.mock("@/server/providers/asOf", () => ({
  priceScales: async (_day: number, symbols: string[]) => new Map(symbols.map((symbol) => [symbol, { known: true, value: scales.get(symbol) ?? 1, asOf: _day, source: "test" }])),
}));
const bucket: EvidenceBucket = { n: 500, days: 300, mean: 0.2, t: 4, first: { n: 300, mean: 0.2 }, last: { n: 200, mean: 0.2 }, splitDate: 0, recent: { n: 100, mean: 0.1 }, costR: 0.05, sd: 1.2, dayCorr: 0.2, score: null, eligible: true };
const EVIDENCE: Record<string, ScreenEvidence> = { "swing-ema-pullback": { screenId: "swing-ema-pullback", all: bucket, up: bucket, down: bucket, verdict: "any" } };
vi.mock("./evidence", () => ({ strategyEvidence: async () => ({ status: "ready", table: { screens: EVIDENCE, lastState: "up" } }) }));

let service: typeof import("./planGrades");
let store: typeof import("@/server/providers/planLedger");

beforeAll(async () => {
  process.env.MARKET_DB_PATH = path.join(dir, "market.db");
  service = await import("./planGrades");
  store = await import("@/server/providers/planLedger");
});

afterAll(() => {
  (globalThis as { marketDb?: { close(): void } }).marketDb?.close();
  rmSync(dir, { recursive: true, force: true });
});

const row = (symbol: string, entry: number, stop: number, target: number) =>
  ({ symbol, name: symbol, industry: "", date: 0, live: true, close: entry, changePct: 1, volRatio: 2, deliveryPct: null, rsi14: 60, rsRank: 80, score: 50, tags: [], plan: { entry, stop, target, exit: "" } }) as unknown as ScreenerRow;

function seal(dayIndex: number, kind: "close" | "final", rows: ScreenerRow[], sealedAt = istTime(day(dayIndex), 15 * 60 + 20)) {
  const plan = sealablePlan({ day: day(dayIndex), kind, live: kind === "close", eodDate: day(dayIndex - 1), results: { "swing-ema-pullback": rows }, evidence: EVIDENCE, state: "up", banned: new Set(), lots: { AAA: 100, BBB: 100 } });
  const stamp = makeStamp({ kind: "plan", code: { commit: "test", engine: "seal/2" }, data: { hash: "d", parts: {}, symbols: [], benchmark: "NIFTY", from: null, to: day(dayIndex), sessions: 1, bars: 1, membership: null, hub: null }, params: {}, result: plan, createdAt: sealedAt });
  store.appendSeal(day(dayIndex), kind, (head) => chainEntry(head, { day: day(dayIndex), kind, sealedAt, plan, stamp }));
}

const flat = (i: number, price: number): DailyBar => ({ t: day(i), o: price, h: price + 0.5, l: price - 0.5, c: price, v: 1000 });

describe("plan grades service", () => {
  it("grades the ledger on the stored bars, in the seal day's price units, and never past the day in the Time Machine", async () => {
    // Monday: AAA bought at 100 (stop 95, target 110); it hits the target on Wednesday.
    seal(0, "close", [row("AAA", 100, 95, 110)]);
    seal(0, "final", [row("AAA", 100, 95, 110)], istTime(day(0), 19 * 60 + 30));
    // Tuesday: BBB at 200 (stop 190); sealed at 3:20 PM.
    seal(1, "close", [row("BBB", 200, 190, 220)]);
    // RELIANCE-style 1:1 bonus after the seals: today's bars are half the price. The factor brings them back.
    bars = {
      AAA: [flat(0, 50), flat(1, 51), { t: day(2), o: 51, h: 56, l: 50.5, c: 55.5, v: 1000 }, flat(3, 55)],
      BBB: [flat(1, 100), flat(2, 99), { t: day(3), o: 97, h: 97.5, l: 94, c: 94.5, v: 1000 }],
    };
    scales.set("AAA", 2).set("BBB", 2);

    const live = await service.planGrades(null, istTime(day(4), 12 * 60));
    if (live.status !== "ready") throw new Error(live.status);
    expect(live.seals).toBe(3);
    const aaa = live.recent.find((idea) => idea.symbol === "AAA")!;
    expect(aaa).toMatchObject({ kind: "close", counted: true });
    expect(aaa.grade).toMatchObject({ status: "closed", exit: "target", entryPrice: 100, exitPrice: 110, exitDay: day(2) });
    expect(live.recent.find((idea) => idea.symbol === "BBB")!.grade).toMatchObject({ status: "closed", exit: "stop", exitPrice: 190, exitDay: day(3) });
    // The final seal of Monday is graded but not counted twice.
    expect(live.summary).toMatchObject({ ideas: 2, closed: 2 });
    expect(live.byKind.final.ideas).toBe(1);
    expect(live.drift["swing-ema-pullback"]).toMatchObject({ verdict: "too-few", days: 2, trades: 2 });

    // As of Monday's close: Monday's 3:20 PM seal only (its 7:30 PM final seal and Tuesday's are from after it).
    const monday = await service.planGrades({ day: day(0), requested: day(0), snapped: false, note: null }, istTime(day(4), 12 * 60));
    if (monday.status !== "ready") throw new Error(monday.status);
    expect(monday.seals).toBe(1);
    expect(monday.recent.map((idea) => [idea.symbol, idea.grade.status])).toEqual([["AAA", "open"]]);
    // As of Tuesday: bars up to Tuesday, nothing closed yet.
    const tuesday = await service.planGrades({ day: day(1), requested: day(1), snapped: false, note: null }, istTime(day(4), 12 * 60));
    if (tuesday.status !== "ready") throw new Error(tuesday.status);
    expect(tuesday.seals).toBe(3);
    expect(tuesday.through).toBe(day(1));
    expect(tuesday.recent.find((idea) => idea.symbol === "AAA")!.grade.status).toBe("open");
    expect(tuesday.recent.find((idea) => idea.symbol === "BBB")!.grade.status).toBe("open");
    expect(tuesday.drift["swing-ema-pullback"].verdict).toBe("no-trades");
    // A different future after Tuesday changes nothing as of Tuesday.
    bars = { AAA: [...bars.AAA.slice(0, 2), flat(2, 10), flat(3, 5)], BBB: [bars.BBB[0], flat(2, 500)] };
    (globalThis as { planGrades?: Map<string, unknown> }).planGrades?.clear();
    const again = await service.planGrades({ day: day(1), requested: day(1), snapped: false, note: null }, istTime(day(4), 12 * 60));
    expect(again).toEqual(tuesday);
  });

  it("gives the seal job the demotions for a day from the record completed before it", async () => {
    expect(await service.planDemotions(day(4), EVIDENCE, istTime(day(4), 15 * 60 + 15))).toEqual({});
  });
});
