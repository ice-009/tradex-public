import { describe, expect, it } from "vitest";
import type { DailyBar } from "@/core/types";
import { computeFeatures } from "./features";
import {
  bounceRule,
  breakoutRule,
  classifyJump,
  jumpCheck,
  jumpInputsAt,
  jumpInputsFrom,
  jumpLabel,
  jumpTooltip,
  onResultsDay,
  priorMax,
  priorMedian,
  slidingMedians,
  type JumpInputs,
} from "./jumpCheck";
import { jumpChecks } from "./run";
import { SCREEN_MAP } from "./screens";

const DAY = 86_400_000;
const T0 = Date.UTC(2024, 0, 1);

/**
 * 300 sessions drifting by `drift` a day (0.2% up: an uptrend making new highs;
 * −0.2%: a downtrend), each with a 1% range, closing mid-range, on `volume`
 * shares; then `last` replaces the final session.
 */
function history(drift: number, last: (prev: number) => Partial<DailyBar>, volume = 1_000_000, price = 100): DailyBar[] {
  const bars: DailyBar[] = [];
  let close = price;
  for (let i = 0; i < 299; i += 1) {
    const c = close * (1 + drift);
    bars.push({ t: T0 + i * DAY, o: close, h: c * 1.005, l: c * 0.995, c, v: volume });
    close = c;
  }
  const prev = close;
  bars.push({ t: T0 + 299 * DAY, o: prev, h: prev, l: prev, c: prev, v: volume, ...last(prev) });
  return bars;
}

/** A session up `pct`% closing at `location` of its range, on `x` × the usual volume. */
const day = (pct: number, location: number, x: number, volume = 1_000_000) => (prev: number) => {
  const c = prev * (1 + pct / 100);
  const l = Math.min(prev, c) * 0.99;
  const h = (c - l * (1 - location)) / location;
  return { o: prev, h: location === 1 ? c : h, l, c, v: volume * x };
};

const UP = 0.002;
const DOWN = -0.002;
const last = (bars: DailyBar[]) => bars[bars.length - 1].t;

describe("the jump check's baselines", () => {
  it("priorMedian takes the finite values before `end`, at most `length`, at least `min`", () => {
    const values = [5, 1, NaN, 3, 9, 7];
    expect(priorMedian((j) => values[j], 0, 6, 10, 3)).toBe(5); // 5 1 3 9 7 → 5
    expect(priorMedian((j) => values[j], 0, 6, 3, 2)).toBe(7); // the last 3: 3, 9, 7
    expect(priorMedian((j) => values[j], 0, 6, 4, 4)).toBeNaN(); // NaN, 3, 9, 7: only 3 finite
  });

  it("slidingMedians equals priorMedian at every bar, ties included", () => {
    let seed = 7;
    const next = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
    // Rounded values so the window holds many ties.
    const values = Array.from({ length: 400 }, () => Math.round(next() * 30) * 1000);
    for (const length of [20, 21, 60]) {
      const fast = slidingMedians(values, length);
      for (let j = 0; j < values.length; j += 1) {
        const slow = j >= length ? priorMedian((k) => values[k], 0, j, length, length) : NaN;
        expect(Object.is(fast[j], slow) || fast[j] === slow, `length ${length} bar ${j}`).toBe(true);
      }
    }
    expect([...slidingMedians([1, 2, 3], 5)].every(Number.isNaN)).toBe(true);
  });

  it("priorMax needs `min` sessions in the window", () => {
    const values = [1, 4, 2, 8, 3];
    expect(priorMax((j) => values[j], 0, 5, 3, 3)).toBe(8);
    expect(priorMax((j) => values[j], 0, 5, 10, 6)).toBeNaN();
    expect(priorMax((j) => values[j], 2, 5, 10, 3)).toBe(8);
  });

  it("counts results 0–3 calendar days before the session", () => {
    const session = T0 + 10 * DAY;
    expect(onResultsDay(session, [session])).toBe(true);
    expect(onResultsDay(session, [session - 3 * DAY])).toBe(true);
    expect(onResultsDay(session, [session - 4 * DAY])).toBe(false);
    expect(onResultsDay(session, [session + DAY])).toBe(false);
    expect(onResultsDay(session, undefined)).toBe(false);
  });
});

