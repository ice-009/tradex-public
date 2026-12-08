import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import type { SupportLevel, ValueDip, ValueRow, ValueScreen } from "@/core/value/types";
import fixture from "@/test/fixtures/valueScreen.json";
import { row } from "@/test/valueRows";
import { LIGHT_THEME, DARK_THEME } from "@/chart/theme";
import { DEFAULT_FILTERS, filterRows, nextSort, sortRows } from "./valueModel";
import { chartSupportLines, dipGroups, dipsAtSupport, distanceWords, ladderScale, meetsDipQuality, nearestSupport, onDipTab, peHistoryWords, supportLabel, volumeWords } from "./valueDipModel";

const screen = fixture as unknown as ValueScreen;

const level = (kind: SupportLevel["kind"], price: number, distance: number, touches = 1): SupportLevel => ({ kind, price, distance, touches });
const dip = (state: ValueDip["state"], overrides: Partial<ValueDip> = {}): ValueDip => ({
  state,
  offHigh: -0.2,
  trendUp: true,
  daysInDip: 30,
  supports: [level("ma200", 98, 0.02)],
  turnedOn: null,
  volumeDryUp: 0.7,
  note: "A note.",
  ...overrides,
});
const good = (symbol: string, d: ValueDip | null, extra: Partial<ValueRow> = {}) =>
  row(symbol, { dip: d, scores: { value: 0.6, quality: 0.7, trend: 0.5, growth: 0.5, total: 0.6 }, ...extra });

describe("support words", () => {
  it("labels each kind, with how often it held", () => {
    expect(supportLabel(level("ma200", 1, 0))).toBe("200-day");
    expect(supportLabel(level("ma50", 1, 0))).toBe("50-day");
    expect(supportLabel(level("swing_low", 1, 0, 3))).toBe("Swing low ×3");
    expect(supportLabel(level("breakout", 1, 0, 1))).toBe("Old breakout");
  });
  it("says above, below or at", () => {
    expect(distanceWords(0.021)).toBe("2.1% above");
    expect(distanceWords(-0.014)).toBe("1.4% below");
    expect(distanceWords(0.0001)).toBe("at it");
  });
  it("finds the nearest support even when the list isn't sorted", () => {
    const d = dip("at_support", { supports: [level("ma200", 90, 0.1), level("swing_low", 99, 0.01, 2), level("ma50", 104, -0.04)] });
    expect(nearestSupport(d)?.kind).toBe("swing_low");
    expect(nearestSupport(null)).toBeNull();
    expect(nearestSupport(dip("pullback", { supports: [] }))).toBeNull();
  });
  it("reads volume and P/E against its own history", () => {
    expect(volumeWords(0.62)).toBe("Selling drying up (0.62× usual volume)");
    expect(volumeWords(1.4)).toBe("Heavy volume (1.40× usual volume)");
    expect(volumeWords(1)).toBe("Normal volume (1.00× usual volume)");
    expect(volumeWords(null)).toBeNull();
    expect(peHistoryWords({ peVsHistory: 0.78, peHistory: 24.1 })).toBe("P/E 0.78× its usual 24.1");
    expect(peHistoryWords({ peVsHistory: null, peHistory: 24 })).toBeNull();
  });
});

describe("dipGroups", () => {
  const rows = [
    good("LISTED_TURN", dip("turning"), { lists: ["dip"] }),
    good("UNLISTED_TURN", dip("turning")),
    good("LISTED_AT", dip("at_support"), { lists: ["dip"], scores: { value: 0.6, quality: 0.7, trend: 0.5, growth: 0.5, total: 0.9 } }),
    good("LISTED_AT2", dip("at_support"), { lists: ["dip"] }),
    good("UNLISTED_AT", dip("at_support")),
    good("PULL_GOOD", dip("pullback")),
    good("PULL_WEAK", dip("pullback"), { scores: { value: 0.6, quality: 0.3, trend: 0.5, growth: 0.5, total: 0.6 } }),
    good("PULL_LEVERED", dip("pullback"), { flags: ["levered"] }),
    good("BROKEN", dip("broken")),
    good("KNIFE", dip("knife"), { flags: ["falling_knife"], passes: false }),
    good("NO_DIP", null),
  ];
  const groups = dipGroups(rows);
  const symbols = (state: string) => groups.find((g) => g.state === state)!.rows.map((r) => r.symbol);

  it("groups in order, best first", () => {
    expect(groups.map((g) => g.state)).toEqual(["turning", "at_support", "pullback", "broken", "knife"]);
  });
  it("takes turning and at-support dips from the engine's list only, and counts the rest", () => {
    expect(symbols("turning")).toEqual(["LISTED_TURN"]);
    expect(symbols("at_support")).toEqual(["LISTED_AT", "LISTED_AT2"]); // higher score first
    expect(groups[0].left).toBe(1);
    expect(groups[1].left).toBe(1);
  });
  it("holds pullbacks, broken supports and knives to the quality bar (a falling-knife flag is allowed)", () => {
    expect(symbols("pullback")).toEqual(["PULL_GOOD"]);
    expect(groups[2].left).toBe(2);
    expect(symbols("broken")).toEqual(["BROKEN"]);
    expect(symbols("knife")).toEqual(["KNIFE"]);
    expect(meetsDipQuality(rows[9])).toBe(true);
    expect(onDipTab(rows[10])).toBe(false);
  });
  it("lists dips at support for the Overview, by score", () => {
    expect(dipsAtSupport(rows).map((r) => r.symbol)).toEqual(["LISTED_AT", "LISTED_TURN", "LISTED_AT2"]);
  });
  it("on the real screen: the 25-name dip list fills the top two groups", () => {
    const real = dipGroups(screen.rows);
    const listed = screen.rows.filter((r) => r.lists.includes("dip"));
    expect(real[0].rows.length + real[1].rows.length).toBe(listed.length);
    expect(real[1].left).toBeGreaterThan(0); // at-support rows off the list: shown in Explore, marked
    for (const g of real) for (const r of g.rows) expect(r.dip?.state).toBe(g.state);
  });
});

