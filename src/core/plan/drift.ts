import { MIN_TRADES, bucketFor, signedR, type ScreenEvidence } from "./evidence";
import type { GradedIdea } from "./grade";

// Drift detection (issue #34): is a setup's live record still what its
// backtest promised? Pure.
//
// Observations. A setup's live trades are grouped by signal day, as the
// evidence's t-stat does (trades on one day are decided by one market move, so
// they aren't independent): one observation per setup and signal day, its
// trades' mean net R, once every trade of that day has closed (unfilled
// buy-stops aren't trades). Observations enter in the order they completed.
//
// The yardstick is the setup's evidence bucket for the market state it was
// sealed in (the same bucket its expected R came from): per-trade mean μ,
// spread σ and same-day correlation ρ (evidence.ts). A day of m trades has
// mean μ and spread σ·√(ρ + (1 − ρ)/m), so it standardizes to
//
//   z = (day mean − μ) / (σ·√(ρ + (1 − ρ)/m)),  clipped to ±Z_CLIP (one gap day
//                                                can't decide alone)
//
// The test is a one-sided CUSUM for a fall in the mean:
//
//   S ← max(0, S − z − K),  demote when S ≥ H.
//
// K = 0.25 is tuned to a fall of half a day's standard deviation (K = δ/2, the
// log-likelihood-ratio CUSUM for a Gaussian shift of δ = 0.5). H = 12 sets the
// false-alarm rate. In 20,000 simulated records with no drift at all, a setup
// is wrongly demoted within 250 judged days in 3.5% of them with Gaussian days
// and 2.5% with stop/target-shaped trades (−1.05R / +1.95R / time exits, 1–3
// a day); drift.test.ts checks both stay under 5%. Siegmund's approximation
// puts the average run to a false alarm at ~5,700 judged days. The price is
// speed (median judged days to a demotion, same simulation): a fall of 0.5 of a
// day's σ ~40, of 1σ ~16; every trade 1R worse ~15; the edge turned into its
// mirror image (+0.16R → −0.16R a trade) ~70; an edge that merely fades to zero
// ~280. No test can see a small edge vanish quickly: one trade's noise (σ ≈
// 1.3R) is ~8× the edge.
//
// Reversible. While demoted, the setup's ideas are still sealed (as "held
// back", src/core/plan/builder.ts) and graded, and the mirror test runs on
// them — U ← max(0, U + z + K), reinstated when U ≥ H: the held-back ideas
// look like the backtest again rather than like the fallen edge, with the same
// false-reinstatement rate. Nothing is stored: the state is recomputed from
// the ledger every time, so it is the same for every reader and changes only
// when the record does.
//
// Too few. Fewer than MIN_JUDGED_DAYS observations: "not enough live trades
// to judge". The CUSUM can still demote on fewer (H = 12 needs at least five
// days each 3σ below the mean — a broken setup, not noise), but says nothing
// else until then.
//
// No look-ahead: `driftReport(…, before)` uses only observations completed
// before `before` (the plan for day D reads the record through D − 1), and the
// grades themselves read no bar after the day graded (grade.ts).

export const DRIFT_K = 0.25;
export const DRIFT_H = 12;
export const Z_CLIP = 3;
export const MIN_JUDGED_DAYS = 10;
/** Halfway to the threshold: shown as "below expectations". */
export const WATCH_AT = DRIFT_H / 2;

export type DriftVerdict = "no-trades" | "too-few" | "in-range" | "watch" | "demoted" | "no-reference";

export interface DriftObservation {
  /** The signal day and the day its last trade closed. */
  signalDay: number;
  doneDay: number;
  trades: number;
  meanR: number;
  /** The evidence's per-trade mean and this day's expected spread. */
  expectedR: number;
  sd: number;
  z: number;
  /** The CUSUM after this observation: S while in the plan, U while demoted. */
  s: number;
  state: "active" | "demoted";
  event: "demoted" | "reinstated" | null;
}

export interface SetupDrift {
  screenId: string;
  verdict: DriftVerdict;
  /** Closed live trades judged, and judged days (observations). */
  trades: number;
  days: number;
  liveMeanR: number | null;
  expectedR: number | null;
  /** Live trades not yet judged (open, waiting, or their day not complete). */
  waiting: number;
  /** The test's statistic now (S while in the plan, U while demoted) and its threshold. */
  statistic: number;
  threshold: number;
  /** Demoted: the stretch that demoted it. Otherwise the stretch behind the statistic (since it was last zero). */
  run: { from: number; days: number; trades: number; meanR: number; expectedR: number } | null;
  demotedOn: number | null;
  reinstatedOn: number | null;
  /** One line, with the numbers. */
  reason: string;
  path: DriftObservation[];
}

