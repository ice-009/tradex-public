"use client";

import { MAX_RISK_PCT } from "@/core/plan/explain";
import { Field, InfoTip } from "./kit";
import { setCorrelationSizing, setSizing, usePrefs } from "./uiPrefs";

// The Plan tab's sizing settings, opened from the gear in its header: capital,
// risk per trade, the most open trades, the leverage cap, and correlation-aware
// sizing (#40, off by default). Each explanation is behind an ⓘ.

const clamp = (value: string, min: number, max: number) => {
  const n = Number(value);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : null;
};

export function PlanSettings() {
  const capital = usePrefs((prefs) => prefs.capital);
  const riskPct = usePrefs((prefs) => prefs.riskPct);
  const maxOpen = usePrefs((prefs) => prefs.maxOpen);
  const maxLeverage = usePrefs((prefs) => prefs.maxLeverage);
  return (
    <div className="tx-plan-settings" role="group" aria-label="Plan sizing">
      <Field label="Capital ₹">
        <input className="tx-input tx-input-num" type="number" min={10000} step={10000} value={capital} onChange={(event) => { const n = clamp(event.target.value, 10_000, 1e10); if (n !== null) setSizing({ capital: n }); }} />
      </Field>
      <Field label="Risk per trade %">
        <input className="tx-input tx-input-num" type="number" min={0.1} max={MAX_RISK_PCT} step={0.1} value={riskPct} onChange={(event) => { const n = clamp(event.target.value, 0.1, MAX_RISK_PCT); if (n !== null) setSizing({ riskPct: n }); }} />
      </Field>
      <Field label="Most open trades">
        <input className="tx-input tx-input-num" type="number" min={1} max={20} step={1} value={maxOpen} onChange={(event) => { const n = clamp(event.target.value, 1, 20); if (n !== null) setSizing({ maxOpen: Math.round(n) }); }} />
      </Field>
      <Field label="Leverage cap ×">
        <input className="tx-input tx-input-num" type="number" min={1} max={8} step={0.5} value={maxLeverage} onChange={(event) => { const n = clamp(event.target.value, 1, 8); if (n !== null) setSizing({ maxLeverage: n }); }} />
      </Field>
      <CorrelationSettings />
      <InfoTip label="About sizing">
        Each trade is sized so its stop loses about {riskPct}% of capital, in whole futures lots. Total open notional is capped at capital × the leverage cap (stock-futures margin is about 20–25%
        of notional).
      </InfoTip>
    </div>
  );
}

/** Correlation-aware sizing (issue #40): off by default; the cluster budget and the ρ that links two stocks. */
function CorrelationSettings() {
  const on = usePrefs((prefs) => prefs.corrSizing);
  const maxCorrRisk = usePrefs((prefs) => prefs.maxCorrRisk);
  const threshold = usePrefs((prefs) => prefs.corrThreshold);
  return (
    <>
      <label className="tx-plan-check">
        <input type="checkbox" checked={on} onChange={(event) => setCorrelationSizing({ corrSizing: event.target.checked })} />
        <span>Correlation sizing</span>
      </label>
      <Field label="Cluster budget ×">
        <input className="tx-input tx-input-num" type="number" min={1} max={5} step={0.25} value={maxCorrRisk} disabled={!on} onChange={(event) => { const n = clamp(event.target.value, 1, 5); if (n !== null) setCorrelationSizing({ maxCorrRisk: n }); }} />
      </Field>
      <Field label="Linked at ρ ≥">
        <input className="tx-input tx-input-num" type="number" min={0.3} max={0.95} step={0.05} value={threshold} disabled={!on} onChange={(event) => { const n = clamp(event.target.value, 0.3, 0.95); if (n !== null) setCorrelationSizing({ corrThreshold: n }); }} />
      </Field>
      <InfoTip label="About linked stocks">
        On: an idea that moves with your open trades or the ideas above it is cut or skipped, so its cluster&apos;s correlated risk stays under the budget (a multiple of the risk per trade). Two
        stocks are linked from this correlation of daily returns (same-industry pairs from 0.3). Off: every idea is sized on its own, as the evidence was tested.
      </InfoTip>
    </>
  );
}
