"use client";

import { Fragment, useMemo, useState } from "react";
import "./grades.css";
import type { PlanGradesResponse } from "@/contracts/api";
import { formatPrice } from "@/core/format";
import { MIN_JUDGED_DAYS, type DriftVerdict, type SetupDrift } from "@/core/plan/drift";
import { signedR } from "@/core/plan/evidence";
import type { GradeSummary, GradedIdea } from "@/core/plan/grade";
import { SCREEN_MAP } from "@/core/screener/screens";
import { usePlanFeed } from "@/client/planFeed";

// The graded plan (#34) in the Plan tab, under the sealed plan: every sealed
// idea settled at its exit on the stored bars, the default book followed,
// slippage against the sealed price, and each setup's live record against its
// backtest with the drift test's verdict. The rules are in src/core/plan/grade.ts
// and drift.ts; this file only shows them.

type Ready = Extract<PlanGradesResponse, { status: "ready" }>;

const dayLabel = (day: number) =>
  new Date(day).toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  });
const screenName = (id: string) => SCREEN_MAP[id]?.name ?? id;
const rupees = (value: number) => `${value < 0 ? "−" : ""}₹${formatPrice(Math.abs(value), 0)}`;
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

const VERDICT: Record<DriftVerdict, string> = {
  demoted: "Demoted",
  watch: "Below expectations",
  "in-range": "In range",
  "too-few": "Too few",
  "no-trades": "No live trades yet",
  "no-reference": "No backtest to compare",
};
const ORDER: DriftVerdict[] = ["demoted", "watch", "in-range", "too-few", "no-trades", "no-reference"];

export function PlanGrades() {
  const grades = usePlanFeed((feed) => feed.grades);
  return (
    <section className="tx-plan-section tx-grades">
      <div className="tx-plan-title">
        GRADED <span className="tx-dim">(every sealed idea at its exit, against its backtest)</span>
        {grades?.status === "ready" && grades.seals > 0 && (
          <span className="tx-plan-slots">
            through {dayLabel(grades.through)}
            {grades.asOf !== undefined ? " (as of the day shown)" : ""}
          </span>
        )}
      </div>
      {!grades ? (
        <div className="tx-plan-empty">Grading the sealed plan…</div>
      ) : grades.status === "computing" ? (
        <div className="tx-plan-empty">Waiting for the evidence table the live record is judged against…</div>
      ) : grades.status === "error" ? (
        <div className="tx-plan-empty">{grades.error}</div>
      ) : !grades.seals ? (
        <div className="tx-plan-empty">
          {grades.asOf !== undefined ? "No plan had been sealed by the day shown: the live record starts with the first seal." : "No seals yet: grading starts with the first sealed plan."}
        </div>
      ) : (
        <GradesBody grades={grades} />
      )}
    </section>
  );
}

