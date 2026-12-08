import { describe, expect, it } from "vitest";
import { COST_PRESETS } from "@/core/backtest/costs";
import { simulatePlan } from "@/core/screener/backtest";
import type { DailyBar } from "@/core/types";
import { countedSeals, gradeIdea, gradeLedger, summarizeBook, summarizeGrades } from "./grade";
import type { LedgerRecord, SealedIdea, SealedPlan } from "./seal";

const DAY = 86_400_000;
const D0 = Date.UTC(2026, 10, 2);
const day = (i: number) => D0 + i * DAY;
const bar = (i: number, o: number, h: number, l: number, c: number): DailyBar => ({ t: day(i), o, h, l, c, v: 1000 });
const flat = (i: number, price = 100) => bar(i, price, price + 0.5, price - 0.5, price);

const idea = (patch: Partial<SealedIdea> = {}): SealedIdea => ({
  rank: 1,
  symbol: "AAA",
  screenId: "swing-ema-pullback",
  entry: { kind: "close", price: 100 },
  stop: 95,
  target: 110,
  exitRule: "stop-target",
  holdSessions: 10,
  expectedR: 0.2,
  sampleN: 500,
  recentR: 0.1,
  recentN: 80,
  lot: 100,
  close: 100,
  score: 50,
  alsoMatched: [],
  ...patch,
});

const costs = COST_PRESETS["futures-2026"].model;
const ZERO_COSTS = COST_PRESETS.none.model;

describe("gradeIdea", () => {
  it("settles a target hit the day it happens, net of costs, with no slippage at the planned close", () => {
    const bars = [flat(0), bar(1, 100, 104, 99, 103), bar(2, 103, 111, 102, 109), flat(3)];
    const grade = gradeIdea(idea(), bars, day(0), day(2), ZERO_COSTS);
    expect(grade).toMatchObject({ status: "closed", exit: "target", entryPrice: 100, exitPrice: 110, exitDay: day(2), sessions: 2, grossR: 2, netR: 2, slippageR: 0 });
    const net = gradeIdea(idea(), bars, day(0), day(2), costs);
    expect(net.netR).toBeLessThan(2);
    expect(net.costR).toBeCloseTo(2 - net.netR!, 12);
  });

  it("matches the evidence's own walk (simulatePlan) for the same plan", () => {
    const bars = [flat(0), bar(1, 99, 101, 96, 97), bar(2, 97, 98, 93, 94), flat(3)];
    const grade = gradeIdea(idea(), bars, day(0), day(3), ZERO_COSTS);
    expect(grade.grossR).toBeCloseTo(simulatePlan(bars, 0, { entry: 100, stop: 95, target: 110 }, 10)!.r, 12);
    expect(grade.exit).toBe("stop");
  });

  it("is open until a time exit's whole holding period is in, and never reads a bar after the day graded", () => {
    const bars = [flat(0), flat(1, 101), flat(2, 102), flat(3, 103), flat(4, 104)];
    const plan = idea({ holdSessions: 3, target: null, exitRule: "time" });
    const open = gradeIdea(plan, bars, day(0), day(2), ZERO_COSTS);
    expect(open).toMatchObject({ status: "open", mark: 102, markR: 0.4, sessions: 2 });
    // Whatever comes after day 2 doesn't change the answer as of day 2.
    const crash = [...bars.slice(0, 3), bar(3, 80, 80, 70, 72), flat(4, 50)];
    expect(gradeIdea(plan, crash, day(0), day(2), ZERO_COSTS)).toEqual(open);
    expect(gradeIdea(plan, bars, day(0), day(3), ZERO_COSTS)).toMatchObject({ status: "closed", exit: "time", exitPrice: 103, exitDay: day(3) });
  });

  it("fills a buy-stop next session at the level or the open above it, and reports the gap as slippage", () => {
    const plan = idea({ entry: { kind: "buy-stop", price: 102 }, stop: 98, target: 110 });
    const bars = [flat(0), bar(1, 103, 105, 102.5, 104), flat(2, 104)];
    const grade = gradeIdea(plan, bars, day(0), day(2), ZERO_COSTS);
    expect(grade).toMatchObject({ status: "open", entryPrice: 103, entryDay: day(1), slippageR: 0.25 });
    expect(gradeIdea(plan, bars.slice(0, 1), day(0), day(0), ZERO_COSTS).status).toBe("pending");
    const missed = gradeIdea(plan, [flat(0), bar(1, 100, 101, 99, 100)], day(0), day(1), ZERO_COSTS);
    expect(missed).toMatchObject({ status: "unfilled", exitDay: day(1), netR: null });
  });

  it("treats a buy-stop as one even when the final close ended above its level", () => {
    // The seal said buy-stop at 102; the day closed at 103. The rule is still "next session".
    const plan = idea({ entry: { kind: "buy-stop", price: 102 }, stop: 98, target: null, exitRule: "time", holdSessions: 1 });
    const bars = [bar(0, 100, 103.5, 99, 103), bar(1, 104, 105, 103, 104.5)];
    expect(gradeIdea(plan, bars, day(0), day(1), ZERO_COSTS)).toMatchObject({ status: "closed", entryPrice: 104, entryDay: day(1), exitPrice: 104.5 });
  });

  it("grades a close seal's buy at the day's close against the 3:15 PM price it recorded", () => {
    // Sealed at 100 (3:15 PM); the day closed at 101: the rule's fill is the close, 0.2R worse.
    const bars = [bar(0, 99, 101.5, 98.5, 101), bar(1, 101, 112, 100, 111)];
    const grade = gradeIdea(idea(), bars, day(0), day(1), ZERO_COSTS);
    expect(grade).toMatchObject({ status: "closed", exit: "target", entryPrice: 101, slippageR: 0.2, grossR: 1.8 });
  });

  it("counts a close below the stop on the signal day as stopped at the stop", () => {
    const grade = gradeIdea(idea(), [bar(0, 99, 101, 93, 94), flat(1, 94)], day(0), day(0), ZERO_COSTS);
    expect(grade).toMatchObject({ status: "closed", exit: "same-day", grossR: -1, exitDay: day(0) });
  });

  it("settles a BTST at the next open, and only once that open exists", () => {
    const plan = idea({ screenId: "btst-closing-strength", entry: { kind: "btst", price: 100 }, stop: 97, target: null, exitRule: "next-open", holdSessions: 1 });
    expect(gradeIdea(plan, [flat(0)], day(0), day(0), ZERO_COSTS).status).toBe("open");
    const grade = gradeIdea(plan, [flat(0), bar(1, 101.5, 102, 96, 96.5)], day(0), day(1), ZERO_COSTS);
    expect(grade).toMatchObject({ status: "closed", exit: "next-open", exitPrice: 101.5, grossR: 0.5 });
  });

  it("waits for the signal day's bar and says when a stock has none", () => {
    expect(gradeIdea(idea(), [flat(-1)], day(0), day(0), ZERO_COSTS).status).toBe("pending");
    expect(gradeIdea(idea(), [flat(-1), flat(1)], day(0), day(1), ZERO_COSTS).status).toBe("no-data");
  });
});

