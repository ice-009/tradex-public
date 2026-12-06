import { describe, expect, it } from "vitest";
import type { IndexValuation, ValueCompany, ValueRow, ValueScreen } from "@/core/value/types";
import fixture from "@/test/fixtures/valueScreen.json";
import {
  COMPARE_METRICS,
  bestColumns,
  bestIdeas,
  bubbleRadius,
  croreShort,
  fiscalQuarterLabel,
  fiscalYearLabel,
  ideaLine,
  listLeaders,
  mapGroupOf,
  median,
  nearestPoint,
  quadrantOf,
  quarterlyYoy,
  sectorGrid,
  temperatureIndices,
  temperatureWord,
  themeViews,
  togglePin,
} from "./valueInsights";
import { LIST_ORDER } from "./valueModel";

const screen = fixture as unknown as ValueScreen;
const rows = screen.rows;
const bySymbol = new Map(rows.map((row) => [row.symbol, row]));
const day = (iso: string) => Date.parse(`${iso}T00:00:00Z`);

describe("median", () => {
  it("ignores missing values and averages the middle pair", () => {
    expect(median([3, null, 1, undefined, 2])).toBe(2);
    expect(median([4, 1, 3, 2])).toBe(2.5);
    expect(median([null, Number.NaN])).toBeNull();
  });
});

describe("bestIdeas", () => {
  const ideas = bestIdeas(rows, 6);

  it("picks passing, listed, strategy-backed companies, best score first, one per industry", () => {
    expect(ideas).toHaveLength(6);
    for (const row of ideas) {
      expect(row.passes).toBe(true);
      expect(row.lists.length).toBeGreaterThan(0);
      // No commodity cyclicals or profit-quality warnings in the headline ideas.
      expect(row.cyclical).toBe(false);
      expect(row.lists.some((list) => list !== "cyclical")).toBe(true);
      expect(row.flags.filter((flag) => ["earnings_spike", "one_off_profit", "unexplained_drop", "thin_data"].includes(flag))).toEqual([]);
      expect(row.strategies.length).toBeGreaterThan(0);
    }
    const scores = ideas.map((row) => row.scores.total!);
    expect(scores).toEqual([...scores].sort((a, b) => b - a));
    expect(new Set(ideas.map((row) => row.industry || row.sector)).size).toBe(6);
  });

  it("fills from the same industry when there are too few industries", () => {
    const steel = bestIdeas(rows, 3).map((row) => ({ ...row, industry: "Steel" }));
    expect(bestIdeas(steel, 3)).toHaveLength(3);
  });
});

describe("ideaLine", () => {
  const row = bySymbol.get("HINDZINC")!;

  it("uses the engine's thesis when there is one", () => {
    expect(ideaLine({ ...row, thesis: ["", "Cheapest zinc producer in the world"] })).toBe("Cheapest zinc producer in the world");
  });

  it("builds a line from the numbers when the thesis is missing (an older screen)", () => {
    const line = ideaLine({ ...row, thesis: undefined as unknown as string[] });
    expect(line).toContain(`P/E ${row.pe!.toFixed(1)}`);
    expect(line).toContain("under its usual");
    expect(line).toContain("ROCE 58%");
  });
});

describe("market temperature", () => {
  it("finds Nifty 50, Nifty Bank and a smallcap index, in that order", () => {
    expect(temperatureIndices(screen.indices).map((index) => index.name)).toEqual(["Nifty 50", "Nifty Bank", "Nifty Smallcap 250"]);
    const only = temperatureIndices([{ name: "NIFTY 50", pe: 20, pb: null, dividendYield: null, medianPe10y: 22, percentile: 14, since: 0 } satisfies IndexValuation]);
    expect(only.map((index) => index.name)).toEqual(["NIFTY 50"]);
    const small100 = { ...only[0], name: "Nifty Smallcap 100" };
    expect(temperatureIndices([small100]).map((index) => index.name)).toEqual(["Nifty Smallcap 100"]);
  });

  it("puts a percentile into words", () => {
    expect(temperatureWord(14)).toBe("cheap for its decade");
    expect(temperatureWord(35)).toBe("cheaper than usual");
    expect(temperatureWord(50)).toBe("about usual");
    expect(temperatureWord(70)).toBe("dearer than usual");
    expect(temperatureWord(89)).toBe("dear for its decade");
    expect(temperatureWord(null)).toBe("no history");
  });
});

describe("value map", () => {
  it("colours by the first of the large, mid & small and financials lists, else grey", () => {
    const base = rows[0];
    expect(mapGroupOf({ ...base, lists: ["hist", "core"] })).toBe("core");
    expect(mapGroupOf({ ...base, lists: ["small"] })).toBe("small");
    expect(mapGroupOf({ ...base, lists: ["fin"] })).toBe("fin");
    expect(mapGroupOf({ ...base, lists: ["cyclical"] })).toBe("other");
  });

  it("splits the quadrants at 0.5", () => {
    const at = (value: number | null, quality: number | null) => quadrantOf({ ...rows[0], scores: { ...rows[0].scores, value, quality } });
    expect(at(0.8, 0.8)).toBe("cheap_good");
    expect(at(0.2, 0.8)).toBe("good");
    expect(at(0.8, 0.2)).toBe("cheap");
    expect(at(0.2, 0.2)).toBe("neither");
    expect(at(null, 0.5)).toBeNull();
  });

  it("grows bubble area with market cap", () => {
    expect(bubbleRadius(100, 100)).toBe(16);
    expect(bubbleRadius(25, 100)).toBeCloseTo(3 + 13 * 0.5);
    expect(bubbleRadius(0, 100)).toBe(3);
  });

  it("finds the nearest point within reach", () => {
    const points = [
      { x: 0, y: 0 },
      { x: 10, y: 0 },
      { x: 100, y: 100 },
    ];
    expect(nearestPoint(points, 8, 1)).toBe(1);
    expect(nearestPoint(points, 50, 50)).toBe(-1);
  });
});

