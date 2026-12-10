"use client";

import { useEffect, useState } from "react";
import type { EvidenceResponse } from "@/contracts/api";
import { MARKET_PHASES, phaseById } from "@/core/backtest/phases";
import { MIN_T, MIN_TRADES, VERDICT_LABEL, bucketFor, signedR, type EvidenceBucket } from "@/core/plan/evidence";
import type { RunStamp } from "@/core/repro/stamp";
import { SCREENS, SCREEN_MAP } from "@/core/screener/screens";
import { api } from "@/client/api";
import { DataTable, Disclosure, EmptyState, Glyph, InfoTip, Pill, Select, Stat, StatRow, toneOf, type Tone } from "./kit";
import { RunStampBar, type Replay } from "./RunStampBar";
import { day, monthYear } from "./planFormat";

// "How setups are picked": the evidence behind the plan, in a disclosure at
// the foot of the Plan tab (closed by default). The method as four numbers
// (period, stocks, costs, the rule) with the full sentence behind an ⓘ, the
// table of every screen in both market states, and a market-phase picker that
// recomputes it over another period (back to 1994) without changing the plan.

type Ready = Extract<EvidenceResponse, { status: "ready" }>;

export function PlanEvidence({ evidence }: { evidence: Ready }) {
  const { table, costs } = evidence;
  return (
    <Disclosure className="tx-plan-evidence-box" summary="How setups are picked">
      <div className="tx-stack">
        <StatRow label="How setups are picked">
          <Stat size="sm" label="Tested" value={`${monthYear(table.from)} – ${monthYear(table.to)}`} />
          <Stat size="sm" label="Stocks" value={`${table.symbols} F&O`} />
          <Stat size="sm" label="Costs" value={`≈${costs.roundTripPct.toFixed(2)}%`} sub="a round trip" title={costs.label} />
          <Stat size="sm" label="Rule" value={`t > ${MIN_T}`} sub={`≥ ${MIN_TRADES} trades, both halves +`} />
          <InfoTip label="About the evidence">
            Every screen was replayed over {monthYear(table.from)} – {monthYear(table.to)} on {table.symbols} F&amp;O stocks, bought at the signal close (or the buy-stop) and sold at its stop, target or
            time exit, net of costs ({costs.label}, ≈{costs.roundTripPct.toFixed(2)}% a round trip). A setup is used only in the market state where it made money in both the first 60% and the last
            40% of its signals with a t-stat over {MIN_T}. A planning aid, not advice: past results of mechanical rules don&apos;t promise future ones.
          </InfoTip>
        </StatRow>
        <EvidencePeriods evidence={evidence} />
      </div>
    </Disclosure>
  );
}

const CELL_TONE = (bucket: EvidenceBucket): Tone => (bucket.eligible ? "pos" : (bucket.mean ?? 0) < 0 ? "neg" : "neutral");

function BucketCells({ bucket }: { bucket: EvidenceBucket }) {
  return (
    <>
      <td className="is-num">{bucket.n}</td>
      <td className={`is-num tx-tone tone-${CELL_TONE(bucket)}`}>{signedR(bucket.mean)}</td>
      <td className="is-num">{bucket.t === null ? "—" : bucket.t.toFixed(1)}</td>
      <td className="is-num" title={bucket.splitDate ? `Split at ${day(bucket.splitDate)}` : undefined}>
        {signedR(bucket.first.mean)} / {signedR(bucket.last.mean)}
      </td>
      <td>
        {bucket.eligible ? (
          <span className="tx-tone tone-pos" title="Used by the plan in this market">
            <Glyph.check size={14} />
            <span className="tx-sr-only">used</span>
          </span>
        ) : null}
      </td>
    </>
  );
}

function BucketHead() {
  return (
    <>
      <th className="is-num">n</th>
      <th className="is-num">R</th>
      <th className="is-num">t</th>
      <th className="is-num">60% / 40%</th>
      <th title="Passes: used by the plan">Use</th>
    </>
  );
}

const VERDICT_TONE: Record<string, Tone> = { any: "pos", uptrend: "info", downtrend: "info", none: "neg" };

/** "Re-run this" for the evidence: the server computes its stamp again from scratch. */
const replayEvidence =
  (stamp: RunStamp) =>
  async (signal: AbortSignal): Promise<Replay> => {
    const answer = await api.replayEvidence({ stamp }, signal);
    return answer.status === "ready" ? { stamp: answer.stamp, result: { table: answer.table, note: answer.universeNote } } : { error: answer.error };
  };

