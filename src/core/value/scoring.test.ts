import { describe, expect, it } from "vitest";
import { candidate } from "@/test/valueRows";
import { flagCandidates, passesFlags, peerPercentile, scoreFinancials, scoreNonFinancials } from "./scoring";
import { pickStrategies } from "./strategies";

describe("value red flags", () => {
  it("raises each flag on its own rule", () => {
    const group = [
      candidate("OK"),
      candidate("LOSS", { netIncomeTtm: -1 }),
      candidate("FEWYEARS", { profitYears: 2 }),
      candidate("DEBT", { debtEquity: 1.5 }),
      candidate("COVER", { interestCover: 2 }),
      candidate("WEAKF", { fscore: 3 }),
      candidate("CASH", { cashConversion: 0.4 }),
      candidate("KNIFE", {}, { vs200d: -0.3, residualMomentum: -2 }),
      candidate("MSCORE", { mscore: -1 }),
      candidate("SPIKE", { netIncomeTtm: 5_000e7, earningsYieldNorm: 0.05 }),
      candidate("ACCRUALS", { accruals: 0.5 }),
      candidate("DEMERGED"),
    ];
    const flags = flagCandidates(group, new Set(["DEMERGED"]));
    const of = (symbol: string) => flags[group.findIndex((c) => c.symbol === symbol)];
    expect(of("OK")).toEqual([]);
    expect(of("LOSS")).toContain("loss");
    expect(of("FEWYEARS")).toEqual(["loss"]);
    expect(of("DEBT")).toEqual(["levered"]);
    expect(of("COVER")).toEqual(["levered"]);
    expect(of("WEAKF")).toEqual(["weak_fscore"]);
    expect(of("CASH")).toEqual(["cash_conv"]);
    expect(of("KNIFE")).toEqual(["falling_knife"]);
    expect(of("MSCORE")).toEqual(["mscore"]);
    expect(of("SPIKE")).toEqual(["earnings_spike"]);
    expect(of("ACCRUALS")).toEqual(["accruals"]);
    expect(of("DEMERGED")).toEqual(["restructured"]);
    expect(passesFlags(of("MSCORE"))).toBe(true);
    expect(passesFlags(of("DEBT"))).toBe(false);
    // Unknown restructurings flag nobody; financials get only loss and restructured.
    expect(flagCandidates([candidate("X")], null)).toEqual([[]]);
    expect(flagCandidates([candidate("BANK", { financial: true, debtEquity: 8, fscore: 2 })], null)).toEqual([[]]);
  });

  it("warns of one-off profits, unexplained drops and thin history, without excluding", () => {
    const group = [
      candidate("ONEOFF", { unusualShare: 0.35 }),
      candidate("SMALLONEOFF", { unusualShare: 0.3 }),
      candidate("DROP", {}, { ret1y: -0.45, residualMomentum: -2.5 }),
      candidate("EXPLAINED", {}, { ret1y: -0.45, residualMomentum: -1 }),
      candidate("THIN", { incomeYears: 2 }),
      candidate("BANKONEOFF", { financial: true, unusualShare: 0.5 }),
    ];
    const flags = flagCandidates(group, null);
    expect(flags).toEqual([["one_off_profit"], [], ["unexplained_drop"], [], ["thin_data"], ["one_off_profit"]]);
    expect(flags.every(passesFlags)).toBe(true);
  });
});