const avg = (values: number[]) => (values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null);
const dayText = (day: number) => new Date(day).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

/** One CUSUM step on a standardized observation (clipped): the fall test while active, the recovery test while demoted. */
export function cusumStep(s: number, z: number, state: "active" | "demoted", k = DRIFT_K): number {
  const clipped = Math.max(-Z_CLIP, Math.min(Z_CLIP, z));
  return state === "active" ? Math.max(0, s - clipped - k) : Math.max(0, s + clipped + k);
}

/** The first observation (1-based) at which the fall test alarms, or null: for checking the false-alarm rate. */
export function firstAlarm(zs: Iterable<number>, h = DRIFT_H, k = DRIFT_K): number | null {
  let s = 0;
  let n = 0;
  for (const z of zs) {
    n += 1;
    s = cusumStep(s, z, "active", k);
    if (s >= h) return n;
  }
  return null;
}

interface DayGroup {
  screenId: string;
  signalDay: number;
  ideas: GradedIdea[];
}

/**
 * Each setup's live record against its evidence. `ideas`: the graded ledger
 * (only `counted` ones are used); `before`: observations must have completed
 * before this day (the plan of day D passes D).
 */
export function driftReport(ideas: readonly GradedIdea[], evidence: Record<string, ScreenEvidence>, before: number): Record<string, SetupDrift> {
  const groups = new Map<string, DayGroup>();
  const waiting = new Map<string, number>();
  for (const idea of ideas) {
    // Seals of the plan's day or later don't exist yet for it.
    if (!idea.counted || idea.grade.status === "no-data" || idea.day >= before) continue;
    const key = `${idea.screenId}:${idea.day}`;
    const group = groups.get(key) ?? { screenId: idea.screenId, signalDay: idea.day, ideas: [] };
    group.ideas.push(idea);
    groups.set(key, group);
  }

  type Pending = { group: DayGroup; doneDay: number; closed: GradedIdea[] };
  const complete: Pending[] = [];
  const noReference = new Set<string>();
  for (const group of groups.values()) {
    const unsettled = group.ideas.filter((idea) => idea.grade.status === "open" || idea.grade.status === "pending");
    const doneDay = Math.max(...group.ideas.map((idea) => idea.grade.exitDay ?? Infinity));
    const closed = group.ideas.filter((idea) => idea.grade.status === "closed");
    if (unsettled.length || !(doneDay < before)) {
      waiting.set(group.screenId, (waiting.get(group.screenId) ?? 0) + group.ideas.filter((idea) => idea.grade.status !== "unfilled").length);
      continue;
    }
    if (closed.length) complete.push({ group, doneDay, closed });
  }
  complete.sort((a, b) => a.doneDay - b.doneDay || a.group.signalDay - b.group.signalDay || a.group.screenId.localeCompare(b.group.screenId));

  const screens = new Set([...groups.values()].map((group) => group.screenId));
  const out: Record<string, SetupDrift> = {};
  for (const screenId of screens) {
    const mine = complete.filter((item) => item.group.screenId === screenId);
    const path: DriftObservation[] = [];
    let state: "active" | "demoted" = "active";
    let s = 0;
    let demotedOn: number | null = null;
    let reinstatedOn: number | null = null;
    // The stretch behind the statistic: the observations since it last left zero.
    let runStart = 0;
    let alarmRun: DriftObservation[] = [];
    for (const { group, doneDay, closed } of mine) {
      const ref = evidence[screenId] ? bucketFor(evidence[screenId], closed[0].state) : null;
      if (!ref || ref.n < MIN_TRADES || ref.mean === null || !(ref.sd && ref.sd > 0)) {
        noReference.add(screenId);
        continue;
      }
      const m = closed.length;
      const rho = ref.dayCorr ?? 0;
      const sd = ref.sd * Math.sqrt(rho + (1 - rho) / m);
      const meanR = avg(closed.map((idea) => idea.grade.netR!))!;
      const z = (meanR - ref.mean) / sd;
      s = cusumStep(s, z, state);
      const alarm = s >= DRIFT_H;
      const event: DriftObservation["event"] = alarm ? (state === "active" ? "demoted" : "reinstated") : null;
      if (alarm && state === "active") demotedOn = doneDay;
      if (alarm && state === "demoted") reinstatedOn = doneDay;
      if (alarm) state = state === "active" ? "demoted" : "active";
      path.push({ signalDay: group.signalDay, doneDay, trades: m, meanR, expectedR: ref.mean, sd, z, s, state, event });
      if (alarm) {
        alarmRun = path.slice(runStart);
        s = 0;
        runStart = path.length;
      } else if (s === 0) runStart = path.length;
    }
    // Shown: while demoted, the stretch that demoted it; else the current stretch while the statistic is up.
    const runSteps = state === "demoted" ? alarmRun : s > 0 ? path.slice(runStart) : [];
    const judged = path;
    const trades = judged.reduce((sum, step) => sum + step.trades, 0);
    const weighted = (pick: (step: DriftObservation) => number) => (trades ? judged.reduce((sum, step) => sum + pick(step) * step.trades, 0) / trades : null);
    const runTrades = runSteps.reduce((sum, step) => sum + step.trades, 0);
    const run = runSteps.length
      ? {
          from: runSteps[0].signalDay,
          days: runSteps.length,
          trades: runTrades,
          meanR: runSteps.reduce((sum, step) => sum + step.meanR * step.trades, 0) / runTrades,
          expectedR: runSteps.reduce((sum, step) => sum + step.expectedR * step.trades, 0) / runTrades,
        }
      : null;
    const entry: SetupDrift = {
      screenId,
      verdict: "in-range",
      trades,
      days: judged.length,
      liveMeanR: weighted((step) => step.meanR),
      expectedR: weighted((step) => step.expectedR),
      waiting: waiting.get(screenId) ?? 0,
      statistic: s,
      threshold: DRIFT_H,
      run,
      demotedOn: state === "demoted" ? demotedOn : null,
      reinstatedOn,
      reason: "",
      path,
    };
    entry.verdict = verdictOf(entry, state, noReference.has(screenId));
    entry.reason = reasonOf(entry);
    out[screenId] = entry;
  }
  return out;
}

