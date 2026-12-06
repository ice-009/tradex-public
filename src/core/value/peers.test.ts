import { describe, expect, it } from "vitest";
import { candidate } from "@/test/valueRows";
import { meanDelivery, peerCheapness, peerLists, peerScope } from "./peers";

describe("value peers", () => {
  const group = [
    ...[1, 2, 3, 4, 5].map((i) => candidate(`M${i}`, { ebitEv: i / 100, marketCap: i * 1e11 }, {}, { industry: "Machinery", sector: "Industrials" })),
    candidate("RARE1", { ebitEv: 0.02, marketCap: 3e11 }, {}, { industry: "Rare", sector: "Industrials" }),
    candidate("LONE", { ebitEv: 0.05 }, {}, { industry: "Lone", sector: "Utilities" }),
    candidate("BANK1", { financial: true, netIncomeTtm: 10e9, marketCap: 100e9 }, {}, { industry: "Banks", sector: "Financial Services" }),
    candidate("BANK2", { financial: true, netIncomeTtm: 5e9, marketCap: 100e9 }, {}, { industry: "Banks", sector: "Financial Services" }),
  ];

  it("ranks EBIT/EV within the industry (sector under 5), and financials on earnings yield", () => {
    const cheap = peerCheapness(group);
    expect(cheap.slice(0, 5)).toEqual([0.2, 0.4, 0.6, 0.8, 1]);
    // "Rare" has one company: ranked in its sector (Industrials: M1–M5 aren't, they have their industry).
    expect(cheap[5]).toBe(1);
    expect(cheap[6]).toBe(1);
    expect(cheap.slice(7)).toEqual([1, 0.5]);
    expect(peerScope(group).slice(4, 7)).toEqual(["industry", "sector", "sector"]);
  });

  it("lists up to 6 industry peers by size, else the sector's", () => {
    const peers = peerLists(group);
    expect(peers[0]).toEqual(["M5", "M4", "M3", "M2"]);
    expect(peers[5]).toEqual(["M5", "M4", "M3", "M2", "M1"]);
    expect(peers[6]).toEqual([]);
    expect(peers[7]).toEqual(["BANK2"]);
  });

  it("means the last 60 sessions' delivery, needing 20", () => {
    const closes = Array.from({ length: 100 }, (_, i) => ({ t: i, c: 1, dp: i < 40 ? 10 : 50 }));
    expect(meanDelivery(closes)).toBeCloseTo(0.5, 12);
    expect(meanDelivery(closes.map((close, i) => (i % 4 === 0 ? close : { t: close.t, c: 1 })))).toBeNaN();
  });
});
