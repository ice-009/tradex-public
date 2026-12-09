// The research gate's verdict (docs/research/flow-gate.md). Until the study is
// committed and passes for the running engine version, the board is a watch
// list: mode "watch", alerts off by default. Only the research-gate PR edits this.
//
// Engine v1, decided 9 Dec 2026 (docs/research/flow-gate-report.md; numbers in
// docs/research/flow-gate-results.json, from scripts/research/flow/gate-study.ts).
// "inconclusive" keeps the board in watch mode, exactly as no verdict did.
import type { FlowGateVerdict } from "./types";

export const FLOW_GATE: FlowGateVerdict | null = {
  engineVersion: 1,
  verdict: "inconclusive",
  summary:
    "No proven edge — the board stays a watch list. The registered sample (sessions with every F&O stock's 5-minute bars) " +
    "has only 11 sessions, short of the 120 the protocol needs, because the hub has no 5-minute history for 18 former F&O " +
    "stocks. On the 245 sessions with the available universe (96% of stock-sessions) the v1 picks lost 0.30R per filled " +
    "trade after 0.10% costs (day-clustered t −10.9) and did no better than a random entry in the same stock (−0.01R, t −0.4). " +
    "Every hypothesis fails in every sample and variant.",
  decidedOn: "2026-12-09",
  report: "docs/research/flow-gate-report.md",
  hypotheses: [
    { id: "H1", question: "≥ +0.10R per filled pick after 0.10% costs, t ≥ 2 (registered sample, 11 sessions)", avgR: -0.393, t: -4.14, twinDiff: 0.114, pass: false },
    { id: "H2", question: "Beats a random same-stock entry by ≥ 0.10R, t ≥ 2 (registered sample)", avgR: 0.114, t: 1.7, twinDiff: 0.114, pass: false },
    { id: "H3", question: "Positive in both halves and for longs and shorts (registered sample; worst: second half)", avgR: -0.529, t: -4.14, twinDiff: null, pass: false },
    { id: "H4", question: "Positive at 0.15% costs and deflated Sharpe ≥ 0.95 (registered sample; DSR 0.00)", avgR: -0.456, t: -5.38, twinDiff: null, pass: false },
    { id: "H1-available", question: "H1 on the available universe, 245 sessions, 1,978 filled picks", avgR: -0.298, t: -10.93, twinDiff: -0.013, pass: false },
    { id: "H2-available", question: "H2 on the available universe (paired advantage over the random twin)", avgR: -0.013, t: -0.37, twinDiff: -0.013, pass: false },
  ],
};
