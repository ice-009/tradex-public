import { useCallback } from "react";
import { api } from "@/client/api";
import { useFlowRequest } from "@/client/useFlowRequest";
import {
  forwardEvidence,
  forwardMeaning,
  type EvidenceSegment,
} from "@/core/flow/evidence";
import { DAY_MS, istParts } from "@/core/market/session";
import type { FlowInstrument } from "@/core/flow/types";
import { num, pct } from "./flowModel";

// The Flow tab's Evidence view (issue #134): the research gate's verdict (FLOW_GATE, from the
// registered study) and the live board's forward record over the last year, with one plain
// sentence on what that record can say yet. Numbers come from src/core/flow/evidence.ts.

const REPO = "https://github.com/ice-009/tradex-public/blob/main/";
const VERDICT_LABEL = {
  pass: "Pass",
  fail: "Fail",
  inconclusive: "Inconclusive",
} as const;

function SegmentRows({
  title,
  rows,
}: {
  title: string;
  rows: EvidenceSegment[];
}) {
  return (
    <>
      <tr>
        <th colSpan={7} scope="colgroup">
          {title}
        </th>
      </tr>
      {rows.map((s) => (
        <tr key={title + s.name}>
          <td>{s.name}</td>
          <td>{s.picks}</td>
          <td>{s.filled}</td>
          <td>{pct(s.fillRate, 0)}</td>
          <td>{num(s.avgR)}</td>
          <td>{num(s.avgTwinR)}</td>
          <td>{num(s.t, 1)}</td>
        </tr>
      ))}
    </>
  );
}

export function FlowEvidence({ instrument }: { instrument: FlowInstrument }) {
  const day = istParts().day;
  const iso = (d: number) => new Date(d).toISOString().slice(0, 10);
  const from = iso(day - 364 * DAY_MS),
    to = iso(day);
  const request = useCallback(
    (signal: AbortSignal) => api.flowPicks(from, to, instrument, signal),
    [from, to, instrument],
  );
  const { data, error } = useFlowRequest(request, 60000);
  if (data?.status !== "ready")
    return (
      <p role="status">
        {error ??
          (data?.status === "error" ? data.error : "Loading forward record…")}
      </p>
    );
  const { gate, picks } = data;
  const evidence = forwardEvidence(picks);
  const all = evidence.overall;
  return (
    <>
      <section className="flow-card" aria-label="Research gate">
        <h3>
          Research gate{" "}
          <small>
            {gate
              ? `${VERDICT_LABEL[gate.verdict]} · engine v${gate.engineVersion} · ${gate.decidedOn}`
              : "Awaiting study"}
          </small>
        </h3>
        <p>
          {gate?.summary ??
            (instrument === "futures"
              ? "Futures were not studied: the gate covers cash only."
              : "No completed study is available.")}
        </p>
        {gate && (
          <>
            <div className="flow-table">
              <table>
                <thead>
                  <tr>
                    <th>Test</th>
                    <th>Question</th>
                    <th>Mean R</th>
                    <th>t</th>
                    <th>vs random</th>
                    <th>Result</th>
                  </tr>
                </thead>
                <tbody>
                  {gate.hypotheses.map((h) => (
                    <tr key={h.id}>
                      <td>{h.id}</td>
                      <td className="flow-wrap">{h.question}</td>
                      <td>{num(h.avgR)}</td>
                      <td>{num(h.t)}</td>
                      <td>{num(h.twinDiff)}</td>
                      <td>{h.pass ? "Pass" : "Fail"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p>
              Full report:{" "}
              <a href={REPO + gate.report} target="_blank" rel="noreferrer">
                {gate.report}
              </a>
              . Re-tested each quarter on new months only (
              <code>npm run flow:retest</code>).
            </p>
          </>
        )}
      </section>
      <section className="flow-card" aria-label="Forward record">
        <h3>
          Forward record{" "}
          <small>
            {instrument} · {from} – {to}
          </small>
        </h3>
        <div className="flow-strip">
          <span>{all.picks} logged</span>
          <span>
            {all.filled} filled ({pct(all.fillRate, 0)} of {all.scored} scored)
          </span>
          <span>Mean {num(all.avgR)}R</span>
          <span>Random twin {num(all.avgTwinR)}R</span>
          <span>Day-clustered t {num(all.t, 1)}</span>
        </div>
        <p className="flow-meaning">{forwardMeaning(all, gate)}</p>
        <div className="flow-table">
          <table>
            <thead>
              <tr>
                <th>Segment</th>
                <th>Logged</th>
                <th>Filled</th>
                <th>Fill rate</th>
                <th>Mean R</th>
                <th>Twin R</th>
                <th>t</th>
              </tr>
            </thead>
            <tbody>
              <SegmentRows title="By side" rows={evidence.bySide} />
              <SegmentRows title="By month" rows={evidence.byMonth} />
              <SegmentRows title="By tag" rows={evidence.byTag} />
            </tbody>
          </table>
        </div>
        <p>
          R is net of costs; a filled pick risks 1R. A pick fills when price
          trades a tick through its entry after it was logged.
        </p>
      </section>
    </>
  );
}
