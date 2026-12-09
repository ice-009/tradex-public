import { describe, expect, it } from "vitest";
import type { Bar } from "../types";
import { FLOW_ALERT_CAP, boardAlerts, flowAlertsOn, invalidation, pickState, recapAlert, withinCap } from "./alerts";
import { FLOW_ENGINE_VERSION, type FlowBoard, type FlowGateVerdict, type FlowPickRecord, type FlowRow, type IntradaySetup, type OrderBlockZone } from "./types";

// Thursday 10 Dec 2026 (IST day key) and IST clock times on it.
const DAY = Date.UTC(2026, 11, 10);
const at = (hh: number, mm = 0) => DAY + (hh * 60 + mm - 330) * 60_000;

const block = (patch: Partial<OrderBlockZone> = {}): OrderBlockZone => ({
  id: "ABC:bull:1",
  side: "bull",
  top: 100,
  bottom: 99,
  candleTime: at(9, 40),
  formedAt: at(9, 50),
  broke: { kind: "or_high", price: 101 },
  displacement: "fvg",
  legVolumeRatio: null,
  state: "fresh",
  testedAt: null,
  brokenAt: null,
  ...patch,
});
const setup = (patch: Partial<IntradaySetup> = {}): IntradaySetup => ({
  symbol: "ABC",
  asOf: at(10, 0),
  atr: 1,
  vwap: null,
  openingRange: null,
  blocks: [block()],
  active: block(),
  liquidity: [],
  sweeps: [],
  ladder: { side: "bull", z: 100, s1: 98.9, targets: [{ price: 103, kind: "day_high", label: "HOD" }], rr1: 2.5, rr2: null, costPct: 0.001 },
  ...patch,
});
const row = (patch: Partial<FlowRow> = {}): FlowRow => ({
  symbol: "ABC",
  sector: "Banks",
  side: "bull",
  strength: { symbol: "ABC", side: "bull", strength: 1.2, movePct: 0.02, upPct: 0.025, downPct: 0.002, percentile: 100, rank: 1, of: 5 },
  setup: setup(),
  tags: { dailyTrend: { above20: null, above50: null, above200: null }, niftyAgrees: null, sectorAgrees: null, relVolume: null, oi: null, vwapSide: null, vwapDistAtr: null },
  status: { kind: "pick", rank: 1, pickedAt: at(9, 55) },
  spark: [],
  distToZPct: 0.01,
  distToZAtr: 1,
  ...patch,
});
const pick = (patch: Partial<FlowPickRecord> = {}): FlowPickRecord => ({
  id: "p1",
  day: DAY,
  symbol: "ABC",
  side: "bull",
  pickedAt: at(9, 55),
  rank: 1,
  strength: 1.2,
  percentile: 100,
  z: 100,
  s1: 98.9,
  t1: 103,
  t2: null,
  t3: null,
  blockId: "ABC:bull:1",
  tags: row().tags,
  engineVersion: FLOW_ENGINE_VERSION,
  instrument: "cash",
  outcome: null,
  ...patch,
});
const board = (asOf: number, patch: Partial<FlowBoard> = {}): FlowBoard => ({
  asOf,
  day: DAY,
  engineVersion: FLOW_ENGINE_VERSION,
  mode: "picks",
  instrument: "cash",
  market: { nifty: null, bank: null, vix: null, breadth: { up: 0, down: 0, oneSidedUp: 0, oneSidedDown: 0, total: 0 }, phase: "prime" },
  bull: [row()],
  bear: [],
  sectors: [],
  dots: [],
  picksToday: [pick()],
  freshness: { quotesAt: asOf, stale: false, missingMinutes: 0 },
  ...patch,
});
const bar = (hh: number, mm: number, o: number, h: number, l: number, c: number): Bar => ({ time: at(hh, mm), open: o, high: h, low: l, close: c, volume: 1 });
const pass: FlowGateVerdict = { engineVersion: FLOW_ENGINE_VERSION, verdict: "pass", summary: "", decidedOn: "2026-12-10", report: "", hypotheses: [] };
const kinds = (list: ReturnType<typeof boardAlerts>) => list.map((c) => c.kind);