function verdictOf(entry: SetupDrift, state: "active" | "demoted", noReference: boolean): DriftVerdict {
  if (state === "demoted") return "demoted";
  if (!entry.days) return noReference ? "no-reference" : "no-trades";
  if (entry.days < MIN_JUDGED_DAYS) return "too-few";
  return entry.statistic >= WATCH_AT ? "watch" : "in-range";
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

function reasonOf(entry: SetupDrift): string {
  const stat = `CUSUM ${entry.statistic.toFixed(1)} of ${entry.threshold}`;
  const overall = entry.trades ? `${plural(entry.trades, "live trade")} on ${plural(entry.days, "day")} averaged ${signedR(entry.liveMeanR)} against ${signedR(entry.expectedR)} expected` : "";
  const run = entry.run;
  const reinstated = entry.reinstatedOn !== null ? ` Reinstated on ${dayText(entry.reinstatedOn)}.` : "";
  switch (entry.verdict) {
    case "no-reference":
      return "No backtest spread to judge it against in the evidence table (too few tested trades in this market, or a table from before grading).";
    case "no-trades":
      return entry.waiting ? `${plural(entry.waiting, "live trade")} still open: none judged yet.` : "No live trades graded yet.";
    case "too-few":
      return `${overall}: not enough live trades to judge (${MIN_JUDGED_DAYS} judged days needed; a demotion needs the CUSUM at ${DRIFT_H}).${reinstated}`;
    case "watch":
      return `Below expectations: ${run ? `since ${dayText(run.from)} ${plural(run.trades, "trade")} averaged ${signedR(run.meanR)} against ${signedR(run.expectedR)} expected` : overall} (${stat}).${reinstated}`;
    case "in-range":
      return `${overall}: within the expected range (${stat}).${reinstated}`;
    case "demoted":
      return `Demoted on ${dayText(entry.demotedOn!)}: ${run ? `from ${dayText(run.from)} ${plural(run.trades, "live trade")} on ${plural(run.days, "day")} averaged ${signedR(run.meanR)} against ${signedR(run.expectedR)} expected` : overall} (CUSUM ≥ ${DRIFT_H}). Its ideas are still graded as "held back"; it comes back when they look like its backtest again (recovery ${entry.statistic.toFixed(1)} of ${DRIFT_H}).`;
  }
}

/** The setups to hold back from the plan, with why (for builder.ts's `demoted`). */
export function demotions(report: Record<string, SetupDrift>): Record<string, string> {
  return Object.fromEntries(
    Object.values(report)
      .filter((entry) => entry.verdict === "demoted")
      .sort((a, b) => a.screenId.localeCompare(b.screenId))
      .map((entry) => [entry.screenId, entry.reason]),
  );
}
