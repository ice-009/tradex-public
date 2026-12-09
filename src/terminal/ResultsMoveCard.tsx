"use client";

import { forwardRef } from "react";
import type { ResultsMoveView } from "@/core/options/resultsMove";
import { dayLabel } from "@/core/reference/timeMachine";
import "./cones.css";

// The results move next to the expected-move cones (issue #37): the move the
// options price for the stock's coming results, and the close-before →
// close-after moves of its last results as small bars, with the implied ±1σ
// drawn across them. Information only, like the Options panel.

const W = 232;
const H = 46;

export const ResultsMoveCard = forwardRef<HTMLDivElement, { view: ResultsMoveView; top: number; left: number }>(function ResultsMoveCard({ view, top, left }, ref) {
  const implied = view.implied;
  const scale = Math.max(implied?.pct ?? 0, ...view.past.map((move) => Math.abs(move.pct)), 1) * 1.1;
  const mid = H / 2;
  const y = (pct: number) => mid - (pct / scale) * (mid - 3);
  const slot = view.past.length ? W / view.past.length : W;
  const bar = Math.min(16, slot * 0.6);
  return (
    <div ref={ref} className="tx-em-card" style={{ top, left }} data-testid="results-move" role="note" aria-label="Results move">
      <div className="tx-em-card-head">
        <span>Results {dayLabel(view.day)}</span>
        {implied && (
          <strong title={implied.method === "term" ? `The extra variance of the ${implied.expiry} expiry over the ordinary ${(100 * (implied.baseIv ?? 0)).toFixed(1)}% vol: 1σ of the results-day move` : `No separate results premium in the term structure: the ${implied.expiry} options' whole move to expiry (an upper bound)`}>
            ±{implied.pct.toFixed(1)}%{implied.method === "straddle" ? " to expiry" : ""}
          </strong>
        )}
      </div>
      <p className="tx-em-card-text" data-testid="results-move-text">{view.text}</p>
      {view.past.length > 0 && (
        <svg className="tx-em-card-chart" width={W} height={H} viewBox={`0 0 ${W} ${H}`} aria-hidden="true">
          {implied && (
            <>
              <rect className="tx-em-band" x={0} y={y(implied.pct)} width={W} height={y(-implied.pct) - y(implied.pct)} />
              <line className="tx-em-edge" x1={0} x2={W} y1={y(implied.pct)} y2={y(implied.pct)} />
              <line className="tx-em-edge" x1={0} x2={W} y1={y(-implied.pct)} y2={y(-implied.pct)} />
            </>
          )}
          <line className="tx-em-zero" x1={0} x2={W} y1={mid} y2={mid} />
          {view.past.map((move, i) => {
            const x = i * slot + (slot - bar) / 2;
            const top = Math.min(y(move.pct), mid);
            return (
              <rect key={move.day} className={move.pct >= 0 ? "tx-em-up" : "tx-em-down"} x={x} y={top} width={bar} height={Math.max(1, Math.abs(y(move.pct) - mid))} rx={1}>
                <title>{`${dayLabel(move.day)}: ${move.pct >= 0 ? "+" : "−"}${Math.abs(move.pct).toFixed(1)}% (close ${dayLabel(move.beforeDay)} → ${dayLabel(move.afterDay)})`}</title>
              </rect>
            );
          })}
        </svg>
      )}
      {view.past.length > 0 && (
        <p className="tx-em-card-note">
          Last {view.past.length} results, close before → after{implied ? "; band: the implied ±1σ" : ""}
        </p>
      )}
    </div>
  );
});
