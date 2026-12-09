import { useCallback } from "react";
import { api } from "@/client/api";
import { useFlowRequest } from "@/client/useFlowRequest";
import { DAY_MS, istParts } from "@/core/market/session";
import type { FlowInstrument } from "@/core/flow/types";
import { num, pct, SIDE_LABEL } from "./flowModel";

export function FlowEvidence({ instrument }: { instrument: FlowInstrument }) {
  const day = istParts().day;
  const iso = (d: number) => new Date(d).toISOString().slice(0, 10);
  const from = iso(day - 364 * DAY_MS),
    to = iso(day);
  const request = useCallback((signal: AbortSignal) => api.flowPicks(from, to, instrument, signal), [from, to, instrument]);
  const { data, error } = useFlowRequest(request, 60000);
  if (data?.status !== "ready") return <p role="status">{error ?? (data?.status === "error" ? data.error : "Loading forward record…")}</p>;
  const { stats, gate, picks } = data;
  const outcomes = picks.filter((p) => p.outcome?.r != null);
  const groups = [
    ...(["bull", "bear"] as const).map((side) => ({ name: SIDE_LABEL[side], ...stats.bySide[side] })),
    ...stats.byMonth.map((m) => ({ ...m, name: m.month })),
  ];
  return (
    <>
      <section className="flow-card">
        <h3>
          Research gate <small>{gate?.verdict ?? "Awaiting study"}</small>
        </h3>
        <p>{gate?.summary ?? "No completed study is available."}</p>
        {gate && (
          <>
            <p>
              Engine v{gate.engineVersion} · {gate.decidedOn}
            </p>
            {gate.hypotheses.map((h) => (
              <p key={h.id}>
                {h.question} · {h.pass ? "Pass" : "Below threshold"} · mean {num(h.avgR)}R · t {num(h.t)} · twin difference {num(h.twinDiff)}R
              </p>
            ))}
          </>
        )}
      </section>
      <section className="flow-card">
        <h3>
          Forward record{" "}
          <small>
            {instrument} · {from} – {to}
          </small>
        </h3>
        <div className="flow-strip">
          <span>{stats.picks} recorded</span>
          <span>{stats.filled} filled</span>
          <span>T1 hit {pct(stats.filled ? stats.hitT1 / stats.filled : null, 1)}</span>
          <span>Mean {num(stats.avgR)}R</span>
          <span>Random twin {num(stats.avgTwinR)}R</span>
          <span>Day-clustered t {num(stats.t)}</span>
        </div>
        <table>
          <thead>
            <tr>
              <th>Segment</th>
              <th>Recorded</th>
              <th>Mean filled R</th>
            </tr>
          </thead>
          <tbody>
            {groups.map((g) => (
              <tr key={g.name}>
                <td>{g.name}</td>
                <td>{g.picks}</td>
                <td>{num(g.avgR)}</td>
              </tr>
            ))}
            {(["niftyAgrees", "sectorAgrees"] as const).map((tag) => {
              const subset = outcomes.filter((p) => p.tags[tag]);
              return (
                <tr key={tag}>
                  <td>{tag === "niftyAgrees" ? "NIFTY agrees" : "Sector agrees"}</td>
                  <td>{picks.filter((p) => p.tags[tag]).length}</td>
                  <td>{num(subset.length ? subset.reduce((acc, p) => acc + p.outcome!.r!, 0) / subset.length : null)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </section>
    </>
  );
}