function GradesBody({ grades }: { grades: Ready }) {
  const [showIdeas, setShowIdeas] = useState(false);
  const { summary, book } = grades;
  const setups = useMemo(
    () => Object.values(grades.drift).sort((a, b) => ORDER.indexOf(a.verdict) - ORDER.indexOf(b.verdict) || b.trades - a.trades || a.screenId.localeCompare(b.screenId)),
    [grades.drift],
  );
  return (
    <>
      <p className="tx-grades-line">
        <SummaryLine summary={summary} firstDay={grades.firstDay} />
      </p>
      {book.trades > 0 && (
        <p className="tx-grades-line tx-dim" title="What the sealed default sizing (₹5 lakh, 1% risk, 5 slots, no trades open) would have done, trade by trade, after slippage and charges">
          Default book: {plural(book.closed, "trade")} closed, <b className={book.pnl >= 0 ? "is-up" : "is-down"}>{rupees(book.pnl)}</b> net
          {book.pnlR !== null ? ` (${signedR(book.pnlR, 1)} of its ${rupees(book.riskPerTrade)} risk per trade)` : ""}
          {book.maxDrawdown > 0 ? `, worst fall ${rupees(-book.maxDrawdown)}` : ""}
          {book.open ? `, ${book.open} open` : ""}.
        </p>
      )}
      <SlippageLine grades={grades} />
      {setups.length > 0 && <SetupTable setups={setups} grades={grades} />}
      {grades.heldBack.ideas > 0 && (
        <p className="tx-grades-line tx-dim">
          Held back from demoted setups: {plural(grades.heldBack.closed, "idea")} closed
          {grades.heldBack.meanNetR !== null ? `, ${signedR(grades.heldBack.meanNetR)}/trade` : ""} — graded so a setup can earn its way back.
        </p>
      )}
      <div className="tx-ledger-actions">
        <button type="button" className="tx-scr-clear" onClick={() => setShowIdeas(!showIdeas)}>
          {showIdeas ? "Hide the graded ideas" : `Show the graded ideas (${grades.recent.length}, 60 days)`}
        </button>
      </div>
      {showIdeas && <IdeaTable ideas={grades.recent} />}
      {grades.notes.map((note) => (
        <p key={note} className="tx-scr-note">
          {note}
        </p>
      ))}
      <p className="tx-scr-note">
        Graded with the rules the setups were tested on: bought at the signal close or the buy-stop, out at the stop, the target, the next open (BTST) or the close after the holding period, net of the
        same costs. Slippage vs plan is the rule&apos;s fill against the price the seal recorded (3:15 PM for the close seal). A setup is demoted when its live days fall short of its backtest by more
        than chance explains: a CUSUM test (k {grades.test.k}, threshold {grades.test.h}) that wrongly demotes an unchanged setup in under 5% of 250-day records. It needs {grades.test.minDays} judged
        days before it says more than &quot;too few&quot;, and comes back when its held-back ideas look like the backtest again. Your own fills are in the journal, not here.
      </p>
    </>
  );
}

function SummaryLine({ summary, firstDay }: { summary: GradeSummary; firstDay: number | null }) {
  const since = firstDay !== null ? ` since ${dayLabel(firstDay)}` : "";
  if (!summary.ideas) return <>No ideas sealed{since} (not trading was the plan).</>;
  const waiting = summary.open + summary.pending;
  const rest = [waiting ? `${waiting} open` : "", summary.unfilled ? `${summary.unfilled} not filled` : "", summary.noData ? `${summary.noData} not gradable` : ""].filter(Boolean).join(", ");
  if (!summary.closed)
    return (
      <>
        {plural(summary.ideas, "idea")} sealed{since}; none closed yet
        {rest ? ` (${rest})` : ""}.
      </>
    );
  return (
    <>
      <b>{summary.closed}</b> of {plural(summary.ideas, "sealed idea")} closed
      {since}: <b className={(summary.meanNetR ?? 0) >= 0 ? "is-up" : "is-down"}>{signedR(summary.meanNetR)}</b>
      /trade net against {signedR(summary.meanExpectedR)} the seals expected, {summary.wins} won
      {rest ? ` · ${rest}` : ""}
      {summary.closed < 30 ? <span className="tx-dim"> — too few trades to say anything about the plan yet</span> : null}.
    </>
  );
}

function SlippageLine({ grades }: { grades: Ready }) {
  const { close, final } = grades.byKind;
  if (!close.slippageN && !final.slippageN) return null;
  return (
    <p className="tx-grades-line tx-dim" title="The rule's fill against the price the seal recorded, in R of the planned risk (more than 0: paid more). Already inside the net R.">
      Slippage vs plan:{" "}
      {close.slippageN > 0 && (
        <>
          close seals {signedR(close.meanSlippageR)} ({close.slippageN} fills)
        </>
      )}
      {close.slippageN > 0 && final.slippageN > 0 ? " · " : ""}
      {final.slippageN > 0 && (
        <>
          final seals {signedR(final.meanSlippageR)} ({final.slippageN})
        </>
      )}
      {grades.summary.meanCostR !== null ? ` · modelled slippage and charges ${signedR(-grades.summary.meanCostR)}/trade` : ""}.
    </p>
  );
}

