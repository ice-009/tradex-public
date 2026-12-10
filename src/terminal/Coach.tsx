"use client";

import { useEffect, useState } from "react";
import "./coach.css";
import type { CoachResponse, TradesResponse } from "@/contracts/api";
import { MIN_SAMPLE, type Bounds, type CoachReport, type TradeReview } from "@/core/plan/coach";
import { signedR } from "@/core/plan/evidence";
import { SCREEN_MAP } from "@/core/screener/screens";
import { api } from "@/client/api";
import { Button, DataTable, EmptyState, InfoTip, Pill, ProgressRing, Section, toneOf } from "./kit";

// The trade coach (#42) in the Plan tab's journal column: findings with their
// samples, the plan's rules and how often you broke them, and per closed trade
// MAE / MFE, the share of the best price you kept, the hold against the plan
// and your exit against the plan's own. The rules are in
// src/core/plan/coach.ts; this file only shows them. Live only: the journal
// column shows a note instead in the Time Machine. On the UI kit (#147): the
// explanation is behind the section's ⓘ, an empty journal is one quiet line.

const day = (time: number) => new Date(time).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "UTC" });
const plain = (value: number) => `${value.toFixed(2)}R`;
// MAE and MFE are magnitudes (≥ 0): shown without a sign.
/** One figure when the bounds agree to 0.05R, else "low–high". */
const bounds = (value: Bounds) => (value.high - value.low < 0.05 ? plain(value.low) : `${value.low.toFixed(2)}–${plain(value.high)}`);
const share = (value: Bounds | null) => {
  if (!value) return "—";
  const pct = (x: number) => `${Math.round(x * 100)}%`;
  return value.high - value.low < 0.05 ? pct(value.low) : `${pct(value.low)}–${pct(value.high)}`;
};

export function Coach({ trades }: { trades: TradesResponse | null }) {
  const [answer, setAnswer] = useState<CoachResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  // Re-read whenever the journal reloads (a trade taken, edited or closed); the server keeps the report 10 minutes otherwise.
  useEffect(() => {
    if (!trades) return;
    let stopped = false;
    api
      .coach()
      .then((next) => {
        if (stopped) return;
        setAnswer(next);
        setError(null);
      })
      .catch((err: Error) => {
        if (!stopped) setError(err.message);
      });
    return () => {
      stopped = true;
    };
  }, [trades]);

  const report = answer?.status === "ready" ? answer.report : null;
  const reviewed = report && report.closed > 0 ? report : null;
  return (
    <Section
      className="tx-plan-section tx-coach"
      variant="plain"
      title="Coach"
      meta={report ? `${report.closed} closed${report.open ? ` · ${report.open} open` : ""}` : undefined}
      info={reviewed ? <CoachNote report={reviewed} /> : ABOUT}
      actions={
        reviewed ? (
          <Button size="sm" variant="ghost" pressed={open} onClick={() => setOpen(!open)}>
            {open ? "Hide trades" : "Show trades"}
          </Button>
        ) : undefined
      }
    >
      {!answer ? (
        error ? (
          <EmptyState inline kind="error" title="Couldn't read your journal">
            {error}
          </EmptyState>
        ) : (
          <EmptyState inline kind="loading" title="Reviewing your journal" />
        )
      ) : answer.status !== "ready" ? (
        <EmptyState inline kind="error" title="No review">
          {answer.error}
        </EmptyState>
      ) : reviewed ? (
        <CoachBody report={reviewed} open={open} />
      ) : (
        <EmptyState inline className="tx-coach-empty" title="No closed trades yet">
          Reviews start with the first.
        </EmptyState>
      )}
    </Section>
  );
}

const ABOUT = `Once you close trades, the coach shows how far each went against and for you (MAE / MFE), your exit against the plan's own exit, and which of the plan's rules you broke: buying outside 3:15–3:25 PM, moving the stop, taking more lots than it sized, holding past its exit. Findings need at least ${MIN_SAMPLE} closed trades.`;

function CoachNote({ report }: { report: CoachReport }) {
  const { intraday, daily, none } = report.resolution;
  return (
    <>
      R is on the planned risk (planned entry − the stop when you took the trade), before charges. Intervals are 95% t intervals over your trades, which aren&apos;t independent draws (they share
      days and markets), so read them as rough. MAE / MFE: {intraday} on 15-minute candles, {daily} on daily-bar bounds{none ? `, ${none} not measured` : ""}.
      {report.planPending ? ` ${report.planPending} trade${report.planPending === 1 ? "" : "s"} left out of “vs the plan”: its exit hasn't come yet in the stored bars.` : ""} {ABOUT}
    </>
  );
}

const FINDING_PILL = { clear: { tone: "info", text: "Clear" }, unclear: { tone: "neutral", text: "Unclear" } } as const;

