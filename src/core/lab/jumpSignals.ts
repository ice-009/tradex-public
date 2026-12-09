import { HIGH_WINDOW, JUMP_PCT, bounceRule, breakoutRule, jumpInputsAt, type JumpInputs } from "@/core/screener/jumpCheck";
import type { DailyBar } from "@/core/types";
import type { SignalValues } from "./engine";
import type { LabSignal, ParamSpec, SignalContext } from "./signals";

// The jump check's two rules as Lab signals (issue #121), kept out of
// signals.ts (which imports this list) like the momentum and score signals.
// Pure. Both are binary: 1 when the rule fired on the formation day (or, with
// `within` > 1, on any of the last `within` sessions), else 0, so the Lab's
// long–short spread is "fired" minus the rest of the F&O list that day.
//
//   jump-breakout   the study's breakout rule (jumpCheck.ts breakoutRule): a
//                   liquid stock up 4–10%, within 5% of its 52-week closing
//                   high, above its 200-day average, volume ≥ 3× its 20-day
//                   median, closing in the top 20% of its range. Expected sign
//                   positive.
//   jump-bounce     the study's "chase the bounce" rule (bounceRule): up 4–10%
//                   below the 200-day average on < 1.5× volume. Expected sign
//                   negative, so it is tested reversed (`--reverse`: the rest
//                   long, the bounces short).
//
// No value (not ranked) before a stock has the 200 sessions the rules need.
// The same rule as the "Breakout on volume" screen (screen:pos-breakout-volume)
// computed straight from the bars, without the screens' 260-bar window.

const sessions = (key: string, label: string, value: number, min: number, max: number): ParamSpec => ({ key, label, default: value, min, max, integer: true });

/** 1 when `rule` fired on any of bars i − within + 1 … i, 0 when it didn't, null before the rules can be judged. */
export function firedWithin(bars: readonly DailyBar[], i: number, within: number, rule: (x: JumpInputs | null) => boolean): number | null {
  if (i < HIGH_WINDOW.min) return null;
  for (let j = i; j > i - within && j >= HIGH_WINDOW.min; j -= 1) {
    // Only a +4% session can match either rule: skip the rest without computing the baselines.
    const prev = bars[j - 1].c;
    if (!(prev > 0) || (bars[j].c / prev - 1) * 100 < JUMP_PCT) continue;
    if (rule(jumpInputsAt(bars, j))) return 1;
  }
  return 0;
}

/** signals.ts perBar, repeated here so this module needs only types from signals.ts (which imports it). */
function eachBar(ctx: SignalContext, compute: (bars: readonly DailyBar[], i: number) => number | null): SignalValues {
  const series = new Map<string, { bars: readonly DailyBar[]; at: Map<number, number> } | null>();
  return (day, symbol) => {
    let entry = series.get(symbol);
    if (entry === undefined) {
      const bars = ctx.bars.get(symbol);
      entry = bars?.length ? { bars, at: new Map(bars.map((bar, i) => [bar.t, i])) } : null;
      series.set(symbol, entry);
    }
    const i = entry?.at.get(day);
    if (!entry || i === undefined) return null;
    return compute(entry.bars, i);
  };
}

const WITHIN = sessions("within", "Fired within (sessions)", 1, 1, 20);

export const JUMP_SIGNALS: LabSignal[] = [
  {
    id: "jump-breakout",
    name: "Breakout on volume (jump check)",
    group: "built-in",
    kind: "binary",
    summary:
      "1 on a session a liquid stock rose 4–10% within 5% of its 52-week closing high, above its 200-day average, on ≥ 3× its 20-day median volume, closing in the top 20% of its range (the jump check's breakout rule, #121); else 0. On the whole NSE cash market 2010–26 these beat the market by +2.7% over 60 sessions.",
    params: [WITHIN],
    build: (ctx, { within }) => eachBar(ctx, (bars, i) => firedWithin(bars, i, within, breakoutRule)),
  },
  {
    id: "jump-bounce",
    name: "Downtrend bounce on low volume (jump check)",
    group: "built-in",
    kind: "binary",
    summary:
      "1 on a session a liquid stock rose 4–10% below its 200-day average on < 1.5× its 20-day median volume (the jump check's bounce rule, #121); else 0. On the whole NSE cash market 2010–26 these trailed the market by 6.3% over 60 sessions: run it reversed to test avoiding (shorting) them.",
    params: [WITHIN],
    build: (ctx, { within }) => eachBar(ctx, (bars, i) => firedWithin(bars, i, within, bounceRule)),
  },
];
