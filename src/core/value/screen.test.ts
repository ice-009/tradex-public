import { describe, expect, it } from "vitest";
import golden from "@/test/fixtures/valueGolden.json";
import type { Close, CompanyStatements, ValueInput } from "./inputs";
import { buildValueScreen } from "./screen";

// The whole screen on the golden fixture's 10 real companies: point in time
// (the Time Machine), and the shape the panel relies on.

const DAY = 86_400_000;
const g = golden as unknown as { asOf: number; liquidity: ValueInput["liquidity"]; companies: CompanyStatements[]; days: number[]; closes: Record<string, Array<number | null>>; benchmark: Array<number | null>; restructured: string[] };
const toCloses = (values: Array<number | null>): Close[] => values.flatMap((c, i) => (c === null ? [] : [{ t: g.days[i], c }]));

function input(asOf: number, after: "as-is" | "changed"): ValueInput {
  const bump = (closes: Close[]) => (after === "as-is" ? closes : closes.map((close) => (close.t > asOf ? { ...close, c: close.c * 3 } : close)));
  const companies =
    after === "as-is"
      ? g.companies
      : g.companies.map((company) => ({
          ...company,
          // A quarter filed after the day, with absurd numbers: must not be read.
          quarterly: [{ end: asOf - 10 * DAY, availableFrom: asOf + DAY, values: { netIncome: 1e15, ebit: 1e15 } }, ...company.quarterly],
        }));
  return {
    asOf,
    liquidity: g.liquidity,
    companies,
    closes: new Map(Object.entries(g.closes).map(([symbol, values]) => [symbol, bump(toCloses(values))])),
    benchmark: bump(toCloses(g.benchmark)),
    restructured: new Set(g.restructured),
    indexValuations: [],
    factorCloses: [{ name: "Nifty 500", closes: bump(toCloses(g.benchmark)) }],
  };
}

describe("value screen", () => {
  it("as of a past day uses nothing from after it", () => {
    const day = Date.UTC(2026, 5, 1);
    const a = buildValueScreen(input(day, "as-is"));
    const b = buildValueScreen(input(day, "changed"));
    expect(b).toEqual(a);
    expect(a.asOf).toBeLessThanOrEqual(day);
    expect(a.rows.every((row) => row.fiscalYearEnd + 60 * DAY <= day)).toBe(true);
    expect(a.rows.every((row) => row.ttmThrough === null || row.ttmThrough + 45 * DAY <= day)).toBe(true);
  });

  it("has the shape the panel reads", () => {
    const screen = buildValueScreen(input(g.asOf, "as-is"));
    expect(screen.counts).toMatchObject({ scored: 10 });
    expect(screen.counts.passing).toBe(screen.rows.filter((row) => row.passes).length);
    expect(screen.buckets.map((bucket) => bucket.id)).toEqual(["core", "hist", "fin", "small", "cyc"]);
    expect(screen.profiles.map((profile) => profile.id)).toEqual(["conservative", "balanced", "aggressive"]);
    for (const profile of screen.profiles) {
      if (profile.holdings.length) expect(profile.holdings.reduce((sum, h) => sum + h.weight, 0)).toBeCloseTo(1, 3);
      expect(profile.stats.curve.t.length).toBe(profile.stats.curve.basket.length);
    }
    const totals = screen.rows.map((row) => row.scores.total ?? -1);
    expect(totals).toEqual([...totals].sort((a, b) => b - a));
    expect(screen.factors).toEqual([expect.objectContaining({ name: "Nifty 500" })]);
    expect(screen.rows.find((row) => row.symbol === "VEDL")!.flags).toContain("restructured");
    expect(screen.rows.find((row) => row.symbol === "SBIN")!.ebitEv).toBeNull();
  });

  it("says what it couldn't do", () => {
    const base = input(g.asOf, "as-is");
    const screen = buildValueScreen({ ...base, restructured: null, benchmark: [], closes: new Map([...base.closes].filter(([symbol]) => symbol !== "TCS")), notes: ["from the service"] });
    expect(screen.notes[0]).toBe("from the service");
    expect(screen.notes.join(" ")).toMatch(/restructured/);
    expect(screen.notes.join(" ")).toMatch(/1 liquid company with statements had no daily bars/);
    expect(screen.notes.join(" ")).toMatch(/No NIFTY 500 bars/);
  });
});