describe("value composite", () => {
  it("ranks within an industry, falling back to the sector when it has fewer than 5", () => {
    const group = [
      ...[1, 2, 3, 4, 5].map((i) => candidate(`BIG${i}`, {}, {}, { industry: "Big" })),
      candidate("SMALL1", {}, {}, { industry: "Small", sector: "Tech" }),
      candidate("SMALL2", {}, {}, { industry: "Small", sector: "Tech" }),
      candidate("NONE", {}, {}, { industry: "", sector: "" }),
    ];
    const ranks = peerPercentile(group, [1, 2, 3, 4, 5, 10, 20, 7]);
    expect(ranks.slice(0, 5)).toEqual([0.2, 0.4, 0.6, 0.8, 1]);
    expect(ranks.slice(5, 7)).toEqual([0.5, 1]);
    expect(ranks[7]).toBeNaN();
  });

  it("scores cheaper, better and stronger companies higher", () => {
    const group = [
      candidate("CHEAP", { ebitEv: 0.15, ebitEvNorm: 0.14, netIncomeTtm: 5_000e7, earningsYieldNorm: 0.09, fcfYield: 0.08, peVsHistory: 0.5 }),
      candidate("MID"),
      candidate("DEAR", { ebitEv: 0.02, ebitEvNorm: 0.02, netIncomeTtm: 1_000e7, earningsYieldNorm: 0.02, fcfYield: 0.01, peVsHistory: 1.5 }),
    ];
    const s = scoreNonFinancials(group);
    expect(s.value[0]).toBeGreaterThan(s.value[1]);
    expect(s.value[1]).toBeGreaterThan(s.value[2]);
    expect(s.total[0]).toBeCloseTo(0.4 * s.value[0] + 0.35 * s.quality[0] + 0.1 * s.growth[0] + 0.15 * s.trend[0], 12);
    // Missing P/E history counts as the middle.
    const noHistory = scoreNonFinancials([candidate("A", { peVsHistory: NaN }), candidate("B", { peVsHistory: NaN })]);
    expect(noHistory.value[0]).toBeCloseTo(0.85 * 0.75 + 0.15 * 0.5, 12);
  });

  it("values earnings ex one-offs, and counts the earnings surprise in growth", () => {
    // Same headline profit; ONEOFF's is mostly an asset-sale gain.
    const group = [candidate("CLEAN", { netIncomeTtm: 3_000e7, netIncomeClean: 3_000e7 }), candidate("ONEOFF", { netIncomeTtm: 3_000e7, netIncomeClean: 1_000e7 })];
    const s = scoreNonFinancials(group);
    expect(s.value[0]).toBeGreaterThan(s.value[1]);
    const growth = scoreNonFinancials([candidate("BEAT", { earningsSurprise: 0.01 }), candidate("MISS", { earningsSurprise: -0.01 })]).growth;
    expect(growth[0]).toBeGreaterThan(growth[1]);
    // Missing surprise: growth is the other two inputs alone.
    const missing = scoreNonFinancials([candidate("A", { earningsSurprise: NaN, revenueCagr: 0.2 }), candidate("B", { earningsSurprise: NaN })]).growth;
    expect(missing[0]).toBeCloseTo((1 + 0.75) / 2, 12);
  });

  it("scores financials on P/B per ROE, P/E, ROE and growth, with no growth score", () => {
    const group = [candidate("CHEAPBANK", { financial: true, pb: 1, roe3y: 0.2, pe: 6 }), candidate("DEARBANK", { financial: true, pb: 4, roe3y: 0.12, pe: 30 })];
    const s = scoreFinancials(group);
    expect(s.value[0]).toBeGreaterThan(s.value[1]);
    expect(s.quality[0]).toBeGreaterThan(s.quality[1]);
    expect(s.growth.every(Number.isNaN)).toBe(true);
    expect(s.total[1]).toBeCloseTo(0.45 * s.value[1] + 0.4 * s.quality[1] + 0.15 * s.trend[1], 12);
  });
});

describe("value strategies", () => {
  it("picks by each published rule, only among passing companies with positive EBIT/EV", () => {
    const group = [
      ...Array.from({ length: 18 }, (_, i) => candidate(`N${i}`, { ebitEv: 0.03 + i * 0.001, ebitEvNorm: 0.03 + i * 0.001, roce3y: 0.1, pb: 5, fscore: 5, pe: 40, peVsHistory: 1 })),
      candidate("TOP", { ebitEv: 0.2, ebitEvNorm: 0.2, roce3y: 0.4, pb: 1, fscore: 8, pe: 8, profitCagr: 0.2, ttmGrowth: 0.1, peVsHistory: 0.6 }),
      candidate("FLAGGED", { ebitEv: 0.3, ebitEvNorm: 0.3, roce3y: 0.5 }),
      candidate("NEGATIVE", { ebitEv: -0.1, ebitEvNorm: -0.1 }),
    ];
    const passes = group.map((c) => c.symbol !== "FLAGGED");
    const totals = group.map((c) => (c.symbol === "TOP" ? 0.9 : 0.5));
    const picked = pickStrategies(group, passes, totals);
    const of = (symbol: string) => picked[group.findIndex((c) => c.symbol === symbol)];
    expect(of("TOP")).toEqual(["magic", "acquirer", "piotroski", "garp", "qv", "hist_cheap"]);
    expect(of("FLAGGED")).toEqual([]);
    expect(of("NEGATIVE")).toEqual([]);
    expect(of("N0")).toEqual([]);
  });
});
