"use client";

import { useMemo, useState } from "react";
import "./grades.css";
import type { PlanGradesResponse } from "@/contracts/api";
import { formatPrice } from "@/core/format";
import { MIN_JUDGED_DAYS, type DriftVerdict, type SetupDrift } from "@/core/plan/drift";
import { signedR } from "@/core/plan/evidence";
import type { GradeSummary, GradedIdea } from "@/core/plan/grade";
import { SCREEN_MAP } from "@/core/screener/screens";
import { usePlanFeed } from "@/client/planFeed";
import { Button, DataTable, EmptyState, InfoTip, Pill, ProgressRing, Section, Stat, StatRow, toneOf } from "./kit";

// The graded plan (#34) in the Plan tab, under the sealed plan: every sealed
// idea settled at its exit on the stored bars, the default book followed,
// slippage against the sealed price, and each setup's live record against its
// backtest with the drift test's verdict. The rules are in src/core/plan/grade.ts
// and drift.ts; this file only shows them. On the UI kit (#147): the record as
// Stats, each setup's verdict as a Pill with its reason behind an ⓘ.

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
  const [showIdeas, setShowIdeas] = useState(false);
  const ready = grades?.status === "ready" && grades.seals > 0 ? grades : null;
  return (
    <Section
      className="tx-plan-section tx-grades"
      title="Graded"
      meta={ready ? `through ${dayLabel(ready.through)}${ready.asOf !== undefined ? " (as of the day shown)" : ""}` : undefined}
      info={ready ? <GradesNote grades={ready} /> : "Every sealed idea settled at its exit on the stored bars, against its backtest."}
      actions={
        ready ? (
          <Button size="sm" variant="ghost" pressed={showIdeas} onClick={() => setShowIdeas(!showIdeas)}>
            {showIdeas ? "Hide graded ideas" : `Graded ideas (${ready.recent.length})`}
          </Button>
        ) : undefined
      }
    >
      {!grades ? (
        <EmptyState inline kind="loading" title="Grading the sealed plan" />
      ) : grades.status === "computing" ? (
        <EmptyState inline kind="loading" title="Waiting for the evidence" />
      ) : grades.status === "error" ? (
        <EmptyState inline kind="error" title="Couldn't grade">
          {grades.error}
        </EmptyState>
      ) : !ready ? (
        <EmptyState inline title="No seals yet">
          {grades.asOf !== undefined ? "None by the day shown." : "Grading starts with the first seal."}
        </EmptyState>
      ) : (
        <GradesBody grades={ready} showIdeas={showIdeas} />
      )}
    </Section>
  );
}

function GradesNote({ grades }: { grades: Ready }) {
  return (
    <>
      Graded with the rules the setups were tested on: bought at the signal close or the buy-stop, out at the stop, the target, the next open (BTST) or the close after the holding period, net of the
      same costs. Slippage vs plan is the rule&apos;s fill against the price the seal recorded (3:15 PM for the close seal). A setup is demoted when its live days fall short of its backtest by more
      than chance explains: a CUSUM test (k {grades.test.k}, threshold {grades.test.h}) that wrongly demotes an unchanged setup in under 5% of 250-day records. It needs {grades.test.minDays} judged
      days before it says more than &quot;too few&quot;, and comes back when its held-back ideas look like the backtest again. Your own fills are in the journal, not here. The default book is what the
      sealed default sizing (₹5 lakh, 1% risk, 5 slots, no trades open) would have done, after slippage and charges. {grades.notes.join(" ")}
    </>
  );
}

function GradesBody({ grades, showIdeas }: { grades: Ready; showIdeas: boolean }) {
  const { summary, book } = grades;
  const setups = useMemo(
    () => Object.values(grades.drift).sort((a, b) => ORDER.indexOf(a.verdict) - ORDER.indexOf(b.verdict) || b.trades - a.trades || a.screenId.localeCompare(b.screenId)),
    [grades.drift],
  );
  return (
    <div className="tx-stack">
      <SummaryStats summary={summary} book={book} grades={grades} />
      {setups.length > 0 && <SetupTable setups={setups} grades={grades} />}
      {grades.heldBack.ideas > 0 && (
        <p className="tx-grades-line" title="Graded so a setup can earn its way back">
          <Pill tone="neg">Held back</Pill> {plural(grades.heldBack.closed, "idea")} closed
          {grades.heldBack.meanNetR !== null ? `, ${signedR(grades.heldBack.meanNetR)}/trade` : ""}
        </p>
      )}
      {showIdeas && <IdeaTable ideas={grades.recent} />}
    </div>
  );
}

