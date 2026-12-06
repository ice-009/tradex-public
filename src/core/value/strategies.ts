import type { Candidate } from "./scoring";
import { fmin, percentRank, rank } from "./stats";
import type { ValueStrategy } from "./types";

// The six published screens a company can be picked by (issue #105), ported
// from the research run's rank.py. Only non-financial companies that pass the
// red-flag filter and have positive EBIT/EV take part, and "top 15%" is among
// them.
//
//  - magic (Greenblatt): rank(EBIT/EV) + rank(ROCE 3y), top 15%.
//  - acquirer (Carlisle): EBIT/EV, top 15%.
//  - piotroski: F-score ≥ 8 among the cheapest 40% by P/B.
//  - garp (Lynch): P/E ÷ profit CAGR% < 1, ROCE > 15%, CAGR > 10%, TTM growth > 0.
//  - qv: this screen's total score, top 15%.
//  - hist_cheap: P/E < 0.75 × its own history, ROCE > 15%.
//
// EBIT/EV is the lower of the current and the cycle-normalised yield, as in the Value score.

export const STRATEGY_TOP = 0.15;
const STRATEGY_ORDER: readonly ValueStrategy[] = ["magic", "acquirer", "piotroski", "garp", "qv", "hist_cheap"];

/** Each non-financial candidate's strategies (`passes[i]`, `totals[i]` aligned with `group`). */
export function pickStrategies(group: readonly Candidate[], passes: readonly boolean[], totals: readonly number[]): ValueStrategy[][] {
  const eligible = group.map((c, i) => (passes[i] && c.metrics.ebitEv > 0 ? i : -1)).filter((i) => i >= 0);
  const picked = group.map(() => new Set<ValueStrategy>());
  const pool = eligible.map((i) => group[i]);
  const top = (values: number[], strategy: ValueStrategy) => {
    percentRank(values, false).forEach((p, j) => {
      if (p <= STRATEGY_TOP) picked[eligible[j]].add(strategy);
    });
  };
  const yieldMin = pool.map((c) => fmin(c.metrics.ebitEv, c.metrics.ebitEvNorm));
  const yieldRank = rank(yieldMin);
  const roceRank = rank(pool.map((c) => c.metrics.roce3y));
  top(
    yieldRank.map((r, j) => r + roceRank[j]),
    "magic",
  );
  top(yieldMin, "acquirer");
  const pbRank = percentRank(pool.map((c) => c.metrics.pb));
  const totalsOfPool = eligible.map((i) => totals[i]);
  top(totalsOfPool, "qv");
  pool.forEach((c, j) => {
    const m = c.metrics;
    if (pbRank[j] <= 0.4 && m.fscore >= 8) picked[eligible[j]].add("piotroski");
    const growth = Math.max(m.profitCagr, 0.01);
    if (m.pe / (growth * 100) < 1 && m.roce3y > 0.15 && m.profitCagr > 0.1 && m.ttmGrowth > 0) picked[eligible[j]].add("garp");
    if (m.peVsHistory < 0.75 && m.roce3y > 0.15) picked[eligible[j]].add("hist_cheap");
  });
  return picked.map((set) => STRATEGY_ORDER.filter((strategy) => set.has(strategy)));
}
