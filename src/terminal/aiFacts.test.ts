import { describe, expect, it } from "vitest";
import type { TradeDto } from "@/contracts/api";
import type { FlowBoard, FlowRow } from "@/core/flow/types";
import type { PlanIdea } from "@/core/plan/builder";
import type { EvidenceTable } from "@/core/plan/evidence";
import type { TradeTrack } from "@/core/plan/tracker";
import { SCREENS } from "@/core/screener/screens";
import { FLOW_VERDICT, flowFacts, isDayKey, planIdeaFacts, positionFacts, setupFacts, verdictPill } from "./aiFacts";

// The compact JSON each ✦ Explain sends (#161): the trade's own numbers and,
// always, its research verdict said the way the app says it.

const screen = SCREENS[0];
const NONE = { evidence: null, results: null };

const bucket = (eligible: boolean) => ({ n: 412, days: 300, mean: 0.183, t: 2.61, first: { n: 250, mean: 0.2 }, last: { n: 162, mean: 0.15 }, splitDate: null, recent: { n: 60, mean: 0.094 }, costR: 0.05, score: null, eligible });
const table = { lastState: "down", screens: { [screen.id]: { screenId: screen.id, all: bucket(true), up: bucket(false), down: bucket(true), verdict: "downtrend" } } } as unknown as EvidenceTable;

const row = { symbol: "TCS", name: "TCS", industry: "IT", date: Date.UTC(2026, 11, 9), live: false, close: 4000, changePct: 1.2, volRatio: 1.5, deliveryPct: null, rsi14: 60, rsRank: 80, score: 71, tags: [], plan: { entry: 4012.5, stop: 3950, target: 4137.5, exit: "Target or stop, 5 sessions" }, warnings: ["Gap down 3 days ago"] };

const idea = {
  symbol: "TCS",
  name: "TCS",
  screenId: screen.id,
  row,
  expectedR: 0.183,
  recentR: 0.094,
  recentN: 60,
  sampleN: 412,
  entry: { kind: "buy-stop", price: 4012.5, text: "Buy-stop at 4,012.50" },
  stop: 3950,
  target: 4137.5,
  exitRule: "stop-target",
  exitText: "Stop or target",
  holdSessions: 5,
  size: { status: "ok", lot: 175, lots: 2, qty: 350, risk: 21875, notional: 1404375 },
  alsoMatched: [],
  scoreRanks: false,
  status: { kind: "ok" },
} as unknown as PlanIdea;

describe("planIdeaFacts", () => {
  it("sends the levels, size, evidence and regime", () => {
    const facts = planIdeaFacts(idea, { evidence: table, results: "Results in 3 days (12 Dec)" });
    expect(facts).toMatchObject({ symbol: "TCS", side: "long", instrument: "futures", setup: screen.name, entry: 4012.5, entryKind: "buy-stop", stop: 3950, target: 4137.5, rr: 2, fnoBan: false });
    expect(facts.size).toEqual({ lots: 2, lotSize: 175, quantity: 350, riskRupees: 21875, notionalRupees: 1404375 });
    expect(facts.evidence).toMatchObject({ verdict: "Passes the 5-year test in this market (Downtrends only)", trades: 412, netRPerTrade: 0.18, last12mR: 0.09, t: 2.6 });
    expect(facts.regime).toBe("NIFTY below its 200-day average");
    expect(facts.results).toBe("Results in 3 days (12 Dec)");
    expect(facts.warnings).toEqual(["Gap down 3 days ago"]);
  });

  it("still says the verdict without the evidence table", () => {
    expect(planIdeaFacts(idea, NONE).evidence.verdict).toBe("Passes the 5-year test in this market");
  });
});

describe("positionFacts", () => {
  const trade = { id: "t1", symbol: "TCS", screenId: screen.id, side: "long", source: "plan", setupId: null, instrument: "futures", plannedEntry: 4012.5, stop: 3950, target: 4137.5, exitRule: "stop-target", holdSessions: 5, entryPrice: 4015, entryAt: 0, entryDay: 0, lots: 2, lotSize: 175, quantity: 350, status: "open", notes: "my private note" } as unknown as TradeDto;
  const track = { session: 2, holdSessions: 5, price: 4060, live: true, r: 0.72, trailStop: null, action: "hold", text: "Hold", urgent: false } as TradeTrack;

  it("sends the fill, the day of the hold and R now, never the notes", () => {
    const facts = positionFacts(trade, track, { evidence: table, results: null });
    expect(facts.position).toEqual({ fill: 4015, session: 2, holdSessions: 5, price: 4060, r: 0.72, action: "Hold", live: true });
    expect(facts.evidence.verdict).toMatch(/^Passes/);
    expect(JSON.stringify(facts)).not.toContain("private");
  });

  it("gives a Flow position the gate's verdict", () => {
    const facts = positionFacts({ ...trade, source: "flow", side: "short", instrument: "cash", exitRule: "intraday" }, null, NONE);
    expect(facts).toMatchObject({ side: "short", instrument: "cash", setup: "Flow intraday", exit: "Out by 3:15 PM", evidence: { verdict: FLOW_VERDICT } });
    expect(FLOW_VERDICT).toMatch(/inconclusive: no proven edge/);
  });
});

