import { describe, expect, it } from "vitest";
import { bounceRule, breakoutRule, jumpInputsAt } from "@/core/screener/jumpCheck";
import type { DailyBar } from "@/core/types";
import { firedWithin } from "./jumpSignals";
import { findSignal, resolveParams, type SignalContext } from "./signals";

const DAY = 86_400_000;
const T0 = Date.UTC(2020, 0, 1);

/** 300 sessions of a steady trend on 1M shares, with a +6% / 4× volume / strong-close day at `at` (−1: none). */
function bars(drift: number, at: number, kind: "breakout" | "bounce" = "breakout"): DailyBar[] {
  const out: DailyBar[] = [];
  let close = 100;
  for (let i = 0; i < 300; i += 1) {
    let c = close * (1 + drift);
    let v = 1_000_000;
    if (i === at) {
      c = close * 1.06;
      v = kind === "breakout" ? 4_000_000 : 1_000_000;
    }
    const l = Math.min(close, c) * 0.995;
    out.push({ t: T0 + i * DAY, o: close, h: c + (c - l) * 0.05, l, c, v });
    close = c;
  }
  return out;
}

describe("the jump check's Lab signals", () => {
  it("firedWithin is 1 on (or within `within` sessions after) a session the rule fired, 0 otherwise, null before 200 sessions", () => {
    const series = bars(0.002, 280);
    expect(breakoutRule(jumpInputsAt(series, 280))).toBe(true);
    expect(firedWithin(series, 280, 1, breakoutRule)).toBe(1);
    expect(firedWithin(series, 279, 1, breakoutRule)).toBe(0);
    expect(firedWithin(series, 281, 1, breakoutRule)).toBe(0);
    expect(firedWithin(series, 284, 5, breakoutRule)).toBe(1);
    expect(firedWithin(series, 285, 5, breakoutRule)).toBe(0);
    expect(firedWithin(series, 150, 1, breakoutRule)).toBeNull();
    expect(firedWithin(series, 280, 1, bounceRule)).toBe(0);
  });

  it("the bounce rule fires on a low-volume pop in a downtrend", () => {
    const series = bars(-0.002, 290, "bounce");
    expect(firedWithin(series, 290, 1, bounceRule)).toBe(1);
    expect(firedWithin(series, 290, 1, breakoutRule)).toBe(0);
  });

  it("both are registered, binary, with a `within` parameter defaulting to the day itself", async () => {
    const series = bars(0.002, 280);
    const ctx: SignalContext = { dates: series.map((bar) => bar.t), symbols: ["X"], bars: new Map([["X", series]]), benchmark: series };
    for (const id of ["jump-breakout", "jump-bounce"]) {
      const signal = findSignal(id)!;
      expect(signal.kind).toBe("binary");
      expect(resolveParams(signal, {})).toEqual({ within: 1 });
      expect(resolveParams(signal, { within: 99 })).toEqual({ within: 20 });
    }
    const values = await findSignal("jump-breakout")!.build(ctx, { within: 1 });
    expect(values(series[280].t, "X")).toBe(1);
    expect(values(series[281].t, "X")).toBe(0);
    expect(values(series[10].t, "X")).toBeNull();
    expect(values(series[280].t, "Y")).toBeNull();
    expect(values(T0 - DAY, "X")).toBeNull();
  });
});