describe("ladderScale", () => {
  it("runs from the lowest support to the 52-week high, inside the margins", () => {
    const ladder = ladderScale(100, { offHigh: -0.2, supports: [level("ma200", 98, 0.0204), level("swing_low", 90, 0.111, 3)] });
    expect(ladder.lo).toBe(90);
    expect(ladder.hi).toBeCloseTo(125);
    expect(ladder.high!.x).toBeCloseTo(0.96);
    expect(ladder.supports[1].x).toBeCloseTo(0.04);
    expect(ladder.last.x).toBeCloseTo(0.04 + 0.92 * (10 / 35));
    expect(ladder.supports.map((s) => s.nearest)).toEqual([true, false]);
    // In price order.
    expect(ladder.supports[1].x).toBeLessThan(ladder.supports[0].x);
    expect(ladder.supports[0].x).toBeLessThan(ladder.last.x);
  });
  it("places a support above the price (a broken support) and survives no supports or high", () => {
    const broken = ladderScale(100, { offHigh: -0.3, supports: [level("ma200", 105, -0.048)] });
    expect(broken.supports[0].x).toBeGreaterThan(broken.last.x);
    const bare = ladderScale(100, { offHigh: 0, supports: [] });
    expect(bare.high).toBeNull();
    expect(bare.last.x).toBeGreaterThan(0);
    expect(bare.last.x).toBeLessThan(1);
  });
});

describe("chart lines", () => {
  it("one per support, the nearest emphasised, bad prices dropped", () => {
    const lines = chartSupportLines([level("ma200", 90, 0.1), level("swing_low", 99, 0.01, 3), level("ma50", Number.NaN, 0.2)]);
    expect(lines).toEqual([
      { price: 90, label: "200-day", nearest: false },
      { price: 99, label: "Swing low ×3", nearest: true },
    ]);
  });
  it("the panel's --support token matches the chart theme in both themes", () => {
    const css = readFileSync(path.join(__dirname, "supports.css"), "utf8");
    expect(css).toMatch(new RegExp(`:root \\{ --support: ${DARK_THEME.support}; \\}`));
    expect(css).toMatch(new RegExp(`:root\\[data-theme="light"\\] \\{ --support: ${LIGHT_THEME.support}; \\}`));
  });
});

describe("Explore's dip filter and support column", () => {
  const rows = screen.rows;
  it("filters by dip state, or any dip", () => {
    const turning = filterRows(rows, { ...DEFAULT_FILTERS, hideFlagged: false, dip: "turning" });
    expect(turning.length).toBeGreaterThan(0);
    expect(turning.every((r) => r.dip?.state === "turning")).toBe(true);
    const any = filterRows(rows, { ...DEFAULT_FILTERS, hideFlagged: false, dip: "any" });
    expect(any.length).toBe(rows.filter((r) => r.dip).length);
    expect(filterRows(rows, { ...DEFAULT_FILTERS, hideFlagged: false }).length).toBe(rows.length);
  });
  it("sorts by the nearest support's distance, nearest first, no dip last", () => {
    expect(nextSort({ key: "score", dir: -1 }, "support")).toEqual({ key: "support", dir: 1 });
    const sorted = sortRows(rows, { key: "support", dir: 1 });
    const values = sorted.map((r) => (r.dip?.supports.length ? nearestSupport(r.dip)!.distance : null));
    const known = values.filter((v): v is number => v !== null);
    expect(known).toEqual([...known].sort((a, b) => a - b));
    expect(values.slice(known.length).every((v) => v === null)).toBe(true);
  });
});