describe("flowFacts", () => {
  const ladder = { side: "bull", z: 1500, s1: 1490, targets: [{ price: 1525, kind: "prev_high", label: "PDH" }], rr1: 2.2, rr2: null, costPct: 0.001 };
  const flowRow = {
    symbol: "INFY",
    sector: "IT",
    side: "bull",
    strength: { symbol: "INFY", side: "bull", strength: 1.234, movePct: 0.02, upPct: 0.02, downPct: 0.001, percentile: 92.4, rank: 2, of: 30 },
    setup: { active: { top: 1500, bottom: 1495, state: "fresh", displacement: "fvg", legVolumeRatio: 1.83 }, ladder },
    tags: { dailyTrend: { above20: true, above50: true, above200: null }, niftyAgrees: true, sectorAgrees: false, relVolume: 1.4, oi: null, vwapSide: "above", vwapDistAtr: 0.5 },
    status: { kind: "watch", reasons: [{ code: "gate", text: "gate" }] },
  } as unknown as FlowRow;
  const board = { instrument: "futures", market: { nifty: { side: "bull", strength: 0.5 } } } as unknown as FlowBoard;

  it("sends strength, the block, the ladder, the checks and the gate", () => {
    const facts = flowFacts(flowRow, board, [{ label: "Active zone", state: "pass", detail: "fresh" }], { quantity: 3, text: "3 lots of 400" }, "Watch")!;
    expect(facts).toMatchObject({ symbol: "INFY", side: "long", entry: 1500, stop: 1490, target: 1525, rr: 2.2, evidence: { verdict: FLOW_VERDICT }, size: { lots: 3 } });
    expect(facts.flow).toMatchObject({ strength: 1.23, percentile: 92, rank: 2, gate: "inconclusive", status: "Watch", checks: ["Active zone: pass (fresh)"] });
    expect(facts.flow?.ladder).toEqual({ z: 1500, s1: 1490, targets: [{ label: "T1 PDH", price: 1525 }], rr1: 2.2, rr2: null, costPct: 0.1 });
  });

  it("is null without a ladder (no button)", () => {
    expect(flowFacts({ ...flowRow, setup: null }, board, [], { quantity: null, text: "—" }, "Watch")).toBeNull();
  });
});

describe("setupFacts", () => {
  it("sends the score parts and the track record, and an honest verdict outside the plan's test", () => {
    const score = { total: 64, parts: [{ key: "trend", label: "Trend", points: 20, max: 25, detail: "" }], penalties: [], effectiveRR: 2, resistanceInWay: null, gating: "unproven" } as never;
    const record = { screenId: "x", planR: 2, avgR: 0.123, winShare: 0.41, breakEven: 0.333, verdict: "Leans toward target.", tone: "good", signals: 88 } as never;
    const facts = setupFacts({ screen: { ...screen, id: "not-in-table" }, row: row as never, rr: 2 }, { setupName: "Swing · Breakout", buyStop: true, record, sessions: 250, score, lots: 2, lot: 175, riskRupees: 21875 }, NONE);
    expect(facts.score).toEqual({ total: 64, gating: "unproven", parts: [{ label: "Trend", points: 20 }] });
    expect(facts.track).toEqual({ sessions: 250, signals: 88, avgR: 0.12, winPct: 41, breakEvenPct: 33, verdict: "Leans toward target." });
    expect(facts.evidence.verdict).toBe("Unproven: no tested edge behind this score");
  });
});

describe("verdictPill and isDayKey", () => {
  it("keeps the honest label one glance away", () => {
    expect(verdictPill("Passes the 5-year test in this market")).toEqual({ label: "Passed 5-yr test", tone: "pos" });
    expect(verdictPill(FLOW_VERDICT)).toEqual({ label: "Inconclusive", tone: "warn" });
    expect(verdictPill("Fails the 5-year test in this market (No edge in 5-year test)")).toEqual({ label: "No proven edge", tone: "warn" });
    expect(verdictPill("Unproven: no tested edge behind this score").label).toBe("No proven edge");
    expect(verdictPill("Plan screen: evidence not loaded").label).toBe("Untested");
  });

  it("tells a day key (a close) from a moment", () => {
    expect(isDayKey(Date.UTC(2026, 11, 9))).toBe(true);
    expect(isDayKey(Date.UTC(2026, 11, 9, 9, 5))).toBe(false);
  });
});