describe("classifying a session", () => {
  it("breakout: +6% at a new high, above the 200-day, 4× volume, closing near the high", () => {
    const bars = history(UP, day(6, 0.9, 4));
    const check = jumpCheck(bars)!;
    expect(check.label).toBe("breakout");
    expect(check.tone).toBe("positive");
    expect(check.title).toBe("Breakout");
    expect(check.volRatio).toBeCloseTo(4, 9);
    expect(check.closeLocation).toBeCloseTo(0.9, 9);
    expect(check.fromHighPct).toBeGreaterThan(0);
    expect(check.above200).toBe(true);
    expect(check.liquid).toBe(true);
    expect(check.date).toBe(last(bars));
    expect(check.reason).toContain("Up 6.0%");
    expect(check.reason).toContain("volume 4.0× its 20-day median");
    expect(check.evidence).toBe("Breakout on 4.0× volume at a new 52-week high: in 2010–26 these beat the market by +2.7% over 60 sessions (+1.2% over 20, +4.3% over 120).");
    expect(breakoutRule(jumpInputsAt(bars, bars.length - 1))).toBe(true);
  });

  it("a breakout needs every condition", () => {
    expect(jumpCheck(history(UP, day(6, 0.9, 2.9)))!.label).not.toBe("breakout"); // volume
    expect(jumpCheck(history(UP, day(6, 0.7, 4)))!.label).not.toBe("breakout"); // close location
    expect(jumpCheck(history(UP, day(3.9, 0.9, 4)))!.label).toBe("none"); // not a big day
    // 10% or more: the study's rule stops below it.
    const big = jumpCheck(history(UP, day(11, 0.9, 4)))!;
    expect(big.label).toBe("none");
    // Far under the high (a downtrend): not near the 52-week high, and below the 200-day.
    expect(jumpCheck(history(DOWN, day(6, 0.9, 4)))!.label).toBe("none");
  });

  it("results jump: +5% on results with ≥ 3× volume (when it isn't a breakout)", () => {
    const bars = history(DOWN, day(5, 0.6, 3.5));
    const check = jumpCheck(bars, [last(bars) - DAY])!;
    expect(check.label).toBe("results_jump");
    expect(check.tone).toBe("positive");
    expect(check.onResults).toBe(true);
    expect(check.reason).toContain("results 0–3 days before");
    expect(check.evidence).toContain("+2.1% over 60 sessions");
    // A breakout on results stays a breakout.
    const breakout = history(UP, day(6, 0.9, 4));
    expect(jumpCheck(breakout, [last(breakout)])!.label).toBe("breakout");
  });

  it("bounce: +5% below the 200-day on low volume", () => {
    const bars = history(DOWN, day(5, 0.9, 1.2));
    const check = jumpCheck(bars)!;
    expect(check.label).toBe("bounce");
    expect(check.tone).toBe("caution");
    expect(check.above200).toBe(false);
    expect(check.evidence).toContain("trailed the market by 6.3% over 60 sessions");
    expect(bounceRule(jumpInputsAt(bars, bars.length - 1))).toBe(true);
    expect(breakoutRule(jumpInputsAt(bars, bars.length - 1))).toBe(false);
  });

  it("low-volume pop: +5% in an uptrend on low volume (neutral)", () => {
    const check = jumpCheck(history(UP, day(5, 0.9, 1.2)))!;
    expect(check.label).toBe("low_volume_pop");
    expect(check.tone).toBe("neutral");
    expect(check.evidence).toContain("only 1.2× volume");
  });

  it("faded: +5% on normal volume, closing in the bottom half of the range", () => {
    const check = jumpCheck(history(UP, day(5, 0.3, 2)))!;
    expect(check.label).toBe("faded");
    expect(check.tone).toBe("caution");
    expect(check.evidence).toContain("Closed at 30% of the day's range");
  });

  it("big drop: −6%, with the study's line for its size", () => {
    const check = jumpCheck(history(UP, day(-6, 0.2, 2)))!;
    expect(check.label).toBe("big_drop");
    expect(check.tone).toBe("caution");
    expect(check.evidence).toBe("In 2010–26, drops of 5–7% trailed the market by 3.4% over the next 60 sessions.");
    expect(jumpCheck(history(UP, day(-12, 0.2, 2)))!.evidence).toContain("drops of 10% or more trailed the market by 9.2%");
  });

  it("none: an ordinary session, with no evidence line", () => {
    const check = jumpCheck(history(UP, day(1, 0.6, 1)))!;
    expect(check.label).toBe("none");
    expect(check.tone).toBe("none");
    expect(check.title).toBe("");
    expect(check.evidence).toBe("");
    expect(jumpTooltip(check)).toBe("");
  });

  it("an up-day of 10% or more says the study stopped at +10%", () => {
    const check = jumpCheck(history(UP, day(12, 0.9, 1.2)))!;
    expect(check.label).toBe("low_volume_pop");
    expect(check.evidence).toContain("days up 10% or more trailed the market by 3.3%");
  });

  it("an illiquid stock gets its label, a caveat, and no breakout rule", () => {
    // ₹100 × 10,000 shares = ₹0.1 cr a day.
    const bars = history(UP, day(6, 0.9, 4, 10_000), 10_000);
    const check = jumpCheck(bars)!;
    expect(check.label).toBe("breakout");
    expect(check.liquid).toBe(false);
    expect(check.evidence).toContain("this one is outside it");
    expect(breakoutRule(jumpInputsAt(bars, bars.length - 1))).toBe(false);
  });

  it("too little history: no trend or high, so no breakout or bounce", () => {
    const bars = history(UP, day(6, 0.9, 4)).slice(-30);
    const check = jumpCheck(bars)!;
    expect(check.above200).toBeNull();
    expect(check.fromHighPct).toBeNull();
    expect(check.liquid).toBeNull();
    expect(check.label).toBe("none");
    expect(jumpCheck(bars.slice(0, 1))).toBeNull();
  });

  it("the label is the first rule that matches, in the issue's order", () => {
    const base: JumpInputs = { date: T0, close: 100, changePct: 5, volRatio: 1, closeLocation: 0.3, high52Close: 200, sma200: 150, medianValueCr: 10, onResults: false };
    // Below the 200-day, low volume and a weak close: bounce wins over low-volume pop and faded.
    expect(jumpLabel(base)).toBe("bounce");
    expect(jumpLabel({ ...base, sma200: 50 })).toBe("low_volume_pop");
    expect(jumpLabel({ ...base, sma200: 50, volRatio: 2 })).toBe("faded");
    expect(jumpLabel({ ...base, volRatio: 3, onResults: true })).toBe("results_jump");
    expect(jumpLabel({ ...base, changePct: -4 })).toBe("big_drop");
    expect(classifyJump({ ...base, volRatio: NaN }).volRatio).toBeNull();
  });

  it("the tooltip has the label and session, the numbers and the study's line", () => {
    const bars = history(UP, day(6, 0.9, 4));
    const tip = jumpTooltip(jumpCheck(bars)!).split("\n");
    expect(tip[0]).toMatch(/^Breakout · session of \d+ \w{3} \d{4}$/);
    expect(tip[1]).toContain("Up 6.0%");
    expect(tip[2]).toContain("+2.7% over 60 sessions");
    expect(tip[3]).toContain("Signal Lab");
    expect(tip[4]).toContain("not a forecast");
    expect(jumpTooltip(jumpCheck(history(UP, day(5, 0.3, 2)))!).split("\n")).toHaveLength(4); // faded: no Lab line
  });
});

