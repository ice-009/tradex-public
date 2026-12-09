import { describe, expect, it } from "vitest";
import { flowSize } from "./flowSize";

const ladder = { z: 1000, s1: 990, costPct: 0.001 }; // ₹11 risk per share with costs
const base = { ladder, budget: 5_000, capital: 500_000, leverage: 5, lot: null };

describe("Flow setup sizing", () => {
  it("sizes cash in shares within the risk budget and capital", () => {
    expect(flowSize({ ...base, instrument: "cash" })).toEqual({ quantity: 454, text: "454 shares" });
    expect(flowSize({ ...base, instrument: "cash", capital: 100_000 })).toEqual({ quantity: 100, text: "100 shares" });
    expect(flowSize({ ...base, instrument: "cash", budget: 5 }).text).toBe("1 share risks ₹11, above your ₹5 budget");
  });

  it("sizes futures in whole lots and says why when one lot is too big", () => {
    expect(flowSize({ ...base, instrument: "futures", lot: 150 })).toEqual({ quantity: 3, text: "3 lots of 150" });
    expect(flowSize({ ...base, instrument: "futures", lot: 500 })).toEqual({ quantity: 0, text: "1 lot risks ₹5,500, above your ₹5,000 budget" });
    expect(flowSize({ ...base, instrument: "futures", lot: 400, budget: 50_000, capital: 50_000, leverage: 5 })).toEqual({
      quantity: 0,
      text: "1 lot is ₹4,00,000 of exposure, above your ₹2,50,000 limit (capital × leverage)",
    });
    expect(flowSize({ ...base, instrument: "futures" }).text).toBe("Lot size unavailable");
    expect(flowSize({ ...base, instrument: "futures", ladder: null }).quantity).toBeNull();
  });
});
