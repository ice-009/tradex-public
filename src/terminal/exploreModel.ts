// Pure helpers for Explore, Compare and Day High/Low (#148): the geometry of
// their small graphics (plan bar, score bar, factor dots) and the tone of their
// state pills. No React and no DOM, so they are unit-tested in node
// (exploreModel.test.ts); the panels stay thin.

import type { Tone } from "./kit";

// ------------------------------------------------------------------ plan bar

export interface PlanBar {
  /** Share of the bar from stop to entry (the risk), 0–1. */
  risk: number;
  /** Share from entry to target (the reward), 0–1; 0 for a trailing exit. */
  reward: number;
  /** Reward over risk, or null when it can't be read. */
  rr: number | null;
}

/**
 * The tiny stop · entry · target bar: risk (red) and reward (green) as shares
 * of one bar, so a 3R plan reads as a short red stub and a long green run. A
 * trailing exit (no target) draws risk only; nonsense levels give null.
 */
export function planBar(plan: { entry: number; stop: number; target: number | null }): PlanBar | null {
  const risk = plan.entry - plan.stop;
  if (!Number.isFinite(risk) || risk <= 0) return null;
  if (plan.target === null || !Number.isFinite(plan.target) || plan.target <= plan.entry) return { risk: 1, reward: 0, rr: null };
  const reward = plan.target - plan.entry;
  const total = risk + reward;
  return { risk: risk / total, reward: reward / total, rr: reward / risk };
}

// ------------------------------------------------------------------ score

/** A 0–100 score as a 0–1 fill, clamped. */
export const scoreFill = (total: number) => (Number.isFinite(total) ? Math.min(1, Math.max(0, total / 100)) : 0);

/** The score's grade tone ("good" / "flat" / "bad" in core) as a kit tone. */
export const gradeTone = (tone: "good" | "flat" | "bad"): Tone => (tone === "good" ? "pos" : tone === "bad" ? "neg" : "warn");

// ------------------------------------------------------------------ state pills

/** Market regime → pill tone. */
export function regimeTone(state: string): Tone {
  if (state === "healthy") return "pos";
  if (state === "risk-off") return "neg";
  return "warn";
}

export type ScreenVerdict = "any" | "uptrend" | "downtrend" | "none" | "few";

/** A screen's 5-year verdict as a one-glyph mark and a tone (the words go in the tooltip). */
export function verdictMark(verdict: ScreenVerdict): { mark: string; tone: Tone; short: string } {
  switch (verdict) {
    case "any":
      return { mark: "✓", tone: "pos", short: "any market" };
    case "uptrend":
      return { mark: "↗", tone: "info", short: "uptrends only" };
    case "downtrend":
      return { mark: "↘", tone: "info", short: "downtrends only" };
    case "none":
      return { mark: "✕", tone: "neg", short: "no edge" };
    default:
      return { mark: "?", tone: "neutral", short: "too few trades" };
  }
}

export type HighLowStatus = "live" | "closed" | "no-hub" | "starting" | "error";

/** The Day High/Low scan's state as a pill. */
export function scanPill(status: HighLowStatus): { label: string; tone: Tone } {
  switch (status) {
    case "live":
      return { label: "Live", tone: "pos" };
    case "closed":
      return { label: "Closed", tone: "info" };
    case "no-hub":
      return { label: "No hub", tone: "warn" };
    case "error":
      return { label: "Unavailable", tone: "neg" };
    default:
      return { label: "Starting", tone: "neutral" };
  }
}

/** "48 s" or "2 m 5 s": how often the full sweep runs. */
export const sweepLabel = (ms: number) => (ms < 90_000 ? `${Math.round(ms / 1000)} s` : `${Math.floor(ms / 60_000)} m ${Math.round((ms % 60_000) / 1000)} s`);

// ------------------------------------------------------------------ compare dots

export interface Dot {
  key: string;
  /** 0–1 along the scale. */
  x: number;
  /** Stack level among dots on the same value (0 = on the line). */
  level: number;
}

/**
 * Dots on one shared 0–max scale, one per stock. Stocks with the same points
 * stack upwards (a small beeswarm) instead of hiding each other; the order
 * within a stack is the input order (the ranking), so the leader sits lowest.
 */
export function stackDots(values: ReadonlyArray<{ key: string; value: number }>, max: number): Dot[] {
  const seen = new Map<number, number>();
  return values.map(({ key, value }) => {
    const clamped = max > 0 && Number.isFinite(value) ? Math.min(max, Math.max(0, value)) : 0;
    const level = seen.get(clamped) ?? 0;
    seen.set(clamped, level + 1);
    return { key, x: max > 0 ? clamped / max : 0, level };
  });
}

/** The tallest stack, for sizing a row. */
export const stackHeight = (dots: readonly Dot[]) => dots.reduce((top, dot) => Math.max(top, dot.level + 1), 0);

/** "+4.8%" / "−3.6%": a level against the entry. */
export function pctFrom(value: number, base: number): string {
  if (!Number.isFinite(value) || !Number.isFinite(base) || base === 0) return "";
  const pct = ((value - base) / base) * 100;
  return `${pct >= 0 ? "+" : "−"}${Math.abs(pct).toFixed(1)}%`;
}
