import { describe, expect, it } from "vitest";
import { dip, row } from "@/test/valueRows";
import { buildLists, dipCandidate, dipQuality, LIST_SIZES, markLists } from "./lists";

// The Dip finder's list (issue #113): good businesses pulled back to a support.

const scores = (total: number, quality = 0.5) => ({ value: 0.5, quality, trend: 0.5, growth: 0.5, total });

describe("the dip list", () => {
  it("asks for quality: ROCE 3y ≥ 15% and F-score ≥ 6, or ROE 3y ≥ 14% for financials", () => {
    expect(dipQuality(row("A", { roce3y: 0.15, fscore: 6 }))).toBe(true);
    expect(dipQuality(row("A", { roce3y: 0.149, fscore: 8 }))).toBe(false);
    expect(dipQuality(row("A", { roce3y: 0.3, fscore: 5 }))).toBe(false);
    expect(dipQuality(row("A", { roce3y: null, fscore: 7 }))).toBe(false);
    expect(dipQuality(row("B", { financial: true, roce3y: null, fscore: null, roe3y: 0.14 }))).toBe(true);
    expect(dipQuality(row("B", { financial: true, roe3y: 0.13 }))).toBe(false);
  });

  it("takes quality companies 10–35% off the high in an uptrend, at or turning off a support, clean of flags, not cyclical", () => {
    const ok = row("OK", { dip: dip() });
    expect(dipCandidate(ok)).toBe(true);
    expect(dipCandidate(row("TURN", { dip: dip({ state: "turning", turnedOn: 1 }) }))).toBe(true);
    const off = [
      row("NODIP", { dip: null }),
      row("PULLBACK", { dip: dip({ state: "pullback" }) }),
      row("BROKEN", { dip: dip({ state: "broken" }) }),
      row("KNIFE", { dip: dip({ state: "knife", trendUp: false, offHigh: -0.4 }) }),
      row("SHALLOW", { dip: dip({ offHigh: -0.09 }) }),
      row("DEEP", { dip: dip({ offHigh: -0.36 }) }),
      row("DOWNTREND", { dip: dip({ trendUp: false }) }),
      row("CYC", { cyclical: true, dip: dip() }),
      row("FLAGGED", { passes: false, flags: ["levered"], dip: dip() }),
      ...(["one_off_profit", "unexplained_drop", "earnings_spike", "thin_data"] as const).map((flag) => row(flag, { flags: [flag], dip: dip() })),
      row("WEAK", { roce3y: 0.1, dip: dip() }),
    ];
    for (const r of off) expect(dipCandidate(r), r.symbol).toBe(false);
    expect(dipCandidate(row("EDGE", { dip: dip({ offHigh: -0.35 }) }))).toBe(true);
    expect(dipCandidate(row("EDGE", { dip: dip({ offHigh: -0.1 }) }))).toBe(true);
  });

  it("ranks by the composite, then quality, capped at 25, and marks the rows", () => {
    const rows = [
      row("LOW", { scores: scores(0.4), dip: dip() }),
      row("TIE_LOWQ", { scores: scores(0.7, 0.4), dip: dip() }),
      row("TIE_HIGHQ", { scores: scores(0.7, 0.8), dip: dip() }),
      row("BANK", { financial: true, roe3y: 0.2, strategies: [], scores: scores(0.6), dip: dip({ state: "turning" }) }),
      ...Array.from({ length: 30 }, (_, i) => row(`F${i}`, { scores: scores(0.1 + i / 1000), dip: dip() })),
    ];
    const lists = buildLists(rows);
    expect(lists.dip).toHaveLength(LIST_SIZES.dip);
    expect(lists.dip.slice(0, 4)).toEqual(["TIE_HIGHQ", "TIE_LOWQ", "BANK", "LOW"]);
    expect(buildLists(rows, false).dip).toHaveLength(34);
    markLists(rows, lists);
    expect(rows.find((r) => r.symbol === "BANK")!.lists).toEqual(["fin", "dip"]);
    expect(rows.find((r) => r.symbol === "F0")!.lists).not.toContain("dip");
  });
});
