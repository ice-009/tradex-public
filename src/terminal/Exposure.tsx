"use client";

import { useMemo, useState } from "react";
import "./exposure.css";
import { formatPrice } from "@/core/format";
import type { Plan, PlanIdea } from "@/core/plan/builder";
import { lakhs } from "@/core/plan/explain";
import { dayLabel } from "@/core/reference/timeMachine";
import { portfolioExposure, riskPosition, type Exposure, type RiskPosition } from "@/core/risk/exposure";
import { SCREEN_MAP } from "@/core/screener/screens";
import { useTimeMachine } from "@/client/timeMachine";
import { openIdea } from "./ideaActions";
import { DataTable, EmptyState, Pill, Section, Stat, StatRow } from "./kit";
import { StressTest } from "./StressTest";
import { usePrefs } from "./uiPrefs";
import type { PlanRisk } from "./usePlan";

// The exposure view (issue #40): your open trades and the plan's ideas
// together — notional, ₹ at risk at the stops, by sector, beta to NIFTY,
// clusters of stocks that move together and a small correlation map — and a
// what-if: tick an idea in or out and see the totals move. The numbers are
// src/core/risk's (exposure.ts); this file only shows them. Since #147 it
// sits in the Plan tab's "Record & risk" disclosure, on the UI kit: totals as
// Stats, the notes behind the section's ⓘ.

const rupees = (value: number) => `₹${formatPrice(value, 0)}`;
const pct = (value: number, digits = 0) => `${(value * 100).toFixed(digits)}%`;
const MAX_HEATMAP = 12;

interface Row {
  position: RiskPosition;
  idea: PlanIdea | null;
  /** Set aside by correlation-aware sizing (shown at the size it would have had alone). */
  skipped: boolean;
  lots: number | null;
}

function ideaPosition(idea: PlanIdea, industry: string): RiskPosition {
  return riskPosition({ symbol: idea.symbol, kind: "idea", industry, qty: idea.size.qty, price: idea.entry.price, stop: idea.stop });
}

/** ρ → a diverging fill: warm for moving together, cool for opposite, neutral at 0. */
function cellColor(rho: number): string {
  const strength = Math.round(Math.min(1, Math.abs(rho)) * 85);
  return `color-mix(in srgb, var(${rho >= 0 ? "--neg" : "--info"}) ${strength}%, var(--surface-2))`;
}

