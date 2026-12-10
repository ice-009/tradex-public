import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { themeTokens } from "@/test/themeTokens";
import { cx, divergingBar, groupRuns, nextTab, passedCount, placePopover, revealOffset, ringShare, signed, sparkPoints, toneOf } from "./logic";

describe("cx", () => {
  it("joins the truthy class names", () => {
    expect(cx("a", false, null, undefined, "", "b")).toBe("a b");
  });
});

describe("groupRuns (Select option groups)", () => {
  it("keeps the order and groups only neighbours", () => {
    const runs = groupRuns([{ v: 1 }, { v: 2, group: "A" }, { v: 3, group: "A" }, { v: 4, group: "B" }, { v: 5, group: "A" }]);
    expect(runs.map((run) => [run.group, run.options.map((option) => option.v)])).toEqual([
      [undefined, [1]],
      ["A", [2, 3]],
      ["B", [4]],
      ["A", [5]],
    ]);
  });
});

describe("tones and signs", () => {
  it("colours by direction only", () => {
    expect(toneOf(0.4)).toBe("pos");
    expect(toneOf(-2)).toBe("neg");
    expect(toneOf(0)).toBe("neutral");
    expect(toneOf(null)).toBe("neutral");
    expect(toneOf(Number.NaN)).toBe("neutral");
  });
  it("signs with a real minus and never shows −0", () => {
    expect(signed(1.2)).toBe("+1.20");
    expect(signed(-0.5, 1)).toBe("−0.5");
    expect(signed(-0.001)).toBe("0.00");
  });
});

describe("nextTab", () => {
  const all = [true, true, true];
  it("moves with the arrows and wraps", () => {
    expect(nextTab(0, "ArrowRight", all)).toBe(1);
    expect(nextTab(2, "ArrowRight", all)).toBe(0);
    expect(nextTab(0, "ArrowLeft", all)).toBe(2);
  });
  it("jumps with Home and End", () => {
    expect(nextTab(1, "Home", all)).toBe(0);
    expect(nextTab(1, "End", all)).toBe(2);
  });
  it("skips disabled tabs", () => {
    expect(nextTab(0, "ArrowRight", [true, false, true])).toBe(2);
    expect(nextTab(1, "Home", [false, true, true])).toBe(1);
    expect(nextTab(0, "End", [true, true, false])).toBe(1);
  });
  it("ignores other keys and an all-disabled strip", () => {
    expect(nextTab(0, "Enter", all)).toBeNull();
    expect(nextTab(0, "ArrowRight", [false, false])).toBeNull();
  });
});

describe("revealOffset", () => {
  it("leaves a visible tab alone", () => {
    expect(revealOffset(0, 300, 100, 60)).toBe(0);
  });
  it("scrolls just enough to show a tab past either edge", () => {
    expect(revealOffset(0, 300, 280, 60)).toBe(56);
    expect(revealOffset(200, 300, 150, 60)).toBe(134);
    expect(revealOffset(50, 300, 10, 60)).toBe(0);
  });
});

describe("placePopover", () => {
  const view = { width: 1000, height: 800 };
  const tip = { width: 200, height: 100 };
  it("opens under the button, aligned to its left edge", () => {
    expect(placePopover({ left: 100, top: 100, width: 20, height: 20 }, tip, view)).toEqual({ left: 96, top: 126, side: "below" });
  });
  it("flips above when there is no room below", () => {
    expect(placePopover({ left: 100, top: 740, width: 20, height: 20 }, tip, view)).toEqual({ left: 96, top: 634, side: "above" });
  });
  it("stays inside the window at the right edge and on a phone", () => {
    expect(placePopover({ left: 980, top: 100, width: 20, height: 20 }, tip, view).left).toBe(792);
    expect(placePopover({ left: 10, top: 100, width: 20, height: 20 }, { width: 374, height: 100 }, { width: 390, height: 800 }).left).toBe(8);
  });
});

describe("graphics", () => {
  it("grows a diverging bar from the centre", () => {
    expect(divergingBar(1, 2)).toEqual({ left: 50, width: 25, tone: "pos" });
    expect(divergingBar(-2, 2)).toEqual({ left: 0, width: 50, tone: "neg" });
    expect(divergingBar(-9, 2)).toEqual({ left: 0, width: 50, tone: "neg" });
    expect(divergingBar(0, 2)).toEqual({ left: 50, width: 0, tone: "neutral" });
    expect(divergingBar(1, 0).width).toBe(0);
  });
  it("clamps a ring's share", () => {
    expect(ringShare(3, 5)).toBe(0.6);
    expect(ringShare(7, 5)).toBe(1);
    expect(ringShare(1, 0)).toBe(0);
  });
  it("draws a sparkline inside its box, flat when every value is the same", () => {
    expect(sparkPoints([1, 2, 3], 10, 10)).toBe("1,9 5,5 9,1");
    expect(sparkPoints([5, 5], 10, 10)).toBe("1,5 9,5");
    expect(sparkPoints([5], 10, 10)).toBe("");
  });
  it("counts passing checks", () => {
    expect(passedCount([{ label: "a", state: "pass" }, { label: "b", state: "hold" }, { label: "c", state: "pass" }])).toBe(2);
  });
});

// Kit class names are the kit's own: a rule elsewhere with the same name (globals.css had
// .tx-stats and .tx-field) would restyle every kit component that uses it.
describe("kit class names", () => {
  const kit = readFileSync(path.resolve(__dirname, "kit.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  const globals = readFileSync(path.resolve(__dirname, "../../app/globals.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  // Classes the kit deliberately builds on (Button on .tx-btn*, Field on .tx-input, busy on .tx-spinner).
  const SHARED = new Set(["tx-btn", "tx-btn-ghost", "tx-btn-sm", "tx-input", "tx-spinner"]);
  const classes = (css: string) => new Set([...css.matchAll(/\.(tx-[a-z0-9-]+)/g)].map((match) => match[1]));
  it("defines no class that globals.css also styles", () => {
    const global = classes(globals);
    expect([...classes(kit)].filter((name) => !SHARED.has(name) && global.has(name))).toEqual([]);
  });
});

// The kit's and Flow's styles use tokens only: a literal colour would ignore the theme.
describe("kit styles use tokens", () => {
  const files = ["kit/kit.css", "flow.css", "flowSetup.css", "explore.css", "shell.css", "pages.css", "sidePanels.css", "alerts.css", "options.css", "sectorRotation.css", "plan.css", "coach.css", "exposure.css", "ledger.css", "grades.css", "ai.css", "chart.css", "trade/trade.css", "replay.css", "aiChat.css", "backtest.css", "lab.css", "labCard.css", "labTrials.css"].map((file) => [file, readFileSync(path.resolve(__dirname, "..", file), "utf8").replace(/\/\*[\s\S]*?\*\//g, "")] as const);
  it.each(files)("%s has no literal colours", (_, css) => {
    expect(css.match(/#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(/gi) ?? []).toEqual([]);
  });
  it.each(files)("%s reads only tokens that globals.css defines", (_, css) => {
    const { dark } = themeTokens();
    const used = [...css.matchAll(/var\((--[\w-]+)/g)].map((match) => match[1]);
    expect(used.filter((name) => !(name in dark))).toEqual([]);
  });
});
