import { describe, expect, it } from "vitest";
import { EARLY_BUY_DROP, earlyBuyLevel, entryPlan, nextResultsSeasons, orderList, planCsv, planPortfolio, resultsSeason, trancheShares } from "./entryPlan";

const day = (iso: string) => Date.parse(`${iso}T00:00:00Z`);
const iso = (key: number) => new Date(key).toISOString().slice(0, 10);

describe("results seasons", () => {
  it("ends 45 days after a quarter, 60 after the March quarter, and names the Indian fiscal quarter", () => {
    expect(iso(resultsSeason(2026, 11).after)).toBe("2027-02-15");
    expect(resultsSeason(2026, 11).quarter).toBe("Q3 FY27");
    expect(iso(resultsSeason(2027, 2).after)).toBe("2027-05-31");
    expect(resultsSeason(2027, 2).quarter).toBe("Q4 FY27");
    expect(resultsSeason(2027, 2).label).toBe("Mar-quarter (full-year)");
    expect(iso(resultsSeason(2026, 5).after)).toBe("2026-08-15");
    expect(resultsSeason(2026, 5).quarter).toBe("Q1 FY27");
    expect(iso(resultsSeason(2026, 8).after)).toBe("2026-11-15");
    expect(resultsSeason(2026, 8).quarter).toBe("Q2 FY27");
  });

  it("picks the next two seasons after the screen (the 2 Dec 2026 research run: mid-Feb and end-May 2027)", () => {
    expect(nextResultsSeasons(day("2026-12-02"), 2).map((s) => iso(s.after))).toEqual(["2027-02-15", "2027-05-31"]);
  });

  it("skips a season that is about to end, but waits for one that is still weeks away", () => {
    // 1 Nov: the Sep-quarter season ends 15 Nov, two weeks out: too close.
    expect(iso(nextResultsSeasons(day("2026-11-01"), 1)[0].after)).toBe("2027-02-15");
    // 10 Oct: the Sep-quarter season is five weeks away.
    expect(iso(nextResultsSeasons(day("2026-10-10"), 1)[0].after)).toBe("2026-11-15");
    // Early January: the Dec quarter's results are still to come.
    expect(iso(nextResultsSeasons(day("2027-01-05"), 1)[0].after)).toBe("2027-02-15");
    // Late March, across the year boundary.
    expect(nextResultsSeasons(day("2027-03-20"), 2).map((s) => iso(s.after))).toEqual(["2027-05-31", "2027-08-15"]);
  });
});

describe("entryPlan", () => {
  it("buys 40% on the screen day, then 30% after each of the next two seasons", () => {
    const plan = entryPlan(day("2026-12-02"));
    expect(plan.map((t) => t.fraction)).toEqual([0.4, 0.3, 0.3]);
    expect(plan.map((t) => iso(t.when))).toEqual(["2026-12-02", "2027-02-15", "2027-05-31"]);
    expect(plan[0].season).toBeNull();
    expect(plan[1].season?.quarter).toBe("Q3 FY27");
  });

  it("puts the early-buy trigger 8% under the screen day's close", () => {
    expect(EARLY_BUY_DROP).toBe(0.08);
    expect(earlyBuyLevel(25_670)).toBeCloseTo(23_616.4, 6);
  });
});

