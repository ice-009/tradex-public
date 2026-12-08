import { describe, expect, it } from "vitest";
import { row } from "@/test/valueRows";
import { buildLists, markLists } from "./lists";
import { basketStats, BUCKET_SIZE, chooseHoldings, PROFILES, profileHoldings } from "./portfolio";
import type { ValueList, ValueRow } from "./types";

const total = (value: number) => ({ value: 0.5, quality: 0.5, trend: 0.5, growth: 0.5, total: value });

describe("value shortlists", () => {
  it("applies each list's rules", () => {
    const rows = [
      row("CORE", { scores: total(0.9) }),
      row("FLAGGED", { passes: false, flags: ["levered"] }),
      row("NOSTRAT", { strategies: [] }),
      row("PRICEY", { pe: 35 }),
      row("SMALL", { marketCap: 5_000, turnover: 5 }),
      row("ILLIQUID", { marketCap: 5_000, turnover: 1 }),
      row("CYC", { cyclical: true }),
      row("SPIKE", { flags: ["earnings_spike"] }),
      row("HIST", { marketCap: 30_000, roce3y: 0.3, peVsHistory: 0.6, passes: false, flags: ["levered"], strategies: [] }),
      row("KNIFE", { marketCap: 30_000, roce3y: 0.3, peVsHistory: 0.5, passes: false, flags: ["falling_knife"] }),
      row("BANK", { financial: true, roe3y: 0.15, strategies: [] }),
      row("WEAKBANK", { financial: true, roe3y: 0.1, strategies: [] }),
    ];
    const lists = buildLists(rows);
    expect(lists.core).toEqual(["CORE"]);
    expect(lists.small).toEqual(["SMALL"]);
    expect(lists.cyclical.sort()).toEqual(["CYC", "SPIKE"]);
    // A flag other than a falling knife, a loss or a spike doesn't keep a company off "hist".
    expect(lists.hist).toEqual(["HIST"]);
    expect(lists.fin).toEqual(["BANK"]);
    markLists(rows, lists);
    expect(rows.find((r) => r.symbol === "CORE")!.lists).toEqual(["core"]);
    expect(rows.find((r) => r.symbol === "CYC")!.lists).toEqual(["cyclical"]);
  });
});

describe("value shortlists and the stand-ins for reading the news", () => {
  it("keeps one-off profits and unexplained drops off every list", () => {
    const rows = [row("CORE"), row("ONEOFF", { flags: ["one_off_profit"] }), row("DROP", { flags: ["unexplained_drop"] }), row("THIN", { flags: ["thin_data"] }), row("BANK", { financial: true, strategies: [], flags: ["one_off_profit"] })];
    const lists = buildLists(rows);
    expect(lists.core.sort()).toEqual(["CORE", "THIN"]);
    expect(lists.fin).toEqual([]);
  });
});

describe("value shortlist caps", () => {
  it("caps a list for display, not the pool the portfolio draws from", () => {
    const rows = Array.from({ length: 25 }, (_, i) => row(`S${i}`, { marketCap: 5_000, turnover: 5, scores: total(i / 100) }));
    expect(buildLists(rows).small).toHaveLength(20);
    expect(buildLists(rows).small[0]).toBe("S24");
    expect(buildLists(rows, false).small).toHaveLength(25);
  });
});

