import { describe, expect, it } from "vitest";
import type { Bar } from "../types";
import { cumulativeQuote, replayBoundaries, replayFlowDay, replaySessionStart } from "./replay";
import type { FlowBoard, FlowReference } from "./types";

const day = Date.UTC(2026, 11, 8);
const start = replaySessionStart(day);
const prevStart = replaySessionStart(Date.UTC(2026, 11, 7));
const at = (hhmm: string) => start + (Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3)) - 555) * 60_000;
const bar = (time: number, open: number, high: number, low: number, close: number, volume = 1000): Bar => ({ time, open, high, low, close, volume });

// A quiet prior session (ATR ≈ 0.2) and a morning that breaks the opening range with a 1.1-point body.
const prior = Array.from({ length: 75 }, (_, i) => bar(prevStart + i * 300_000, 100, 100.15, 99.95, 100));
const today = [
  bar(at("09:15"), 100, 100.3, 99.9, 100.2),
  bar(at("09:20"), 100.2, 100.4, 100.0, 100.1),
  bar(at("09:25"), 100.1, 100.5, 100.0, 100.4),
  bar(at("09:30"), 100.4, 101.6, 100.4, 101.5, 5000),
  ...Array.from({ length: 71 }, (_, i) => bar(at("09:35") + i * 300_000, 101.5, 101.55, 101.35, 101.45)),
];
const reference = (symbol: string): FlowReference => ({
  symbol, sector: "Banks", avgMove: 0.02, sessions: 50, prevHigh: 101, prevLow: 97, prevClose: 100,
  ma20: null, ma50: null, ma200: null, lotSize: null, turnoverCr: null, events: [],
});

describe("Flow replay", () => {
  it("steps the completed 5-minute boundaries from 09:20 to 15:15", () => {
    const times = replayBoundaries(day);
    expect(times).toHaveLength(72);
    expect([times[0], times.at(-1)]).toEqual([at("09:20"), at("15:15")]);
  });

  it("builds quotes from completed bars only, and none without the 09:15 bar", () => {
    expect(cumulativeQuote("A", today, start, at("09:34"), 100)).toMatchObject({ open: 100, high: 100.5, low: 99.9, last: 100.4, volume: 3000 });
    expect(cumulativeQuote("A", today, start, at("09:35"), 100)).toMatchObject({ high: 101.6, last: 101.5, volume: 8000 });
    expect(cumulativeQuote("A", today.slice(1), start, at("09:35"), 100)).toBeNull();
    expect(cumulativeQuote("A", today, start, at("09:15"), 100)).toBeNull();
  });

  it("picks only after the breaking bar has closed and keeps the first record", () => {
    const boards: FlowBoard[] = [];
    const { picks } = replayFlowDay({
      day, instrument: "cash", gate: null,
      bars: { A: [...prior, ...today], B: [...prior, ...today.slice(1)] },
      references: { A: reference("A"), B: reference("B") },
      onBoard: (board) => boards.push(board),
    });
    expect(boards.find((b) => b.asOf === at("09:30"))!.picksToday).toEqual([]);
    expect(picks).toHaveLength(1);
    expect(picks[0]).toMatchObject({ symbol: "A", side: "bull", pickedAt: at("09:35"), z: 100.3, t1: 101.6, rank: 1 });
    // B has no 09:15 bar, so no known open: never quoted.
    expect(boards.every((b) => b.dots.every((d) => d.symbol === "A"))).toBe(true);
    expect(boards.at(-1)!.picksToday[0].pickedAt).toBe(at("09:35"));
    expect(boards.at(-1)!.market.nifty).toBeNull();
  });

  it("reads NIFTY's strength from completed index bars of any length", () => {
    const nifty = [bar(at("09:15"), 100, 100.6, 99.95, 100.5), bar(at("09:30"), 100.5, 100.8, 100.4, 100.7)];
    const boards: FlowBoard[] = [];
    replayFlowDay({
      day, instrument: "cash", gate: null, bars: { A: [...prior, ...today] }, references: { A: reference("A") },
      nifty: { bars: nifty, barMs: 900_000, avgMove: 0.01 }, onBoard: (board) => boards.push(board),
    });
    expect(boards.find((b) => b.asOf === at("09:25"))!.market.nifty).toBeNull();
    expect(boards.find((b) => b.asOf === at("09:30"))!.market.nifty).toMatchObject({ side: "bull", strength: 0.5 });
  });
});