describe("trancheShares", () => {
  it("fills cumulatively so whole shares add up to the total", () => {
    // ₹18,750 at ₹100: 187 shares → 74 / 56 / 57.
    expect(trancheShares(18_750, 100)).toEqual([74, 56, 57]);
    expect(trancheShares(18_750, 100).reduce((a, b) => a + b, 0)).toBe(187);
  });

  it("gives a position that affords one share that share in tranche 1", () => {
    expect(trancheShares(2_000, 1_500)).toEqual([1, 0, 0]);
    // Two shares: one now, none at 70% (floor 1.4 = 1, already bought), the second last.
    expect(trancheShares(3_100, 1_500)).toEqual([1, 0, 1]);
    expect(trancheShares(4_600, 1_500)).toEqual([1, 1, 1]);
  });

  it("buys nothing when one share costs more than the target, or there is no price", () => {
    expect(trancheShares(1_000, 1_500)).toEqual([0, 0, 0]);
    expect(trancheShares(1_000, 0)).toEqual([0, 0, 0]);
    expect(trancheShares(0, 100)).toEqual([0, 0, 0]);
  });

  it("is exact on round numbers despite floating point", () => {
    // 0.4 + 0.3 = 0.7000000000000001; 10 × 0.7 must still be 7.
    expect(trancheShares(1_000, 100)).toEqual([4, 3, 3]);
  });
});

describe("planPortfolio", () => {
  it("sums each tranche's spend and lists what can't be bought", () => {
    const prices: Record<string, number | null> = { A: 100, B: 30_000, C: null };
    const plan = planPortfolio(
      100_000,
      [
        { symbol: "A", weight: 0.5 },
        { symbol: "B", weight: 0.25 },
        { symbol: "C", weight: 0.25 },
      ],
      (symbol) => prices[symbol],
    );
    expect(plan.positions[0].shares).toEqual([200, 150, 150]);
    expect(plan.positions[1].shares).toEqual([0, 0, 0]);
    expect(plan.positions[2].shares).toEqual([0, 0, 0]);
    expect(plan.unaffordable).toEqual(["B"]);
    expect(plan.spent).toEqual([20_000, 15_000, 15_000]);
    expect(plan.planned).toEqual([40_000, 30_000, 30_000]);
  });
});

describe("orderList and planCsv", () => {
  const asOf = Date.UTC(2026, 11, 2);
  const tranches = entryPlan(asOf);
  const prices: Record<string, number> = { TCS: 2522.3, MRF: 140000, HUHTAMAKI: 180 };
  const plan = planPortfolio(
    500_000,
    [
      { symbol: "TCS", weight: 0.5 },
      { symbol: "MRF", weight: 0.2 },
      { symbol: "HUHTAMAKI", weight: 0.3 },
    ],
    (symbol) => prices[symbol] ?? null,
  );

  it("lists only the orders that buy at least one share, with the total", () => {
    const text = orderList(plan, tranches[0], "Tranche 1 (buy now)", asOf);
    const lines = text.split("\n");
    expect(lines[0]).toBe(`Tranche 1 (buy now): 2 orders, ₹${Math.round(plan.spent[0]).toLocaleString("en-IN")} at the 2026-12-02 closes`);
    expect(lines).toContain(`BUY TCS ${plan.positions[0].shares[0]} @ ≈2,522.30 CNC`);
    expect(lines.some((line) => line.includes("MRF"))).toBe(false); // ₹1,00,000 target < one share
    expect(lines.at(-1)).toContain("recheck prices");
  });

  it("exports every holding with its tranche shares as CSV, quoting commas", () => {
    const csv = planCsv(plan, tranches, (symbol) => ({ name: symbol === "TCS" ? "Tata Consultancy Services, Ltd" : symbol, bucket: "Core", sector: "Tech" }));
    const lines = csv.trim().split("\n");
    expect(lines[0]).toBe("symbol,name,bucket,sector,weight,target_inr,price,tranche_1_2026-12-02,tranche_2_2027-02-15,tranche_3_2027-05-31,total_shares,cost_inr");
    expect(lines[1].startsWith('TCS,"Tata Consultancy Services, Ltd",Core,Tech,0.5000,250000,2522.30,')).toBe(true);
    const tcs = plan.positions[0];
    expect(lines[1].endsWith(`,${tcs.shares.reduce((a, b) => a + b, 0)},${Math.round(tcs.shares.reduce((a, b) => a + b, 0) * 2522.3)}`)).toBe(true);
    expect(lines).toHaveLength(4);
  });
});