function CoachBody({ report, open }: { report: CoachReport; open: boolean }) {
  const closed = report.reviews.filter((review) => review.status === "closed");
  return (
    <>
      {report.findings.every((finding) => finding.mean === null) && (
        <p className="tx-coach-few">
          <ProgressRing value={report.closed} max={MIN_SAMPLE} text={String(report.closed)} label={`${report.closed} of ${MIN_SAMPLE} closed trades`} tone="warn" />
          Findings from {MIN_SAMPLE} closed trades
        </p>
      )}
      <ul className="tx-coach-findings">
        {report.findings.map((finding) => {
          const kind = finding.mean === null ? "few" : finding.clear ? "clear" : "unclear";
          // Too few trades to say anything: one small chip, its sentence behind the ⓘ.
          if (kind === "few")
            return (
              <li key={finding.id} className="is-few" data-finding={finding.id}>
                <span className="tx-coach-chip">
                  {finding.label}
                  <InfoTip label={finding.label}>{finding.text}</InfoTip>
                </span>
              </li>
            );
          return (
            <li key={finding.id} className={`is-${kind}`} data-finding={finding.id}>
              <Pill tone={FINDING_PILL[kind].tone}>{FINDING_PILL[kind].text}</Pill>
              <b>{finding.label}</b>
              <span>{finding.text}</span>
            </li>
          );
        })}
      </ul>
      <DataTable dense caption="The plan's rules, and how often you broke them" className="tx-coach-rules">
        <thead>
          <tr>
            <th>Plan rule</th>
            <th title="Trades that broke it, of those it could be checked on">Broken</th>
            <th className="is-num" title="Trades it couldn't be checked on (hover for why)">
              Unchecked
            </th>
          </tr>
        </thead>
        <tbody>
          {report.rules.map((rule) => (
            <tr key={rule.rule} data-rule={rule.rule}>
              <td className="is-wrap tx-coach-rule">{rule.label}</td>
              <td>
                <span className="tx-coach-broken">
                  <span className="tx-coach-meter" aria-hidden="true">
                    <i style={{ width: `${rule.checked ? (rule.broken / rule.checked) * 100 : 0}%` }} />
                  </span>
                  <span className={rule.broken ? "tx-tone tone-neg" : undefined}>{rule.checked ? `${rule.broken} of ${rule.checked}` : "—"}</span>
                </span>
              </td>
              <td className="is-num" title={rule.why.map((item) => `${item.trades}: ${item.reason}`).join("\n") || undefined}>
                {rule.unchecked || ""}
              </td>
            </tr>
          ))}
        </tbody>
      </DataTable>
      {open && <ReviewTable reviews={closed} />}
    </>
  );
}

function ReviewTable({ reviews }: { reviews: TradeReview[] }) {
  return (
    <DataTable dense caption="Closed trades reviewed" className="tx-coach-trades">
        <thead>
          <tr>
            <th>Closed</th>
            <th className="is-sticky">Stock</th>
            <th className="is-num" title="Your result, before charges">R</th>
            <th className="is-num" title="How far it went against you, R. Two figures: daily-bar bounds (the second counts the whole entry and exit days)">MAE</th>
            <th className="is-num" title="How far it went for you, R">MFE</th>
            <th className="is-num" title="Your exit's move ÷ the MFE (100% = sold at the best price), shown when the MFE was at least 0.5R">Kept</th>
            <th className="is-num" title="Sessions held after the entry session / the plan's exit session">Held</th>
            <th className="is-num" title="Your R − the R of the plan's own exit (negative = the plan would have done better)">vs plan</th>
            <th>Rules broken</th>
          </tr>
        </thead>
        <tbody>
          {reviews.map((review) => (
            <tr key={review.id} data-trade={review.id}>
              <td>{review.exitDay ? day(review.exitDay) : "—"}</td>
              <td className="is-sticky" title={SCREEN_MAP[review.screenId]?.name ?? review.screenId}>
                {review.symbol}
              </td>
              <td className={`is-num tx-tone tone-${toneOf(review.r)}`}>{signedR(review.r)}</td>
              <td className="is-num" title={review.excursion?.note ?? review.excursionWhy ?? undefined}>
                {review.excursion ? (
                  <>
                    {bounds(review.excursion.mae)} <span className="tx-plan-quiet">{review.excursion.resolution === "intraday" ? "15m" : "D"}</span>
                  </>
                ) : (
                  "—"
                )}
              </td>
              <td className="is-num" title={review.excursion?.note ?? review.excursionWhy ?? undefined}>{review.excursion ? bounds(review.excursion.mfe) : "—"}</td>
              <td className="is-num">{share(review.excursion?.efficiency ?? null)}</td>
              <td className="is-num" title={review.planExit ? `The plan's ${review.planExit.reason} exit: session ${review.planExit.session} (${day(review.planExit.day)}) at ${review.planExit.price.toFixed(2)}` : (review.planExitWhy ?? undefined)}>
                {review.held ?? "—"} / {review.planExit?.session ?? "—"}
              </td>
              <td className={(review.vsPlanR ?? 0) < 0 ? "is-num tx-tone tone-neg" : "is-num"}>{signedR(review.vsPlanR)}</td>
              <td className="is-wrap tx-coach-breaks">{review.breaks.length ? review.breaks.map((entry) => entry.text).join(" · ") : review.unchecked.length ? <span className="tx-plan-quiet">none found ({review.unchecked.length} not checked)</span> : "none"}</td>
            </tr>
          ))}
        </tbody>
    </DataTable>
  );
}