function EvidenceTableView({ evidence }: { evidence: Ready }) {
  const { table } = evidence;
  const rows = SCREENS.map((screen) => table.screens[screen.id]).filter(Boolean);
  return (
    <>
      <DataTable dense caption="Every screen's evidence in both market states" className="tx-plan-evidence">
        <thead>
          <tr>
            <th className="is-sticky" rowSpan={2}>
              Screen
            </th>
            <th rowSpan={2}>Verdict</th>
            <th colSpan={5} scope="colgroup">
              NIFTY above 200-day
            </th>
            <th colSpan={5} scope="colgroup">
              NIFTY below 200-day
            </th>
            <th className="is-num" rowSpan={2} title="All market states, last 12 months">
              12m
            </th>
            <th rowSpan={2} title="Top third vs bottom third of signals by the screen's score (t ≥ 2 = the score picks better trades)">
              Score
            </th>
          </tr>
          <tr>
            <BucketHead />
            <BucketHead />
          </tr>
        </thead>
        <tbody>
          {rows.map((entry) => {
            const screen = SCREEN_MAP[entry.screenId];
            const score = bucketFor(entry, null).score;
            return (
              <tr key={entry.screenId} title={VERDICT_LABEL[entry.verdict]}>
                <td className="is-sticky">{screen.name}</td>
                <td>
                  <Pill tone={VERDICT_TONE[entry.verdict] ?? "neutral"}>{VERDICT_LABEL[entry.verdict]}</Pill>
                </td>
                <BucketCells bucket={entry.up} />
                <BucketCells bucket={entry.down} />
                <td className={`is-num tx-tone tone-${toneOf(entry.all.recent.mean)}`}>{signedR(entry.all.recent.mean)}</td>
                <td title={score ? `top ${signedR(score.top)} · middle ${signedR(score.mid)} · bottom ${signedR(score.bottom)} (t ${score.t.toFixed(1)})` : "Too few signals"}>
                  {score ? (score.ranks ? "ranks" : "noise") : "—"}
                </td>
              </tr>
            );
          })}
        </tbody>
      </DataTable>
      <p className="tx-plan-foot-line">
        Computed {new Date(evidence.computedAt).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })} in {(evidence.ms / 1000).toFixed(1)} s
        <InfoTip label="About the table">
          n = trades, R = mean net R per trade, t over signal days, first 60% / last 40% of each column&apos;s signals in date order. ✓ = used by the plan in that market. {evidence.universeNote}
        </InfoTip>
      </p>
      {evidence.stamp && (
        <RunStampBar
          key={`${evidence.stamp.hash}:${evidence.stamp.resultHash}`}
          stamp={evidence.stamp}
          result={{ table: evidence.table, note: evidence.universeNote }}
          replay={replayEvidence(evidence.stamp)}
          slow="Replaying every screen over the stored history again from scratch: about 10 seconds."
        />
      )}
    </>
  );
}

/**
 * The evidence over the plan's window (the stored 5 years), or over a market
 * phase picked here (computed on the server in the background, back to 1994).
 * The plan itself always uses the default window.
 */
function EvidencePeriods({ evidence }: { evidence: Ready }) {
  const [phaseId, setPhaseId] = useState("");
  const [answer, setAnswer] = useState<EvidenceResponse | null>(null);
  useEffect(() => {
    const phase = phaseById(phaseId);
    if (!phase) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const poll = async () => {
      const next = await api.evidence({ from: phase.from, to: phase.to }).catch((error: Error): EvidenceResponse => ({ status: "error", error: error.message }));
      if (stopped) return;
      setAnswer(next);
      if (next.status === "computing") timer = setTimeout(poll, 2000);
    };
    void poll();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [phaseId]);
  const phase = phaseById(phaseId);
  const shown = phase && answer?.status === "ready" ? answer : phase ? null : evidence;
  return (
    <>
      <div className="tx-toolbar">
        <Select
          label="Period"
          size="sm"
          value={phaseId}
          options={[{ value: "", label: "Stored 5 years (the plan's)" }, ...MARKET_PHASES.map((p) => ({ value: p.id, label: p.label }))]}
          onChange={(value) => {
            setAnswer(null);
            setPhaseId(value);
          }}
        />
        {phase && (
          <>
            <Pill tone="warn">Not used by the plan</Pill>
            <InfoTip label={`About ${phase.label}`}>{phase.note}</InfoTip>
          </>
        )}
      </div>
      {shown ? (
        <EvidenceTableView evidence={shown} />
      ) : answer?.status === "error" ? (
        <EmptyState inline kind="error" title={`No evidence for ${phase?.label}`}>
          {answer.error}
        </EmptyState>
      ) : (
        <EmptyState inline kind="loading" title={`Replaying ${phase?.label}`}>
          {answer?.status === "computing" && answer.progress.total ? `${answer.progress.done}/${answer.progress.total} sessions` : "From the hub's archive."}
        </EmptyState>
      )}
    </>
  );
}
