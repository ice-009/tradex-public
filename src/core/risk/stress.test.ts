import { describe, expect, it } from "vitest";
import type { DailyBar } from "@/core/types";
import { riskPosition, type RiskPosition } from "./exposure";
import { BETA_RANGE, CRASHES, betaPath, covers, isoToDay, relativePath, replayPosition, stressTest, type PathBar, type ScenarioPaths } from "./stress";

const DAY = 86_400_000;
const d0 = isoToDay("2020-01-14");
const bar = (i: number, o: number, l: number, c: number): DailyBar => ({ t: d0 + i * DAY, o, h: Math.max(o, c), l, c, v: 1 });
const path = (rows: Array<[number, number, number]>): PathBar[] => rows.map(([o, l, c], i) => [d0 + (i + 1) * DAY, o, l, c]);
const long = (symbol: string, industry = "Bank", qty = 100, price = 100, stop = 90, kind: RiskPosition["kind"] = "open") => riskPosition({ symbol, kind, industry, qty, price, stop });

describe("crash scenarios", () => {
  it("are peak-to-trough windows in order, with unique ids", () => {
    expect(new Set(CRASHES.map((entry) => entry.id)).size).toBe(CRASHES.length);
    for (const entry of CRASHES) expect(isoToDay(entry.from)).toBeLessThan(isoToDay(entry.to));
  });
});

describe("paths", () => {
  it("are relative to the base close on or just before the first day", () => {
    const bars = [bar(-1, 99, 98, 100), bar(1, 100, 95, 96), bar(2, 96, 80, 90), bar(9, 1, 1, 1)];
    expect(relativePath(bars, d0, d0 + 5 * DAY)).toEqual([
      [d0 + DAY, 1, 0.95, 0.96],
      [d0 + 2 * DAY, 0.96, 0.8, 0.9],
    ]);
    expect(relativePath([bar(-30, 1, 1, 1), bar(1, 1, 1, 1)], d0, d0 + 5 * DAY)).toBeNull();
  });

  it("a stock covers the scenario only when it traded through most of the market's sessions", () => {
    const market = path(Array.from({ length: 10 }, () => [1, 1, 1] as [number, number, number]));
    expect(covers(market.slice(0, 9), market)).toBe(true);
    expect(covers(market.slice(0, 8), market)).toBe(false);
    expect(covers(undefined, market)).toBe(false);
  });

  it("the market proxy scales each move by the beta, clamped", () => {
    const market = path([
      [1, 0.9, 0.9],
      [0.9, 0.81, 0.81],
    ]);
    expect(betaPath(market, 1).map((entry) => entry[3])).toEqual([0.9, 0.81]);
    expect(betaPath(market, 1.5)[0][3]).toBeCloseTo(0.85, 10);
    expect(betaPath(market, 1.5)[1][3]).toBeCloseTo(0.85 * 0.85, 4);
    expect(betaPath(market, 9)[0][3]).toBeCloseTo(1 - BETA_RANGE[1] * 0.1, 10);
  });
});

describe("replaying a position", () => {
  it("is stopped at the stop when a session trades through it", () => {
    const result = replayPosition(long("A"), path([
      [1, 0.95, 0.97],
      [0.97, 0.85, 0.86],
      [0.86, 0.5, 0.5],
    ]));
    expect(result).toMatchObject({ exit: "stop", exitDay: d0 + 2 * DAY, pnl: -1000, r: -1 });
    expect(result.heldPnl).toBeCloseTo(-5000, 6);
  });

  it("is filled at the open when the session gaps below the stop", () => {
    const result = replayPosition(long("A"), path([[0.8, 0.7, 0.75]]));
    expect(result.exit).toBe("gap");
    expect(result.pnl).toBeCloseTo(-2000, 6);
    expect(result.r).toBeCloseTo(-2, 10);
  });

  it("is marked at the last close when never stopped, and held at its worst close", () => {
    const result = replayPosition(long("A"), path([
      [1, 0.92, 0.93],
      [0.93, 0.93, 1.05],
    ]));
    expect(result.exit).toBe("held");
    expect(result.pnl).toBeCloseTo(500, 6);
    expect(result.heldPnl).toBeCloseTo(-700, 6);
  });

  it("a position already under its stop has no stop to hit", () => {
    const result = replayPosition(long("A", "Bank", 100, 85, 90), path([[0.5, 0.5, 0.5]]));
    expect(result.exit).toBe("held");
    expect(result.r).toBeNull();
  });
});

describe("the book through the crashes", () => {
  const market = path([
    [1, 0.9, 0.9],
    [0.9, 0.7, 0.7],
  ]);
  const scenario = (stocks: ScenarioPaths["stocks"], sectors: ScenarioPaths["sectors"] = {}): ScenarioPaths => ({ id: "covid-2020", market, stocks, sectors });

  it("uses the stock's own path, else its sector's, else NIFTY × beta", () => {
    const report = stressTest([long("OWN"), long("NEW", "IT"), long("LONE", "Odd")], [scenario({ OWN: path([[1, 0.99, 1], [1, 0.99, 1.02]]) }, { IT: { label: "NIFTYIT", bars: path([[1, 0.95, 0.95], [0.95, 0.6, 0.6]]) } })], { LONE: 1 });
    const rows = Object.fromEntries(report.scenarios[0].positions.map((row) => [row.symbol, row]));
    expect(rows.OWN).toMatchObject({ source: "stock", exit: "held" });
    expect(rows.NEW).toMatchObject({ source: "sector", sourceLabel: "NIFTYIT", exit: "stop" });
    expect(rows.LONE).toMatchObject({ source: "market", exit: "stop" });
    expect(report.proxied).toEqual({ sector: ["NEW"], market: ["LONE"] });
  });

  it("adds up the book, in ₹ and in units of its gross risk, and finds the worst scenario", () => {
    const report = stressTest([long("A"), long("B")], [scenario({ A: path([[1, 0.9, 0.9], [0.9, 0.7, 0.7]]), B: path([[0.8, 0.8, 0.8], [0.8, 0.8, 0.8]]) })]);
    const covid = report.scenarios[0];
    expect(covid.marketMove).toBeCloseTo(-0.3, 10);
    expect(covid.pnl).toBeCloseTo(-1000 - 2000, 6);
    expect(covid.r).toBeCloseTo(-1.5, 10);
    expect(covid.heldPnl).toBeCloseTo(-3000 - 2000, 6);
    expect(covid).toMatchObject({ stopped: 2, gapped: 1 });
    expect(covid.positions[0].symbol).toBe("B");
    expect(report.worst?.id).toBe("covid-2020");
  });

  it("skips scenarios with no market path, and reports nothing for an empty book", () => {
    expect(stressTest([long("A")], [{ ...scenario({}), market: [] }]).scenarios).toEqual([]);
    expect(stressTest([], [scenario({})]).worst).toBeNull();
  });
});