describe("the screener's features give the same inputs", () => {
  it("jumpInputsFrom(computeFeatures) equals jumpInputsAt on the bars", () => {
    for (const bars of [history(UP, day(6, 0.9, 4)), history(DOWN, day(5, 0.9, 1.2)), history(UP, day(-6, 0.2, 2)), history(UP, day(6, 0.9, 4)).slice(-120)]) {
      const fromBars = jumpInputsAt(bars, bars.length - 1)!;
      const fromFeatures = jumpInputsFrom(computeFeatures("X", bars, false));
      for (const key of Object.keys(fromBars) as Array<keyof JumpInputs>) {
        const a = fromBars[key];
        const b = fromFeatures[key];
        if (typeof a === "number" && Number.isNaN(a)) expect(b, key).toBeNaN();
        else if (typeof a === "number") expect(b, key).toBeCloseTo(a, 9);
        else expect(b, key).toBe(a);
      }
    }
  });

  it("the Breakout on volume screen matches exactly when the breakout rule does", () => {
    const screen = SCREEN_MAP["pos-breakout-volume"];
    expect(screen.basis).toBe("eod");
    const ctx = { niftyRet126: 0 };
    const cases = [
      history(UP, day(6, 0.9, 4)),
      history(UP, day(6, 0.9, 2.9)),
      history(UP, day(6, 0.7, 4)),
      history(UP, day(11, 0.9, 4)),
      history(DOWN, day(6, 0.9, 4)),
      history(UP, day(6, 0.9, 4, 10_000), 10_000),
      history(UP, day(-6, 0.2, 2)),
    ];
    const matched = cases.map((bars) => {
      const f = computeFeatures("X", bars, false);
      const screenSays = screen.rules.every((rule) => rule.test(f, ctx));
      expect(screenSays).toBe(breakoutRule(jumpInputsAt(bars, bars.length - 1)));
      return screenSays;
    });
    expect(matched).toEqual([true, false, false, false, false, false, false]);
    const f = computeFeatures("X", cases[0], false);
    expect(screen.tags!(f)).toEqual(["Vol 4.0× median", "New 52w high"]);
    const plan = screen.plan(f);
    expect(plan.entry).toBe(f.close);
    expect(plan.stop).toBeLessThan(f.close);
    expect(plan.target).toBeNull();
  });

  it("jumpChecks keeps the labelled stocks only, with their results days", () => {
    const breakout = computeFeatures("BRK", history(UP, day(6, 0.9, 4)), false);
    const quiet = computeFeatures("QUIET", history(UP, day(1, 0.6, 1)), false);
    const results = computeFeatures("RES", history(DOWN, day(5, 0.6, 3.5)), false);
    const checks = jumpChecks([breakout, quiet, results], (symbol) => (symbol === "RES" ? [results.date] : undefined));
    expect(Object.keys(checks).sort()).toEqual(["BRK", "RES"]);
    expect(checks.BRK.label).toBe("breakout");
    expect(checks.RES.label).toBe("results_jump");
  });
});