/** The live record at a glance: closed of sealed, net R against expected, won, the default book and slippage. */
function SummaryStats({ summary, book, grades }: { summary: GradeSummary; book: Ready["book"]; grades: Ready }) {
  const since = grades.firstDay !== null ? `since ${dayLabel(grades.firstDay)}` : undefined;
  const waiting = summary.open + summary.pending;
  const rest = [waiting ? `${waiting} open` : "", summary.unfilled ? `${summary.unfilled} not filled` : "", summary.noData ? `${summary.noData} not gradable` : ""].filter(Boolean).join(" · ");
  const { close, final } = grades.byKind;
  if (!summary.ideas)
    return (
      <EmptyState inline title="No ideas sealed">
        Not trading was the plan{since ? ` ${since}` : ""}.
      </EmptyState>
    );
  return (
    <StatRow className="tx-grades-stats" label="Graded plan summary">
      <Stat
        size="sm"
        label="Closed"
        value={
          <span className="tx-plan-won">
            <ProgressRing value={summary.closed} max={summary.ideas} text="" size={18} label={`${summary.closed} of ${summary.ideas} sealed ideas closed`} />
            {summary.closed} of {summary.ideas}
          </span>
        }
        sub={[since, rest].filter(Boolean).join(" · ") || undefined}
      />
      {summary.closed > 0 && (
        <Stat
          size="sm"
          label="Net R / trade"
          value={signedR(summary.meanNetR)}
          tone={toneOf(summary.meanNetR)}
          sub={
            summary.closed < 30 ? (
              <Pill tone="warn" title="Too few trades to say anything about the plan yet">
                too few to judge
              </Pill>
            ) : (
              `expected ${signedR(summary.meanExpectedR)}`
            )
          }
          title={`Against ${signedR(summary.meanExpectedR)} the seals expected`}
        />
      )}
      {summary.closed > 0 && <Stat size="sm" label="Won" value={`${summary.wins}/${summary.closed}`} />}
      {book.trades > 0 && (
        <Stat
          size="sm"
          label="Default book"
          value={rupees(book.pnl)}
          tone={toneOf(book.pnl)}
          sub={[plural(book.closed, "trade"), book.pnlR !== null ? signedR(book.pnlR, 1) : "", book.maxDrawdown > 0 ? `worst ${rupees(-book.maxDrawdown)}` : "", book.open ? `${book.open} open` : ""].filter(Boolean).join(" · ")}
          title={`What the sealed default sizing (₹5 lakh, 1% risk, 5 slots) would have done, after slippage and charges, at ${rupees(book.riskPerTrade)} risk per trade`}
        />
      )}
      {(close.slippageN > 0 || final.slippageN > 0) && (
        <Stat
          size="sm"
          label="Slippage vs plan"
          value={close.slippageN > 0 ? signedR(close.meanSlippageR) : signedR(final.meanSlippageR)}
          sub={[close.slippageN > 0 ? `close seals · ${close.slippageN} fills` : "", final.slippageN > 0 ? `final ${signedR(final.meanSlippageR)} (${final.slippageN})` : "", summary.meanCostR !== null ? `costs ${signedR(-summary.meanCostR)}` : ""]
            .filter(Boolean)
            .join(" · ")}
          title="The rule's fill against the price the seal recorded, in R of the planned risk (more than 0: paid more). Already inside the net R."
        />
      )}
    </StatRow>
  );
}

const VERDICT_TONE: Record<DriftVerdict, "neg" | "warn" | "pos" | "neutral"> = { demoted: "neg", watch: "warn", "in-range": "pos", "too-few": "neutral", "no-trades": "neutral", "no-reference": "neutral" };