export function ExposureSection({ plan, risk }: { plan: Plan | null; risk: PlanRisk }) {
  const capital = usePrefs((prefs) => prefs.capital);
  const riskPct = usePrefs((prefs) => prefs.riskPct);
  const threshold = usePrefs((prefs) => prefs.corrThreshold);
  const maxCorrRisk = usePrefs((prefs) => prefs.maxCorrRisk);
  const corrSizing = usePrefs((prefs) => prefs.corrSizing);
  const pastDay = useTimeMachine((state) => state.asOf !== null);
  // What-if: ideas left out of the "with plan" totals (sized ideas start in, skipped ones out).
  const [toggled, setToggled] = useState<Record<string, boolean>>({});
  const perTrade = (capital * riskPct) / 100;

  const rows = useMemo((): Row[] => {
    const industryOf = (idea: PlanIdea) => idea.row.industry || risk.industries[idea.symbol] || "";
    return [
      ...risk.open.map((position) => ({ position, idea: null, skipped: false, lots: null })),
      ...(plan?.ideas ?? []).map((idea) => ({ position: ideaPosition(idea, industryOf(idea)), idea, skipped: false, lots: idea.size.lots })),
      ...(plan?.correlated ?? []).map((idea) => ({ position: ideaPosition(idea, industryOf(idea)), idea, skipped: true, lots: idea.size.lots })),
    ];
  }, [plan, risk]);
  const included = (row: Row) => row.position.kind === "open" || (toggled[row.position.symbol] ?? !row.skipped);
  const before = useMemo(() => portfolioExposure(risk.open, risk.model, { capital, threshold }), [risk, capital, threshold]);
  const after = useMemo(
    () => portfolioExposure(rows.filter((row) => row.position.kind === "open" || (toggled[row.position.symbol] ?? !row.skipped)).map((row) => row.position), risk.model, { capital, threshold }),
    [rows, toggled, risk.model, capital, threshold],
  );
  const all = useMemo(() => portfolioExposure(rows.map((row) => row.position), risk.model, { capital, threshold }), [rows, risk.model, capital, threshold]);

  const returns = risk.returns;
  const model = risk.model;
  const status =
    !rows.length ? null : !returns ? "Loading daily returns…" : returns.status === "syncing" ? `Reading daily bars up to that day (${returns.progress.done}/${returns.progress.total})…` : returns.status === "error" ? `No daily returns: ${returns.error}. Correlations fall back to industries.` : !model ? "Too little history for correlations: they fall back to industries." : null;
  const budget = maxCorrRisk * perTrade;

  const note = (
    <>
      Your open trades and the plan&apos;s ideas together: notional, ₹ lost if every stop is hit, by sector, beta to NIFTY, and clusters of stocks that move together. Untick an idea to see
      the totals without it.{" "}
      {model && (
        <>
          Correlations of daily returns over {model.sessions} sessions{model.to ? ` to ${dayLabel(model.to)}` : ""}, shrunk {Math.round(model.shrinkage * 100)}% toward their average (
          {model.meanCorrelation.toFixed(2)}) so that chance highs and lows count less.
          {all.uncovered.length > 0 ? ` No history for ${all.uncovered.join(", ")}: assumed ρ 0.6 within an industry, 0.3 across.` : ""} Correlated risk = √(rᵀCr) of the ₹ at the stops: the sum
          if they all move as one.{" "}
          {!corrSizing ? "Correlation-aware sizing is off (plan settings ⚙): ideas are sized on their own." : `Sizing holds each cluster to ${maxCorrRisk}× the risk per trade (${rupees(budget)}).`}
        </>
      )}
      {returns?.status === "ready" && returns.notes.length > 0 ? ` ${returns.notes.join(" ")}` : ""}
    </>
  );

  return (
    <Section className="tx-plan-section tx-exposure" title="Exposure" meta="open + planned" info={note}>
      {!rows.length ? (
        <EmptyState inline title="Nothing at risk">
          {pastDay ? "No ideas in the plan for that day." : "No open trades, no ideas."}
        </EmptyState>
      ) : (
        <div className="tx-stack">
          {status && (
            <EmptyState inline kind={returns?.status === "error" ? "error" : !returns || returns.status === "syncing" ? "loading" : "empty"} title="Correlations">
              {status}
            </EmptyState>
          )}
          <Totals before={before} after={after} perTrade={perTrade} hasOpen={risk.open.length > 0} />
          <div className="tx-exposure-grid">
            <Sectors exposure={after} />
            <Heatmap exposure={all} threshold={threshold} />
          </div>
          {after.clusters.length > 0 && (
            <ul className="tx-exposure-clusters" aria-label="Clusters that move together">
              {after.clusters.map((cluster) => {
                const over = cluster.correlatedRisk > budget * 1.001;
                return (
                  <li
                    key={cluster.symbols.join(",")}
                    className={over ? "is-over" : undefined}
                    title={`${cluster.symbols.join(" · ")} move together: ${rupees(cluster.correlatedRisk)} correlated risk of ${rupees(cluster.grossRisk)} at their stops${
                      over ? (corrSizing ? ` — over the ${maxCorrRisk}× budget from open trades alone (sizing only cuts new ideas)` : ` — over a ${maxCorrRisk}× budget: correlation-aware sizing (⚙) would cut the plan's part`) : ""
                    }`}
                  >
                    <b>{cluster.symbols.join(" · ")}</b>
                    <Pill tone={over ? "warn" : "neutral"}>{(cluster.correlatedRisk / perTrade).toFixed(1)}× a trade</Pill>
                    <span>{rupees(cluster.correlatedRisk)} correlated</span>
                  </li>
                );
              })}
            </ul>
          )}
          <DataTable dense caption="Positions and ideas" className="tx-exposure-table">
            <thead>
              <tr>
                <th title="Tick an idea to count it in the totals (what-if)">
                  <span className="tx-sr-only">Counted</span>
                </th>
                <th className="is-sticky">Stock</th>
                <th>Industry</th>
                <th className="is-num" title="Open trade's quantity, or the plan's lots">
                  Size
                </th>
                <th className="is-num">Notional</th>
                <th className="is-num" title="₹ lost if the stop is hit from the last price (open) or the entry (plan)">
                  At stop
                </th>
                <th className="is-num" title="Beta to NIFTY over the window">
                  β
                </th>
                <th className="is-num" title="Daily volatility over the window">
                  σ/day
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => {
                const meta = all.positions.find((position) => position.symbol === row.position.symbol && position.kind === row.position.kind);
                const checked = included(row);
                return (
                  <tr key={`${row.position.kind}:${row.position.symbol}`} className={!checked ? "is-out" : undefined}>
                    <td>
                      {row.position.kind === "idea" ? (
                        <input type="checkbox" checked={checked} aria-label={`Count ${row.position.symbol} in the totals`} onChange={(event) => setToggled({ ...toggled, [row.position.symbol]: event.target.checked })} />
                      ) : null}
                    </td>
                    <td className="is-sticky">
                      <button type="button" className="tx-exposure-symbol" onClick={() => openIdea(row.position.symbol, row.idea?.screenId)} title={row.idea ? `${SCREEN_MAP[row.idea.screenId]?.name ?? ""}${row.idea.correlation ? `\n${row.idea.correlation.text}` : ""}` : "Open trade"}>
                        {row.position.symbol}
                      </button>{" "}
                      <Pill tone={row.skipped ? "warn" : row.position.kind === "open" ? "accent" : "neutral"}>{row.skipped ? "skipped" : row.position.kind === "open" ? "open" : "plan"}</Pill>
                    </td>
                    <td className="tx-exposure-industry" title={row.position.industry}>
                      {row.position.industry || "—"}
                    </td>
                    <td className="is-num">{row.lots !== null ? `${row.lots} lot${row.lots === 1 ? "" : "s"}` : row.position.qty}</td>
                    <td className="is-num">{lakhs(row.position.notional)}</td>
                    <td className="is-num">{rupees(row.position.risk)}</td>
                    <td className="is-num">{meta?.beta != null ? meta.beta.toFixed(2) : "—"}</td>
                    <td className="is-num">{meta?.vol != null ? pct(meta.vol, 1) : "—"}</td>
                  </tr>
                );
              })}
            </tbody>
          </DataTable>
          <StressTest positions={after.positions} beta={model?.beta ?? {}} perTrade={perTrade} />
        </div>
      )}
    </Section>
  );
}

function Totals({ before, after, perTrade, hasOpen }: { before: Exposure; after: Exposure; perTrade: number; hasOpen: boolean }) {
  const r = (value: number) => `${(value / perTrade).toFixed(1)}R`;
  const items: Array<{ label: string; title: string; value: (e: Exposure) => string }> = [
    { label: "Notional", title: "Σ quantity × price", value: (e) => lakhs(e.notional) },
    { label: "At stops", title: "₹ lost if every stop is hit (in units of your risk per trade)", value: (e) => `${rupees(e.grossRisk)} · ${r(e.grossRisk)}` },
    { label: "Correlated", title: "√(rᵀCr): the stop risks combined through their correlations. Equal to the sum when everything moves as one.", value: (e) => `${rupees(e.correlatedRisk)} · ${r(e.correlatedRisk)}` },
    { label: "Bets", title: "Effective independent bets: (Σ risk)² ÷ correlated risk². Five bank longs at ρ 0.8 are ≈ 1.2 bets.", value: (e) => (e.grossRisk > 0 ? e.effectiveBets.toFixed(1) : "—") },
    { label: "Beta", title: "Σ notional × beta to NIFTY, as a multiple of capital; the ₹ shows what a 1% NIFTY move makes or loses", value: (e) => (e.netBeta === null || e.betaNotional === null ? "—" : `${e.netBeta.toFixed(2)}× · ${rupees(e.betaNotional / 100)}/1%`) },
    { label: "1-day σ", title: "One standard deviation of a day's P&L on notional (shrunk covariance)", value: (e) => (e.dailyVol === null ? "—" : rupees(e.dailyVol)) },
    { label: "Worst 5% day", title: "Mean loss on the worst 5% of the window's days, had you held these positions (historical; stops ignored)", value: (e) => (e.tailLoss === null ? "—" : rupees(e.tailLoss)) },
  ];
  return (
    <StatRow className="tx-exposure-totals" label="Exposure totals">
      {items.map((item) => (
        <Stat key={item.label} size="sm" label={item.label} title={item.title} value={item.value(after)} sub={hasOpen ? `open only ${item.value(before)}` : undefined} />
      ))}
    </StatRow>
  );
}

function Sectors({ exposure }: { exposure: Exposure }) {
  if (!exposure.sectors.length) return null;
  return (
    <div className="tx-exposure-sectors" aria-label="Risk at the stops by sector">
      {exposure.sectors.map((sector) => (
        <div key={sector.industry} className="tx-exposure-sector" title={`${sector.count} position${sector.count === 1 ? "" : "s"} · ${lakhs(sector.notional)} notional · ${rupees(sector.risk)} at the stops`}>
          <span className="tx-exposure-sector-name">{sector.industry}</span>
          <span className="tx-exposure-bar">
            <i style={{ width: `${Math.max(2, sector.share * 100)}%` }} />
          </span>
          <span className="tx-exposure-share">{pct(sector.share)}</span>
        </div>
      ))}
    </div>
  );
}

function Heatmap({ exposure, threshold }: { exposure: Exposure; threshold: number }) {
  const { symbols, rho, assumed } = exposure.matrix;
  if (symbols.length < 2) return null;
  const shown = symbols.slice(0, MAX_HEATMAP);
  return (
    <div className="tx-exposure-heat" role="table" aria-label="Correlations of daily returns" style={{ gridTemplateColumns: `auto repeat(${shown.length}, 18px)` }}>
      <span />
      {shown.map((symbol) => (
        <span key={symbol} className="tx-exposure-heat-col" title={symbol}>
          {symbol.slice(0, 3)}
        </span>
      ))}
      {shown.map((a, i) => (
        <HeatRow key={a} symbol={a} cells={shown.map((b, j) => ({ b, rho: rho[i][j], assumed: assumed[i][j] }))} threshold={threshold} />
      ))}
      {symbols.length > shown.length && <span className="tx-plan-quiet tx-exposure-heat-more">+{symbols.length - shown.length} more not shown</span>}
    </div>
  );
}

function HeatRow({ symbol, cells, threshold }: { symbol: string; cells: Array<{ b: string; rho: number; assumed: boolean }>; threshold: number }) {
  return (
    <>
      <span className="tx-exposure-heat-row">{symbol}</span>
      {cells.map((cell) => (
        <span
          key={cell.b}
          className={`tx-exposure-cell ${cell.b !== symbol && cell.rho >= threshold ? "is-linked" : ""} ${cell.assumed ? "is-assumed" : ""}`}
          style={{ background: cell.b === symbol ? "var(--surface-3)" : cellColor(cell.rho) }}
          title={cell.b === symbol ? symbol : `${symbol} · ${cell.b}: ρ ${cell.rho.toFixed(2)}${cell.assumed ? " (assumed: no price history)" : ""}`}
        />
      ))}
    </>
  );
}