describe("Flow alert gate", () => {
  it("is on only for a fresh cash board in picks mode behind a passing gate", () => {
    expect(flowAlertsOn(board(at(10)), pass)).toBe(true);
    expect(flowAlertsOn(board(at(10)), { ...pass, verdict: "inconclusive" })).toBe(false);
    expect(flowAlertsOn(board(at(10)), null)).toBe(false);
    expect(flowAlertsOn(board(at(10)), { ...pass, engineVersion: FLOW_ENGINE_VERSION + 1 })).toBe(false);
    expect(flowAlertsOn(board(at(10), { mode: "watch" }), pass)).toBe(false);
    expect(flowAlertsOn(board(at(10), { instrument: "futures" }), pass)).toBe(false);
    expect(flowAlertsOn(board(at(10), { freshness: { quotesAt: null, stale: true, missingMinutes: 3 } }), pass)).toBe(false);
  });

  it("keeps the last slots of the daily cap for the exit window and the recap", () => {
    expect(withinCap("pick", FLOW_ALERT_CAP - 3)).toBe(true);
    expect(withinCap("pick", FLOW_ALERT_CAP - 2)).toBe(false);
    expect(withinCap("exit", FLOW_ALERT_CAP - 2)).toBe(true);
    expect(withinCap("recap", FLOW_ALERT_CAP - 1)).toBe(true);
    expect(withinCap("recap", FLOW_ALERT_CAP)).toBe(false);
  });
});

describe("Flow board alerts", () => {
  it("sends nothing before 09:30 or after the close", () => {
    expect(boardAlerts(board(at(9, 25)))).toEqual([]);
    expect(boardAlerts(board(at(15, 30)))).toEqual([]);
  });

  it("sends the first board with each side's picks, then the pick itself", () => {
    const list = boardAlerts(board(at(9, 30), { bear: [] }));
    expect(kinds(list)).toEqual(["first_board", "pick"]);
    expect(list[0].alert).toMatchObject({ key: "flow:" + DAY + ":first", symbol: "", title: "Flow board 09:30" });
    expect(list[0].alert.detail).toBe("Long: ABC entry 100.00, stop 98.90, T1 103.00. Short: none yet.");
    expect(list[1].alert).toMatchObject({ key: "flow:" + DAY + ":ABC:bull:ABC:bull:1:pick", symbol: "ABC", price: 100, title: "ABC Flow setup (long)" });
  });

  it("adds at-zone and reclaimed sweeps on the pick's side", () => {
    const level = { kind: "prev_low" as const, price: 99, touches: 1, since: DAY, label: "PDL" };
    const near = row({
      distToZAtr: 0.2,
      setup: setup({
        sweeps: [
          { level, side: "bull", t: at(10, 5), reclaimed: true, reclaimedAt: at(10, 10) },
          { level, side: "bear", t: at(10, 15), reclaimed: true, reclaimedAt: at(10, 20) },
        ],
      }),
    });
    const list = boardAlerts(board(at(10, 30), { bull: [near] }));
    expect(kinds(list)).toEqual(["first_board", "pick", "zone", "reclaim"]);
    expect(list[3].alert.detail).toBe("PDL swept and reclaimed.");
  });

  it("flags a pick whose block broke or whose row shows event risk", () => {
    const broken = row({ status: { kind: "watch", reasons: [{ code: "no_zone", text: "no zone" }] }, setup: setup({ active: null, blocks: [block({ state: "broken", brokenAt: at(11, 5) })] }) });
    const list = boardAlerts(board(at(11, 10), { bull: [broken] }));
    expect(kinds(list)).toEqual(["first_board", "invalidated"]);
    expect(list[1].alert).toMatchObject({ tone: "problem", title: "ABC Flow pick invalidated" });
    expect(list[1].alert.detail).toContain("its order block broke at 11:05");

    const event = row({ status: { kind: "watch", reasons: [{ code: "event", text: "event · F&O ban" }] } });
    expect(invalidation(board(at(11, 10), { bull: [event] }), pick())).toBe("event risk: event · F&O ban");
    // A pick no longer on the board can't be checked.
    expect(invalidation(board(at(11, 10), { bull: [] }), pick())).toBeNull();
  });

  it("sends only the exit window in the last 15 minutes", () => {
    const bars = {
      ABC: [bar(10, 0, 101, 101.5, 99.9, 101), bar(10, 5, 101, 102, 100.5, 101.6)],
      XYZ: [bar(10, 0, 210, 211, 209, 210)],
    };
    const unfilled = pick({ id: "p2", symbol: "XYZ", z: 200, s1: 198, t1: 206, blockId: "XYZ:bull:1" });
    const missing = pick({ id: "p3", symbol: "QRS", side: "bear", z: 50, s1: 51, t1: 48, blockId: "QRS:bear:1" });
    const list = boardAlerts(board(at(15, 15), { picksToday: [pick(), unfilled, missing] }), bars);
    expect(kinds(list)).toEqual(["exit"]);
    expect(list[0].alert.key).toBe("flow:" + DAY + ":exit");
    expect(list[0].alert.detail).toBe("Close: ABC long (+1.45R). Cancel unfilled entries: XYZ long at 200.00. No bars to check: QRS short.");
    // Nothing to say when every pick is done.
    const done = { ABC: [bar(10, 0, 101, 101.5, 99.9, 101), bar(10, 5, 101, 103.2, 100.5, 103)] };
    expect(boardAlerts(board(at(15, 20)), done)).toEqual([]);
  });
});

