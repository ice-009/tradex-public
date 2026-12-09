// The Flow evidence card's numbers (issue #134; docs/flow-board.md). Pure.
//
// The forward record is every pick the live board logged (watch mode included) and its outcome
// once scored after the close. This turns those records into what the card shows: counts, fill
// rate, mean R against the random twin, a day-clustered t (picks on one day share the market's
// move, so they are not independent), by side, month and tag, and one plain sentence on what the
// record can and cannot say yet. The research gate (FLOW_GATE) is separate: it is the registered
// study, and only it can change the board's mode.

import { clusteredMean } from "./gateStats";
import type { FlowGateVerdict, FlowPickRecord } from "./types";

/** Fewer filled picks than this and the forward record is a log, not evidence. */
export const FORWARD_MIN_FILLS = 300;

export interface EvidenceSegment {
  name: string;
  /** Picks logged. */
  picks: number;
  /** Picks with an outcome (scored after the close). */
  scored: number;
  /** Scored picks whose entry filled (the ones with an R). */
  filled: number;
  /** filled ÷ scored; null before any is scored. */
  fillRate: number | null;
  /** Mean net R per filled pick, and the random twins' over the same picks. */
  avgR: number | null;
  avgTwinR: number | null;
  /** Mean of (R − twin R) over filled picks with a twin. */
  advantage: number | null;
  /** Day-clustered t of mean R; null with fewer than two days. */
  t: number | null;
}

const mean = (values: number[]) => (values.length ? values.reduce((a, b) => a + b, 0) / values.length : null);

export function evidenceSegment(name: string, picks: readonly FlowPickRecord[]): EvidenceSegment {
  const scored = picks.filter((p) => p.outcome);
  const filled = scored.filter((p) => p.outcome!.r != null);
  const paired = filled.filter((p) => p.outcome!.twinR != null);
  return {
    name,
    picks: picks.length,
    scored: scored.length,
    filled: filled.length,
    fillRate: scored.length ? filled.length / scored.length : null,
    avgR: mean(filled.map((p) => p.outcome!.r!)),
    avgTwinR: mean(paired.map((p) => p.outcome!.twinR!)),
    advantage: mean(paired.map((p) => p.outcome!.r! - p.outcome!.twinR!)),
    t: clusteredMean(filled.map((p) => ({ cluster: p.day, x: p.outcome!.r! }))).t,
  };
}

export interface ForwardEvidence {
  overall: EvidenceSegment;
  bySide: EvidenceSegment[];
  byMonth: EvidenceSegment[];
  byTag: EvidenceSegment[];
}

export function forwardEvidence(picks: readonly FlowPickRecord[]): ForwardEvidence {
  const months = new Map<string, FlowPickRecord[]>();
  for (const pick of picks) {
    const month = new Date(pick.day).toISOString().slice(0, 7);
    months.set(month, [...(months.get(month) ?? []), pick]);
  }
  return {
    overall: evidenceSegment("All picks", picks),
    bySide: [evidenceSegment("Bullish", picks.filter((p) => p.side === "bull")), evidenceSegment("Bearish", picks.filter((p) => p.side === "bear"))],
    byMonth: [...months].sort(([a], [b]) => a.localeCompare(b)).map(([month, rows]) => evidenceSegment(month, rows)),
    byTag: [
      evidenceSegment("NIFTY agrees", picks.filter((p) => p.tags.niftyAgrees === true)),
      evidenceSegment("Sector agrees", picks.filter((p) => p.tags.sectorAgrees === true)),
      evidenceSegment("Relative volume ≥ 1.5", picks.filter((p) => (p.tags.relVolume ?? 0) >= 1.5)),
    ],
  };
}

const r = (value: number) => `${value < 0 ? "−" : "+"}${Math.abs(value).toFixed(2)}R`;

/** One plain sentence on what the forward record means, given the gate's verdict. */
export function forwardMeaning(overall: EvidenceSegment, gate: FlowGateVerdict | null): string {
  const proven = gate?.verdict === "pass";
  if (!overall.filled)
    return overall.picks
      ? `${overall.picks} picks logged, none filled and scored yet: the forward record says nothing so far.`
      : "No picks logged yet: the forward record says nothing so far.";
  const so = `${overall.filled} filled pick${overall.filled === 1 ? "" : "s"} so far, averaging ${r(overall.avgR!)}`;
  const twin = overall.avgTwinR === null ? "" : ` against ${r(overall.avgTwinR)} for a random entry`;
  if (overall.filled < FORWARD_MIN_FILLS)
    return `${so}${twin}. That is too few to conclude anything: until there are a few hundred fills (about ${FORWARD_MIN_FILLS}), a result this size can be luck either way. Read it as a log, not evidence.`;
  const t = overall.t ?? 0;
  if (t >= 2 && overall.avgR! > 0 && (overall.advantage ?? 0) > 0)
    return `${so}${twin} (day-clustered t ${t.toFixed(1)}). Positive and better than chance so far${proven ? "" : ", but the board only calls picks after the registered study passes; the quarterly re-test decides"}.`;
  if (t <= -2) return `${so}${twin} (day-clustered t ${t.toFixed(1)}). The picks are losing money, clearly beyond luck${proven ? ": the next quarterly re-test should drop the board to watch mode" : ", as the research gate found"}.`;
  return `${so}${twin} (day-clustered t ${t.toFixed(1)}). Not distinguishable from zero: no edge shows.`;
}

/** A day's logged setups and their scored result (the morning brief's Flow line). */
export interface FlowDaySummary {
  day: number;
  setups: number;
  scored: number;
  filled: number;
  avgR: number | null;
  /** The research gate passed for this engine version (else the line says "unproven"). */
  proven: boolean;
}

export function flowDaySummary(day: number, picks: readonly FlowPickRecord[], gate: FlowGateVerdict | null): FlowDaySummary | null {
  const today = picks.filter((p) => p.day === day);
  if (!today.length) return null;
  const s = evidenceSegment("day", today);
  return { day, setups: s.picks, scored: s.scored, filled: s.filled, avgR: s.avgR, proven: gate?.verdict === "pass" };
}

/** "Flow (unproven): 6 setups, 2 filled, −0.40R avg" */
export function flowDayLine(summary: FlowDaySummary): string {
  const parts = [`${summary.setups} setup${summary.setups === 1 ? "" : "s"}`];
  if (summary.filled) parts.push(`${summary.filled} filled, ${r(summary.avgR!)} avg`);
  else if (summary.scored) parts.push("none filled");
  const unscored = summary.setups - summary.scored;
  if (unscored) parts.push(`${unscored} not scored yet`);
  return `Flow${summary.proven ? "" : " (unproven)"}: ${parts.join(", ")}`;
}
