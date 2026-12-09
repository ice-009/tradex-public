// The Flow research gate's decision rules and the quarterly re-test's window rule
// (docs/research/flow-gate.md: the protocol, Addendum A, and "Quarterly re-test"). Pure.
//
// The rules are the registered ones: H1–H4 on V0 in the registered sample, and a sufficiency
// floor below which the verdict is "inconclusive". The v1 study needs ≥ 120 sessions; a quarter
// has about 62, so the quarterly re-test uses its own floor (≥ 40 sessions; the same fill, side and
// half minimums), set in the re-test section before any re-test was run. Each window is judged on
// its own: windows never overlap and are never pooled.

export interface GateMean {
  n: number;
  mean: number | null;
  t: number | null;
}

/** The statistics a decision reads (one row of gate-study's results table). */
export interface GateRow {
  sessions: number;
  filled: number;
  net10: GateMean;
  net15: GateMean;
  twin: { advantage: GateMean };
  halves: { first: GateMean; second: GateMean };
  longs: GateMean;
  shorts: GateMean;
  dailySharpe: { dsr: number | null } | null;
}

export interface GateSufficiency {
  sessions: number;
  fills: number;
  perSide: number;
  perHalf: number;
}

/** Addendum A (engine v1). */
export const V1_SUFFICIENCY: GateSufficiency = { sessions: 120, fills: 100, perSide: 30, perHalf: 20 };
/** The quarterly re-test ("Quarterly re-test" in flow-gate.md). */
export const QUARTER_SUFFICIENCY: GateSufficiency = { sessions: 40, fills: 100, perSide: 30, perHalf: 20 };

export function isSufficient(row: GateRow, rule: GateSufficiency): boolean {
  return (
    row.sessions >= rule.sessions &&
    row.filled >= rule.fills &&
    row.longs.n >= rule.perSide &&
    row.shorts.n >= rule.perSide &&
    row.halves.first.n >= rule.perHalf &&
    row.halves.second.n >= rule.perHalf
  );
}

export function hypotheses(row: GateRow): Record<"H1" | "H2" | "H3" | "H4", boolean> {
  const atLeast = (x: number | null, floor: number) => x !== null && x >= floor;
  return {
    H1: atLeast(row.net10.mean, 0.1) && atLeast(row.net10.t, 2),
    H2: atLeast(row.twin.advantage.mean, 0.1) && atLeast(row.twin.advantage.t, 2),
    H3: [row.halves.first.mean, row.halves.second.mean, row.longs.mean, row.shorts.mean].every((m) => m !== null && m > 0),
    H4: row.net15.mean !== null && row.net15.mean > 0 && (row.dailySharpe?.dsr ?? 0) >= 0.95,
  };
}

export type GateOutcome = "pass" | "fail" | "inconclusive";

export function gateVerdict(row: GateRow, rule: GateSufficiency): GateOutcome {
  if (!isSufficient(row, rule)) return "inconclusive";
  return Object.values(hypotheses(row)).every(Boolean) ? "pass" : "fail";
}

/**
 * Why a re-test window can't be run (null when it can): valid dates, a completed window, and
 * strictly after every window already used (the v1 study and earlier re-tests), so windows
 * never overlap or get pooled.
 */
export function retestWindowProblem(from: string, to: string, used: ReadonlyArray<{ from: string; to: string }>, today: string): string | null {
  const valid = (d: string) => /^\d{4}-\d{2}-\d{2}$/.test(d) && new Date(d + "T00:00:00Z").toISOString().slice(0, 10) === d;
  if (!valid(from) || !valid(to)) return "Use --from and --to as YYYY-MM-DD.";
  if (from > to) return "--from is after --to.";
  if (to >= today) return `--to must be a completed session before today (${today}).`;
  const last = [...used].sort((a, b) => a.to.localeCompare(b.to)).at(-1);
  if (last && from <= last.to)
    return `The window must start after ${last.to}, the end of the last window already tested (${last.from} – ${last.to}): re-tests use new months only and are never pooled.`;
  return null;
}

/** What a re-test verdict means for FLOW_GATE, given the verdict in force. */
export function retestAdvice(outcome: GateOutcome, current: GateOutcome | null): string {
  if (current === "pass")
    return outcome === "pass"
      ? "The edge held this quarter: FLOW_GATE stays at pass."
      : `The edge did not hold (${outcome}): set FLOW_GATE's verdict to "fail" with this window's report, which drops the board to watch mode and alerts off.`;
  return outcome === "pass"
    ? "This window passed, but the gate in force is not a pass: a re-test cannot turn picks on. Record it as evidence; adopting the engine needs a new registered study and forward validation."
    : `This window is ${outcome}; the gate in force is ${current ?? "absent"}, so nothing changes: the board stays a watch list.`;
}