function SetupTable({ setups, grades }: { setups: SetupDrift[]; grades: Ready }) {
  return (
    <div className="tx-grades-scroll">
      <table className="tx-ledger-table tx-grades-setups">
        <thead>
          <tr>
            <th>Setup</th>
            <th title="Closed live trades and the signal days they make up (the test counts days)">Live</th>
            <th title="Mean net R per live trade, against what its backtest expected">R/trade vs expected</th>
            <th title={`The drift test's statistic against its threshold (${grades.test.h}); while demoted, the recovery test's`}>Test</th>
            <th>Status</th>
          </tr>
        </thead>
        <tbody>
          {setups.map((setup) => (
            <Fragment key={setup.screenId}>
              <tr className={`is-${setup.verdict}`}>
                <td>{screenName(setup.screenId)}</td>
                <td>
                  {setup.trades} <span className="tx-dim">/ {plural(setup.days, "day")}</span>
                  {setup.waiting ? <span className="tx-dim"> +{setup.waiting} open</span> : null}
                </td>
                <td>
                  <span className={(setup.liveMeanR ?? 0) >= 0 ? "is-up" : "is-down"}>{signedR(setup.liveMeanR)}</span> <span className="tx-dim">vs {signedR(setup.expectedR)}</span>
                </td>
                <td>
                  <span className="tx-grades-meter" aria-label={`${setup.statistic.toFixed(1)} of ${setup.threshold}`}>
                    <i
                      style={{
                        width: `${Math.min(100, (setup.statistic / setup.threshold) * 100)}%`,
                      }}
                    />
                  </span>{" "}
                  <span className="tx-dim">{setup.statistic.toFixed(1)}</span>
                </td>
                <td>
                  <span className={`tx-grades-verdict is-${setup.verdict}`}>{VERDICT[setup.verdict]}</span>
                  {setup.verdict === "too-few" && (
                    <span className="tx-dim">
                      {" "}
                      {setup.days}/{MIN_JUDGED_DAYS}
                    </span>
                  )}
                </td>
              </tr>
              <tr className="tx-grades-reason">
                <td colSpan={5}>{setup.reason}</td>
              </tr>
            </Fragment>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const EXIT_LABEL: Record<string, string> = {
  target: "target",
  stop: "stop",
  time: "time exit",
  "next-open": "next open",
  "same-day": "below stop same day",
};

function IdeaTable({ ideas }: { ideas: GradedIdea[] }) {
  if (!ideas.length) return <p className="tx-scr-note">No sealed ideas in the last 60 days.</p>;
  return (
    <div className="tx-grades-scroll">
      <table className="tx-ledger-table tx-grades-ideas">
        <thead>
          <tr>
            <th>Day</th>
            <th>Stock</th>
            <th title="The sealed price → the rule's fill (slippage vs plan in R)">Entry</th>
            <th>Exit</th>
            <th>Net R</th>
          </tr>
        </thead>
        <tbody>
          {ideas.map((idea) => {
            const { grade } = idea;
            return (
              <tr key={`${idea.seq}:${idea.role}:${idea.symbol}`} className={idea.role === "held-back" ? "is-held" : undefined} title={grade.text}>
                <td>
                  {dayLabel(idea.day)}
                  <div className="tx-grades-sub">{idea.kind} seal</div>
                </td>
                <td title={screenName(idea.screenId)}>
                  <b>{idea.symbol}</b>
                  {idea.role === "held-back" ? <span className="tx-dim"> held back</span> : null}
                  <div className="tx-grades-sub">{screenName(idea.screenId)}</div>
                </td>
                <td>
                  {formatPrice(idea.plannedEntry)}
                  {grade.entryPrice !== null && Math.abs(grade.entryPrice - idea.plannedEntry) > 1e-9 ? ` → ${formatPrice(grade.entryPrice)}` : ""}
                  {grade.slippageR !== null && Math.abs(grade.slippageR) >= 0.005 ? <span className="tx-dim"> ({signedR(grade.slippageR)})</span> : null}
                </td>
                <td>
                  {grade.status === "closed" ? (
                    `${EXIT_LABEL[grade.exit!] ?? grade.exit} ${dayLabel(grade.exitDay!)}`
                  ) : grade.status === "open" ? (
                    <span className="tx-dim">open {grade.markR !== null ? signedR(grade.markR) : ""}</span>
                  ) : (
                    <span className="tx-dim">{grade.status === "unfilled" ? "not filled" : grade.status === "pending" ? "waiting" : "not gradable"}</span>
                  )}
                </td>
                <td className={grade.netR === null ? "" : grade.netR >= 0 ? "is-up" : "is-down"}>{grade.netR === null ? "—" : signedR(grade.netR)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
