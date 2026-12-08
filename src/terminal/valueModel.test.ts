import { describe, expect, it } from "vitest";
import type { ValueRow, ValueScreen } from "@/core/value/types";
import fixture from "@/test/fixtures/valueScreen.json";
import { DEFAULT_FILTERS, crore, filterRows, hindsightCaption, nextSort, ordinal, pct, sectorExposure, sortRows, sizeOf } from "./valueModel";

const screen = fixture as unknown as ValueScreen;
const rows = screen.rows;
const bySymbol = new Map(rows.map((row) => [row.symbol, row]));

describe("formatting", () => {
  it("writes percentages with a real minus sign and no negative zero", () => {
    expect(pct(0.123)).toBe("12%");
    expect(pct(-0.123, 1)).toBe("−12.3%");
    expect(pct(0.05, 0, true)).toBe("+5%");
    expect(pct(-0.001)).toBe("0%");
    expect(pct(null)).toBe("–");
  });

  it("writes ordinals", () => {
    expect([1, 2, 3, 4, 11, 12, 13, 21, 22, 89, 101].map(ordinal)).toEqual(["1st", "2nd", "3rd", "4th", "11th", "12th", "13th", "21st", "22nd", "89th", "101st"]);
  });

  it("writes crore in lakh crore above 1,00,000", () => {
    expect(crore(227_364)).toBe("2.27 L cr");
    expect(crore(4_500)).toBe("4,500 cr");
  });
});

describe("sortRows", () => {
  it("sorts numbers with missing values last in both directions", () => {
    const asc = sortRows(rows, { key: "pe", dir: 1 });
    const desc = sortRows(rows, { key: "pe", dir: -1 });
    const firstNull = (list: ValueRow[]) => list.findIndex((row) => row.pe === null);
    expect(asc[0].pe!).toBeLessThanOrEqual(asc[1].pe!);
    expect(desc[0].pe!).toBeGreaterThanOrEqual(desc[1].pe!);
    if (firstNull(asc) >= 0) expect(asc.slice(firstNull(asc)).every((row) => row.pe === null)).toBe(true);
    if (firstNull(desc) >= 0) expect(desc.slice(firstNull(desc)).every((row) => row.pe === null)).toBe(true);
  });

  it("flips the same column and starts text A→Z, numbers high→low", () => {
    expect(nextSort({ key: "score", dir: -1 }, "score")).toEqual({ key: "score", dir: 1 });
    expect(nextSort({ key: "score", dir: -1 }, "name")).toEqual({ key: "name", dir: 1 });
    expect(nextSort({ key: "name", dir: 1 }, "pe")).toEqual({ key: "pe", dir: -1 });
  });
});

describe("filterRows", () => {
  it("hides red-flagged rows by default and needs every chosen strategy", () => {
    const passing = filterRows(rows, DEFAULT_FILTERS);
    expect(passing.length).toBe(rows.filter((row) => row.passes).length);
    const both = filterRows(rows, { ...DEFAULT_FILTERS, hideFlagged: false, strategies: ["magic", "acquirer"] });
    expect(both.length).toBeGreaterThan(0);
    expect(both.every((row) => row.strategies.includes("magic") && row.strategies.includes("acquirer"))).toBe(true);
  });

  it("searches symbol and name, and filters size and type", () => {
    expect(filterRows(rows, { ...DEFAULT_FILTERS, hideFlagged: false, query: "consultancy" }).map((row) => row.symbol)).toContain("TCS");
    const fin = filterRows(rows, { ...DEFAULT_FILTERS, hideFlagged: false, kind: "fin" });
    expect(fin.every((row) => row.financial)).toBe(true);
    const large = filterRows(rows, { ...DEFAULT_FILTERS, hideFlagged: false, size: "L" });
    expect(large.every((row) => sizeOf(row) === "L" && row.marketCap >= 20_000)).toBe(true);
  });
});

describe("plan helpers", () => {
  it("adds up each sector's weight in a model portfolio", () => {
    const balanced = screen.profiles.find((profile) => profile.id === "balanced")!;
    const sectors = sectorExposure(balanced.holdings, (symbol) => bySymbol.get(symbol));
    expect(sectors.reduce((sum, entry) => sum + entry.weight, 0)).toBeCloseTo(1, 6);
    expect(sectors[0].weight).toBeGreaterThanOrEqual(sectors.at(-1)!.weight);
  });

  it("says whether the fixture's basket beat or lagged and fell harder or less, and that it isn't a backtest", () => {
    const stats = screen.profiles.find((profile) => profile.id === "balanced")!.stats;
    const caption = hindsightCaption(stats);
    expect(caption).toContain(stats.ret3y! > stats.benchRet3y! ? "beat NIFTY 500 over 3 years" : "lagged NIFTY 500 over 3 years");
    expect(caption).toContain(stats.maxDrawdown3y! < stats.benchMaxDrawdown3y! ? "fell harder" : "fell less");
    expect(caption).toContain("not a backtest");
    // The final fixture: beat over 3 years (+47% vs +39%) but fell harder (−27% vs −19%).
    expect(caption).toContain("Today's picks beat NIFTY 500 over 3 years (+47% vs +39%) but fell harder in their worst stretch (−27% vs −19%).");
  });

  it("words each case of the hindsight caption", () => {
    const base = screen.profiles[0].stats;
    const lagged = hindsightCaption({ ...base, ret3y: 0.2, benchRet3y: 0.4, maxDrawdown3y: -0.1, benchMaxDrawdown3y: -0.2 });
    expect(lagged).toContain("lagged NIFTY 500 over 3 years (+20% vs +40%)");
    expect(lagged).toContain("but fell less");
    expect(lagged).toContain("partly why they are cheap");
    const beat = hindsightCaption({ ...base, ret3y: 0.5, benchRet3y: 0.4, maxDrawdown3y: -0.3, benchMaxDrawdown3y: -0.2 });
    expect(beat).toContain("beat NIFTY 500");
    expect(beat).toContain("but fell harder");
    const both = hindsightCaption({ ...base, ret3y: 0.5, benchRet3y: 0.4, maxDrawdown3y: -0.1, benchMaxDrawdown3y: -0.2 });
    expect(both).toContain("beat NIFTY 500 over 3 years (+50% vs +40%) and fell less");
    expect(beat).not.toContain("partly why they are cheap");
  });
});
