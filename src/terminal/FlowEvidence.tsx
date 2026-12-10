import { Fragment, useCallback, useState } from "react";
import { api } from "@/client/api";
import { useFlowRequest } from "@/client/useFlowRequest";
import { forwardEvidence, forwardMeaning, type EvidenceSegment } from "@/core/flow/evidence";
import { DAY_MS, istParts } from "@/core/market/session";
import type { FlowInstrument } from "@/core/flow/types";
import { DataTable, EmptyState, Glyph, InfoTip, Pill, Section, Stat, StatRow, toneOf } from "./kit";
import { forwardVerdict, GATE_TONE, num, pct } from "./flowModel";

// The Flow tab's Evidence view (#134), on the UI kit (#145): the research
// gate's verdict as a pill with its hypotheses in a table, and the live
// board's forward record over the last year as numbers, a verdict pill (the
// full sentence from forwardMeaning() behind its ⓘ) and a table by segment.

const REPO = "https://github.com/ice-009/tradex-public/blob/main/";
const VERDICT_LABEL = { pass: "Pass", fail: "Fail", inconclusive: "Inconclusive" } as const;
const r = (value: number | null) => (value === null ? "–" : `${num(value)}R`);

export function FlowEvidence({ instrument }: { instrument: FlowInstrument }) {
  const [retry, setRetry] = useState(0);
  const day = istParts().day;
  const iso = (d: number) => new Date(d).toISOString().slice(0, 10);
  const from = iso(day - 364 * DAY_MS),
    to = iso(day);
  const request = useCallback(
    (signal: AbortSignal) => {
      void retry;
      return api.flowPicks(from, to, instrument, signal);
    },
    [from, to, instrument, retry],
  );
  const { data, error } = useFlowRequest(request, 60000);
  if (error || data?.status === "error")
    return (
      <EmptyState kind="error" title="Couldn’t load the evidence" onRetry={() => setRetry((n) => n + 1)}>
        {error ?? (data?.status === "error" ? data.error : "")}
      </EmptyState>
    );
  if (data?.status !== "ready") return <EmptyState kind="loading" title="Loading forward record" />;
  const { gate, picks } = data;
  const evidence = forwardEvidence(picks);
  const all = evidence.overall;
  const verdict = forwardVerdict(all);
  return (
    <div className="flow-body tx-stack">
      <Section
        title="Research gate"
        info={
          <>
            The registered study that decides whether the board may call picks. Re-tested each quarter on new months only (<code>npm run flow:retest</code>).
          </>
        }
        meta={
          gate ? (
            <>
              <Pill tone={GATE_TONE[gate.verdict]}>{VERDICT_LABEL[gate.verdict]}</Pill>
              <span> · engine v{gate.engineVersion} · {gate.decidedOn}</span>
            </>
          ) : (
            <Pill>Awaiting study</Pill>
          )
        }
      >
        <p className="flow-lede">{gate?.summary ?? (instrument === "futures" ? "Futures were not studied: the gate covers cash only." : "No completed study is available.")}</p>
        {gate && (
          <>
            <DataTable caption="Research hypotheses">
              <thead>
                <tr>
                  <th>Test</th>
                  <th>Question</th>
                  <th className="is-num">Mean R</th>
                  <th className="is-num">t</th>
                  <th className="is-num">vs random</th>
                  <th>Result</th>
                </tr>
              </thead>
              <tbody>
                {gate.hypotheses.map((h) => (
                  <tr key={h.id}>
                    <td className="flow-strong">{h.id}</td>
                    <td className="is-wrap">{h.question}</td>
                    <td className={`is-num tx-tone tone-${toneOf(h.avgR)}`}>{num(h.avgR)}</td>
                    <td className="is-num">{num(h.t)}</td>
                    <td className={`is-num tx-tone tone-${toneOf(h.twinDiff)}`}>{num(h.twinDiff)}</td>
                    <td>
                      <Pill tone={h.pass ? "pos" : "neg"} icon={h.pass ? <Glyph.check size={11} /> : <Glyph.cross size={11} />}>
                        {h.pass ? "Pass" : "Fail"}
                      </Pill>
                    </td>
                  </tr>
                ))}
              </tbody>
            </DataTable>
            <p className="flow-report">
              <Glyph.book size={13} />
              <a href={REPO + gate.report} target="_blank" rel="noreferrer">
                {gate.report}
              </a>
            </p>
          </>
        )}
      </Section>
      <Section
        title="Forward record"
        meta={
          <>
            {instrument} · {from} – {to}
          </>
        }
        info="R is net of costs; a filled pick risks 1R. A pick fills when price trades a tick through its entry after it was logged."
      >
        <div className="flow-verdict">
          <StatRow>
            <Stat label="Logged" value={all.picks} />
            <Stat label="Filled" value={all.filled} sub={`${pct(all.fillRate, 0)} of ${all.scored} scored`} />
            <Stat label="Mean" value={r(all.avgR)} tone={toneOf(all.avgR)} />
            <Stat label="Random twin" value={r(all.avgTwinR)} />
            <Stat label="Day-clustered t" value={num(all.t, 1)} />
          </StatRow>
          <span className="flow-mode">
            <Pill tone={verdict.tone}>{verdict.label}</Pill>
            <InfoTip label="What the forward record says">{forwardMeaning(all, gate)}</InfoTip>
          </span>
        </div>
        <DataTable caption="Forward record by segment">
          <thead>
            <tr>
              <th>Segment</th>
              <th className="is-num">Logged</th>
              <th className="is-num">Filled</th>
              <th className="is-num">Fill rate</th>
              <th className="is-num">Mean R</th>
              <th className="is-num">Twin R</th>
              <th className="is-num">t</th>
            </tr>
          </thead>
          <tbody>
            <SegmentRows title="By side" rows={evidence.bySide} />
            <SegmentRows title="By month" rows={evidence.byMonth} />
            <SegmentRows title="By tag" rows={evidence.byTag} />
          </tbody>
        </DataTable>
      </Section>
    </div>
  );
}

function SegmentRows({ title, rows }: { title: string; rows: EvidenceSegment[] }) {
  return (
    <Fragment>
      <tr className="is-group">
        <th colSpan={7} scope="colgroup">
          {title}
        </th>
      </tr>
      {rows.map((s) => (
        <tr key={title + s.name}>
          <td>{s.name}</td>
          <td className="is-num">{s.picks}</td>
          <td className="is-num">{s.filled}</td>
          <td className="is-num">{pct(s.fillRate, 0)}</td>
          <td className={`is-num tx-tone tone-${toneOf(s.avgR)}`}>{num(s.avgR)}</td>
          <td className="is-num">{num(s.avgTwinR)}</td>
          <td className="is-num">{num(s.t, 1)}</td>
        </tr>
      ))}
    </Fragment>
  );
}