const plan = (dayIndex: number, ideas: SealedIdea[], extra: Partial<SealedPlan> = {}): SealedPlan => ({
  day: day(dayIndex),
  kind: "close",
  live: true,
  eodDate: day(dayIndex - 1),
  state: "up",
  eligible: ["swing-ema-pullback"],
  ideas,
  invalid: [],
  skipped: { banned: [], noLot: [] },
  reference: { settings: { capital: 500_000, riskPct: 1, maxOpen: 5, maxLeverage: 4 }, take: ideas.slice(0, 1).map((one) => ({ symbol: one.symbol, lots: 1, qty: 100, risk: 500, notional: 10_000 })), tooBig: [] },
  ...extra,
});
const record = (seq: number, dayIndex: number, kind: "close" | "final", sealed: SealedPlan): LedgerRecord => ({ schema: 1, seq, day: day(dayIndex), kind, sealedAt: day(dayIndex) + 10 * 3600_000, prevHash: "", plan: { ...sealed, kind }, stamp: {} as LedgerRecord["stamp"], hash: String(seq) });

describe("gradeLedger", () => {
  const bars = [flat(0), bar(1, 100, 111, 99, 110), flat(2, 110), flat(3, 110)];
  const records = [
    record(1, 0, "close", plan(0, [idea(), idea({ symbol: "BBB", rank: 2 })], { heldBack: [idea({ symbol: "CCC", screenId: "pos-52w-high" })], demoted: [{ screenId: "pos-52w-high", reason: "test" }] })),
    record(2, 0, "final", plan(0, [idea()])),
    record(3, 1, "final", plan(1, [idea({ entry: { kind: "close", price: 110 }, stop: 105, target: 120 })])),
  ];
  const ideas = gradeLedger(records, { through: day(3), costs, barsFor: () => bars });

  it("grades every idea of every seal, held-back ones too, and counts one seal per day", () => {
    expect(ideas.map((one) => [one.seq, one.symbol, one.role, one.counted])).toEqual([
      [1, "AAA", "plan", true],
      [1, "BBB", "plan", true],
      [1, "CCC", "held-back", true],
      [2, "AAA", "plan", false],
      [3, "AAA", "plan", true],
    ]);
    expect([...countedSeals(records)]).toEqual([1, 3]);
  });

  it("follows the sealed default book in ₹", () => {
    const first = ideas[0];
    expect(first.book?.qty).toBe(100);
    expect(first.book?.pnl).toBeGreaterThan(900);
    expect(first.book?.pnl).toBeLessThan(1000);
    const book = summarizeBook(ideas, 5000);
    expect(book).toMatchObject({ trades: 2, closed: 1, open: 1 });
    expect(book.pnlR).toBeCloseTo(first.book!.pnl! / 5000, 12);
  });

  it("summarizes closed trades with what was expected of them", () => {
    const summary = summarizeGrades(ideas.filter((one) => one.counted && one.role === "plan"));
    expect(summary).toMatchObject({ ideas: 3, closed: 2, open: 1, wins: 2, meanExpectedR: 0.2 });
    expect(summary.meanNetR).toBeGreaterThan(1.9);
  });
});