function SetupTable({ setups, grades }: { setups: SetupDrift[]; grades: Ready }) {
  return (
    <DataTable dense caption="Each setup's live record against its backtest" className="tx-grades-setups">
      <thead>
        <tr>
          <th className="is-sticky">Setup</th>
          <th className="is-num" title="Closed live trades and the signal days they make up (the test counts days)">
            Live
          </th>
          <th className="is-num" title="Mean net R per live trade, against what its backtest expected">
            R vs expected
          </th>
          <th title={`The drift test's statistic against its threshold (${grades.test.h}); while demoted, the recovery test's`}>Test</th>
          <th>Status</th>
        </tr>
      </thead>
      <tbody>
        {setups.map((setup) => (
          <tr key={setup.screenId} className={`is-${setup.verdict}`}>
            <td className="is-sticky">{screenName(setup.screenId)}</td>
            <td className="is-num">
              {setup.trades} <span className="tx-plan-quiet">/ {setup.days}d</span>
              {setup.waiting ? <span className="tx-plan-quiet"> +{setup.waiting}</span> : null}
            </td>
            <td className="is-num">
              <span className={`tx-tone tone-${toneOf(setup.liveMeanR)}`}>{signedR(setup.liveMeanR)}</span> <span className="tx-plan-quiet">vs {signedR(setup.expectedR)}</span>
            </td>
            <td>
              <span className="tx-grades-test">
                <span className="tx-grades-meter" role="img" aria-label={`${setup.statistic.toFixed(1)} of ${setup.threshold}`}>
                  <i style={{ width: `${Math.min(100, (setup.statistic / setup.threshold) * 100)}%` }} />
                </span>
                <span className="tx-plan-quiet">{setup.statistic.toFixed(1)}</span>
              </span>
            </td>
            <td>
              <span className="tx-grades-status">
                <Pill tone={VERDICT_TONE[setup.verdict]}>
                  {VERDICT[setup.verdict]}
                  {setup.verdict === "too-few" ? ` ${setup.days}/${MIN_JUDGED_DAYS}` : ""}
                </Pill>
                <InfoTip label={`Why: ${screenName(setup.screenId)}`}>{setup.reason}</InfoTip>
              </span>
            </td>
          </tr>
        ))}
      </tbody>
    </DataTable>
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
  if (!ideas.length) return <EmptyState inline title="No sealed ideas in 60 days" />;
  return (
    <DataTable dense caption="Graded ideas, last 60 days" className="tx-grades-ideas">
        <thead>
          <tr>
            <th>Day</th>
            <th>Stock</th>
            <th className="is-num" title="The sealed price → the rule's fill (slippage vs plan in R)">Entry</th>
            <th>Exit</th>
            <th className="is-num">Net R</th>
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
                  {idea.role === "held-back" ? <span className="tx-plan-quiet"> held back</span> : null}
                  <div className="tx-grades-sub">{screenName(idea.screenId)}</div>
                </td>
                <td className="is-num">
                  {formatPrice(idea.plannedEntry)}
                  {grade.entryPrice !== null && Math.abs(grade.entryPrice - idea.plannedEntry) > 1e-9 ? ` → ${formatPrice(grade.entryPrice)}` : ""}
                  {grade.slippageR !== null && Math.abs(grade.slippageR) >= 0.005 ? <span className="tx-plan-quiet"> ({signedR(grade.slippageR)})</span> : null}
                </td>
                <td>
                  {grade.status === "closed" ? (
                    `${EXIT_LABEL[grade.exit!] ?? grade.exit} ${dayLabel(grade.exitDay!)}`
                  ) : grade.status === "open" ? (
                    <span className="tx-plan-quiet">open {grade.markR !== null ? signedR(grade.markR) : ""}</span>
                  ) : (
                    <span className="tx-plan-quiet">{grade.status === "unfilled" ? "not filled" : grade.status === "pending" ? "waiting" : "not gradable"}</span>
                  )}
                </td>
                <td className={grade.netR === null ? "is-num" : `is-num tx-tone tone-${toneOf(grade.netR)}`}>{grade.netR === null ? "—" : signedR(grade.netR)}</td>
              </tr>
            );
          })}
        </tbody>
    </DataTable>
  );
}
