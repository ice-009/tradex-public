import { describe, expect, it } from "vitest";
import { row } from "@/test/valueRows";
import { riskLines, thesisLines, type NarrativeContext } from "./narrative";

const context: NarrativeContext = { peerScope: "industry", roceYears: 4, unusualShare: 0, incomeYears: 4 };

describe("value thesis and risks", () => {
  it("says why a cheap, high-return company is liked, strongest first", () => {
    const lines = thesisLines(row("GOOD", { peerCheapness: 0.95, roceMin: 0.27, roce3y: 0.3, peVsHistory: 0.6, pe: 12, peHistory: 20, strategies: ["magic", "acquirer"], fcfYield: 0.07 }), context);
    expect(lines).toEqual([
      "Cheapest 10% of its industry on EBIT/EV",
      "ROCE above 25% in each of the last 4 years",
      "P/E 12 against 20 at its recent year-ends (40% below)",
      "Picked by 2 published screens: Magic Formula, Acquirer's Multiple",
    ]);
  });

  it("puts red flags first among the risks, with their numbers", () => {
    const lines = riskLines(row("BAD", { flags: ["levered", "one_off_profit"], debtEquity: 1.4, quarterProfitYoy: -0.22, cyclical: true }), { ...context, unusualShare: 0.35 });
    expect(lines).toEqual(["Debt is 1.4× equity", "Unusual items are 35% of pre-tax profit", "Profit fell 22% YoY last quarter", "Commodity-linked industry: profits swing with prices"]);
  });

  it("always gives at least two lines, filling in with plainer facts", () => {
    const plain = row("PLAIN", { peerCheapness: 0.5, roce3y: 0.12, roceMin: 0.1, strategies: [], fcfYield: 0.02, maxDrawdown3y: -0.1, beta1y: 0.9 });
    expect(thesisLines(plain, context)).toEqual(["P/E 15", "Composite score 60/100 among non-financial companies"]);
    expect(riskLines(plain, context)).toEqual(["Annual volatility 25%", "Read the latest results and filings before buying"]);
    const financial = thesisLines(row("BANK", { financial: true, roe3y: 0.18, peerCheapness: 0.92 }), { ...context, peerScope: "sector" });
    expect(financial.slice(0, 2)).toEqual(["Cheapest 10% of its sector on earnings yield", "ROE 18% on average over 3 years"]);
  });
});