describe("sectorGrid", () => {
  it("gives each sector with enough companies its medians, cheapest first", () => {
    const grid = sectorGrid(rows);
    expect(grid.length).toBeGreaterThan(3);
    expect(grid.every((cell) => cell.count >= 3)).toBe(true);
    const values = grid.map((cell) => cell.value ?? -1);
    expect(values).toEqual([...values].sort((a, b) => b - a));
    const tech = grid.find((cell) => cell.sector === "Technology")!;
    const members = rows.filter((row) => row.sector === "Technology");
    expect(tech.count).toBe(members.length);
    expect(tech.passing).toBe(members.filter((row) => row.passes).length);
  });
});

describe("themes", () => {
  it("lists each theme's scored members, best first, and tolerates a screen without themes", () => {
    const views = themeViews([{ id: "it", label: "IT services", index: "Nifty IT", indexPercentile: 23, symbols: ["TCS", "INFY", "NOPE"], medianScore: 0.6, medianPe: 20 }], (s) => bySymbol.get(s));
    expect(views[0].members.map((row) => row.symbol).sort()).toEqual(["INFY", "TCS"]);
    const scores = views[0].members.map((row) => row.scores.total ?? -1);
    expect(scores).toEqual([...scores].sort((a, b) => b - a));
    expect(themeViews(undefined, (s) => bySymbol.get(s))).toEqual([]);
  });
});

describe("compare", () => {
  const pe = COMPARE_METRICS.find((m) => m.key === "pe")!;
  const roce = COMPARE_METRICS.find((m) => m.key === "roce3y")!;
  const pick = (...symbols: string[]) => symbols.map((s) => bySymbol.get(s)!) as ValueRow[];

  it("marks the lowest P/E and the highest ROCE, ties included", () => {
    const stocks = pick("TCS", "INFY", "HCLTECH");
    const pes = stocks.map((row) => row.pe!);
    expect([...bestColumns(stocks, pe)]).toEqual([pes.indexOf(Math.min(...pes))]);
    const roces = stocks.map((row) => row.roce3y!);
    expect([...bestColumns(stocks, roce)]).toEqual([roces.indexOf(Math.max(...roces))]);
    const twins = [stocks[0], stocks[0]];
    expect([...bestColumns(twins, pe)]).toEqual([0, 1]);
  });

  it("marks nothing with fewer than two values", () => {
    expect(bestColumns(pick("TCS"), pe).size).toBe(0);
  });

  it("pins up to four, dropping the oldest, and unpins", () => {
    expect(togglePin(["A", "B", "C", "D"], "E")).toEqual(["B", "C", "D", "E"]);
    expect(togglePin(["A", "B"], "A")).toEqual(["B"]);
  });
});

describe("statement history", () => {
  const q = (iso: string, netIncome: number | null): ValueCompany["quarterly"][number] => ({ end: day(iso), availableFrom: day(iso) + 45 * 86_400_000, estimated: true, revenue: null, netIncome, ebit: null });

  it("compares each quarter's profit with the same quarter a year earlier", () => {
    const yoy = quarterlyYoy([q("2026-09-30", 120), q("2025-09-30", 100), q("2026-06-30", 80), q("2025-06-30", -10), q("2025-12-31", 50)]);
    expect(yoy.map((entry) => entry.end)).toEqual([day("2025-06-30"), day("2025-09-30"), day("2025-12-31"), day("2026-06-30"), day("2026-09-30")]);
    const byEnd = new Map(yoy.map((entry) => [entry.end, entry.yoy]));
    expect(byEnd.get(day("2026-09-30"))).toBeCloseTo(0.2);
    expect(byEnd.get(day("2026-06-30"))).toBeNull(); // a loss a year earlier
    expect(byEnd.get(day("2025-12-31"))).toBeNull(); // nothing a year earlier
  });

  it("labels Indian fiscal years and quarters", () => {
    expect(fiscalYearLabel(day("2026-03-31"))).toBe("FY26");
    expect(fiscalYearLabel(day("2025-12-31"))).toBe("FY25");
    expect(fiscalQuarterLabel(day("2026-09-30"))).toBe("Q2 FY27");
    expect(fiscalQuarterLabel(day("2026-03-31"))).toBe("Q4 FY26");
    expect(fiscalQuarterLabel(day("2025-12-31"))).toBe("Q3 FY26");
  });

  it("writes crore with a real minus sign and lakh crore above 1,00,000", () => {
    expect(croreShort(227_364)).toBe("2.27 L cr");
    expect(croreShort(12_345)).toBe("12,345 cr");
    expect(croreShort(-45)).toBe("−45 cr");
    expect(croreShort(null)).toBe("–");
  });
});

describe("listLeaders", () => {
  it("counts each list and gives its best three", () => {
    const leaders = listLeaders(rows, LIST_ORDER, 3);
    expect(leaders.map((entry) => entry.list)).toEqual(LIST_ORDER);
    for (const { list, count, leaders: top } of leaders) {
      expect(count).toBe(rows.filter((row) => row.lists.includes(list)).length);
      expect(top.length).toBe(Math.min(3, count));
    }
  });
});