describe("value model portfolio", () => {
  const lists = (entries: Partial<Record<ValueList, string[]>>): Record<ValueList, string[]> => ({ core: [], small: [], fin: [], hist: [], cyclical: [], dip: [], ...entries });

  it("prefers ≥ 2 strategies, keeps ≤ 2 per industry, and never holds a name twice", () => {
    const rows = [
      row("A", { scores: total(0.95), industry: "IT", sector: "Tech" }),
      row("B", { scores: total(0.9), industry: "IT", sector: "Tech", strategies: ["magic", "qv"] }),
      row("C", { scores: total(0.85), industry: "IT", sector: "Tech", strategies: ["magic", "qv"] }),
      row("D", { scores: total(0.8), industry: "Autos", sector: "Consumer" }),
      row("E", { scores: total(0.7), industry: "Pharma", sector: "Health", passes: false }),
    ];
    const chosen = chooseHoldings(rows, lists({ core: ["A", "B", "C", "D", "E"], hist: ["B", "D"] }));
    expect(chosen.core).toEqual(["B", "C", "D"]);
    expect(chosen.hist).toEqual([]);
  });

  it("doesn't buy one-off profits, unexplained drops or thin data, and breaks near-ties by peer cheapness then delivery", () => {
    const at = (total: number, extra: Partial<ValueRow> = {}) => ({ scores: { value: 0.5, quality: 0.5, trend: 0.5, growth: 0.5, total }, ...extra });
    const rows = [
      row("BEST", at(0.9, { flags: ["thin_data"], industry: "A" })),
      row("NEARA", at(0.801, { peerCheapness: 0.4, deliveryPct: 0.9, industry: "B" })),
      row("NEARB", at(0.809, { peerCheapness: 0.9, deliveryPct: 0.3, industry: "C" })),
      row("NEARC", at(0.805, { peerCheapness: 0.9, deliveryPct: 0.6, industry: "D" })),
    ];
    const chosen = chooseHoldings(rows, { core: ["BEST", "NEARA", "NEARB", "NEARC"], hist: [], fin: [], small: [], cyclical: [], dip: [] });
    expect(chosen.core).toEqual(["NEARC", "NEARB", "NEARA"]);
  });

  it("keeps every sector at 25% or less in every profile", () => {
    // Core holds 8 at up to 35%/8 each: at most 5 of one sector (5 × 4.375% = 21.9%), not 6 (26.25%).
    const rows = Array.from({ length: 10 }, (_, i) => row(`T${i}`, { scores: total(1 - i / 100), industry: `Ind${i}`, sector: "Tech" }));
    const chosen = chooseHoldings(rows, lists({ core: rows.map((r) => r.symbol) }));
    expect(chosen.core).toHaveLength(5);
  });

  it("puts large lenders first in fin, and screens the cyclical bucket", () => {
    const rows = [
      row("SMALLBANK", { financial: true, marketCap: 5_000, scores: total(0.9), sector: "Financial Services", industry: "Banks - Regional" }),
      row("BIGBANK", { financial: true, marketCap: 50_000, scores: total(0.6), sector: "Financial Services", industry: "Banks - Regional" }),
      row("CASHCOW", { cyclical: true, dividendYield: 0.05, debtEquity: 0.1, sector: "Energy", industry: "Thermal Coal" }),
      row("LOWYIELD", { cyclical: true, dividendYield: 0.01, debtEquity: 0.1, sector: "Energy", industry: "Oil & Gas E&P" }),
    ];
    const chosen = chooseHoldings(rows, lists({ fin: ["SMALLBANK", "BIGBANK"], cyclical: ["CASHCOW", "LOWYIELD"] }));
    expect(chosen.fin).toEqual(["BIGBANK", "SMALLBANK"]);
    expect(chosen.cyc).toEqual(["CASHCOW"]);
  });

  it("weights equally inside buckets and shares out an empty bucket's weight", () => {
    const holdings = profileHoldings(PROFILES[0].bucketWeights, { core: ["A", "B"], hist: [], fin: ["F"], small: ["S"], cyc: ["C"] });
    const sum = holdings.reduce((s, h) => s + h.weight, 0);
    expect(sum).toBeCloseTo(1, 12);
    expect(holdings.find((h) => h.symbol === "A")!.weight).toBeCloseTo(0.35 / 0.8 / 2, 12);
    expect(profileHoldings(PROFILES[0].bucketWeights, { core: [], hist: [], fin: [], small: [], cyc: [] })).toEqual([]);
    expect(Object.values(BUCKET_SIZE).reduce((a, b) => a + b, 0)).toBe(30);
  });

  it("measures the basket against the benchmark", () => {
    const n = 800;
    const calendar = Array.from({ length: n }, (_, i) => i);
    const market = calendar.map((i) => 0.01 * Math.sin(i / 5));
    const returns: Record<string, number[]> = { A: market.map((m) => 2 * m), B: market.map(() => NaN) };
    const rows = new Map<string, ValueRow>([
      ["A", row("A", { pe: 10, dividendYield: 0.04, roce3y: 0.3 })],
      ["B", row("B", { pe: 20, dividendYield: null, roce3y: 0.5, financial: true })],
    ]);
    const stats = basketStats(
      [
        { symbol: "A", bucket: "core", weight: 0.5 },
        { symbol: "B", bucket: "fin", weight: 0.5 },
      ],
      rows,
      calendar,
      (s) => returns[s],
      market,
    );
    // Half in a 2× stock, half in one with no prices (no move): beta 1.
    expect(stats.beta).toBeCloseTo(1, 10);
    expect(stats.vol).toBeCloseTo(stats.benchVol!, 10);
    expect(stats.pe).toBeCloseTo(1 / (0.5 / 10 + 0.5 / 20), 10);
    expect(stats.dividendYield).toBe(0.04);
    expect(stats.roce).toBe(0.3);
    expect(stats.curve.t[0]).toBe(n - 756);
    expect(stats.curve.t.at(-1)).toBe(n - 1);
    expect(stats.curve.basket[0]).toBe(1);
    expect(stats.maxDrawdown3y).toBeLessThan(0);
  });
});