describe("pick state", () => {
  const now = at(12);
  it("fills one tick through the entry, then follows the stop or T1 (stop first on one bar)", () => {
    expect(pickState(pick(), undefined, now).state).toBe("unknown");
    expect(pickState(pick(), [bar(10, 0, 101, 101.5, 100, 101)], now).state).toBe("unfilled");
    const open = pickState(pick(), [bar(10, 0, 101, 101.5, 99.95, 101)], now);
    expect(open.state).toBe("open");
    expect(open.r).toBeCloseTo(1 / 1.1, 6);
    expect(pickState(pick(), [bar(10, 0, 101, 104, 98.5, 101)], now)).toEqual({ state: "stop", r: -1 });
    expect(pickState(pick(), [bar(10, 0, 101, 101, 99.9, 100.5), bar(10, 5, 101, 103, 100.5, 102)], now).state).toBe("t1");
    // Bars before the pick and the bar still forming don't count.
    expect(pickState(pick(), [bar(9, 45, 99, 99, 98, 98.5), bar(11, 55, 100, 100, 99, 99.5)], at(11, 58)).state).toBe("unfilled");
  });

  it("mirrors a short pick", () => {
    const short = pick({ side: "bear", z: 100, s1: 101, t1: 97 });
    expect(pickState(short, [bar(10, 0, 99.5, 100.1, 99, 99)], now).state).toBe("open");
    expect(pickState(short, [bar(10, 0, 99.5, 100.1, 99, 99)], now).r).toBeCloseTo(1, 6);
    expect(pickState(short, [bar(10, 0, 99.5, 101, 99, 99)], now).state).toBe("stop");
  });
});

describe("Flow recap", () => {
  const scored = (result: "t1" | "stop" | "time" | "no_fill", r: number | null): FlowPickRecord["outcome"] => ({ filled: r !== null, filledAt: null, result, exitPrice: null, exitAt: null, r, twinR: null });

  it("lists each pick's result and the day's total once every pick is scored", () => {
    const picks = [pick({ outcome: scored("t1", 1.8) }), pick({ id: "p2", symbol: "XYZ", side: "bear", outcome: scored("stop", -1) }), pick({ id: "p3", symbol: "QRS", outcome: scored("no_fill", null) })];
    const recap = recapAlert(DAY, picks)!;
    expect(recap).toMatchObject({ key: "flow:" + DAY + ":recap", title: "Flow recap · 3 picks, 2 filled, total +0.80R after costs" });
    expect(recap.detail).toBe("ABC long: T1 +1.80R. XYZ short: stop −1.00R. QRS long: no fill.");
  });

  it("waits for unscored picks unless it is the final call", () => {
    const picks = [pick({ outcome: scored("time", 0.25) }), pick({ id: "p2", symbol: "XYZ" })];
    expect(recapAlert(DAY, picks)).toBeNull();
    expect(recapAlert(DAY, picks, true)!.detail).toBe("ABC long: 15:15 exit +0.25R. XYZ long: not scored.");
    expect(recapAlert(DAY, [])).toBeNull();
    expect(recapAlert(DAY + 86_400_000, picks, true)).toBeNull();
  });
});
