"use client";

import { Fragment, useEffect, useMemo, useState } from "react";
import type { ValueProfileId, ValueRow, ValueScreen } from "@/core/value/types";
import { EARLY_BUY_DROP, earlyBuyLevel, entryPlan, planPortfolio } from "@/core/value/entryPlan";
import { api } from "@/client/api";
import { HindsightChart } from "./ValueCharts";
import { ScoreCell } from "./ValueTable";
import { setValuePlan, usePrefs } from "./uiPrefs";
import { BUCKET_ORDER, PROFILE_NOTES, SECTOR_CAP, dayLabel, hindsightCaption, inr, monthLabel, num, pct, price, sectorExposure } from "./valueModel";

// The Value panel's Plan tab (issue #105): a model portfolio for your capital
// and risk profile, how it is spread, what to buy in each of three tranches,
// how the basket has moved (hindsight, not a backtest) and when to sell.

const MIN_CAPITAL = 10_000;

/** NIFTY 50's close on the screen day (for the early-buy trigger), per day; null when the chart has no bar that day. */
const niftyCloses = new Map<number, number | null>();

function useNiftyClose(asOf: number): number | null {
  const [close, setClose] = useState<number | null>(niftyCloses.get(asOf) ?? null);
  useEffect(() => {
    if (niftyCloses.has(asOf)) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- cached answer for a new day
      setClose(niftyCloses.get(asOf) ?? null);
      return;
    }
    let cancelled = false;
    const day = new Date(asOf).toISOString().slice(0, 10);
    api
      .chart("NIFTY", "1d", "3mo")
      .then((chart) => {
        const bar = chart.error ? undefined : chart.priceSeries.find((point) => point.date.slice(0, 10) === day);
        niftyCloses.set(asOf, bar ? bar.close : null);
        if (!cancelled) setClose(bar ? bar.close : null);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [asOf]);
  return close;
}

const TRANCHE_TEXT = [
  "Buy 40% of each position. Large caps first; small caps with limit orders over a week.",
  "Re-check every holding's results for that quarter, then buy the next 30%.",
  "The last 30% once those results are out too. Re-run the screen after the full-year (March-quarter) results.",
];

export function ValuePlan({ screen, rows, onOpen, selected }: { screen: ValueScreen; rows: Map<string, ValueRow>; onOpen: (symbol: string) => void; selected: string | null }) {
  const capital = usePrefs((prefs) => prefs.valueCapital);
  const profileId = usePrefs((prefs) => prefs.valueProfile);
  const [draft, setDraft] = useState<string | null>(null);
  const profile = screen.profiles.find((p) => p.id === profileId) ?? screen.profiles.find((p) => p.id === "balanced") ?? screen.profiles[0];
  const tranches = useMemo(() => entryPlan(screen.asOf), [screen.asOf]);
  const niftyClose = useNiftyClose(screen.asOf);
  const plan = useMemo(
    () => (profile ? planPortfolio(capital, profile.holdings, (symbol) => rows.get(symbol)?.price ?? null, tranches.map((t) => t.fraction)) : null),
    [capital, profile, rows, tranches],
  );
  const sectors = useMemo(() => (profile ? sectorExposure(profile.holdings, (symbol) => rows.get(symbol)) : []), [profile, rows]);

  if (!profile || !plan) return <div className="tx-scr-state">This screen has no model portfolio.</div>;

  const st = profile.stats;
  const labelOf = (id: string) => screen.buckets.find((b) => b.id === id)?.label ?? id;
  const buckets = BUCKET_ORDER.filter((id) => (profile.bucketWeights[id] ?? 0) > 0);
  const benchIndex = screen.indices.find((i) => /^nifty 500$/i.test(i.name)) ?? screen.indices.find((i) => /^nifty 50$/i.test(i.name));
  const maxWeight = Math.max(...profile.holdings.map((h) => h.weight));
  const maxSector = Math.max(SECTOR_CAP * 1.2, ...sectors.map((s) => s.weight));
  const cyclicals = profile.holdings.filter((h) => h.bucket === "cyc").map((h) => rows.get(h.symbol)?.name ?? h.symbol);
  const positionOf = new Map(plan.positions.map((p) => [p.symbol, p]));
  const commitCapital = (text: string) => {
    const value = Number(text.replace(/[^\d.]/g, ""));
    if (Number.isFinite(value) && value >= MIN_CAPITAL) setValuePlan({ valueCapital: Math.round(value) });
    setDraft(null);
  };

  return (
    <div className="tx-val-page">
      <p className="tx-val-callout">
        A research screen and a worked example of how to act on it, not personal investment advice. Check each company&apos;s latest filings before buying, and invest only money
        you won&apos;t need for at least 3 years.
      </p>

      <section className="tx-val-card">
        <div className="tx-val-controls">
          <label className="tx-val-field">
            <span>Capital to invest (₹)</span>
            <input
              className="tx-input tx-input-num tx-val-capital"
              inputMode="numeric"
              aria-label="Capital to invest"
              value={draft ?? capital.toLocaleString("en-IN")}
              onChange={(event) => setDraft(event.target.value)}
              onBlur={(event) => commitCapital(event.target.value)}
              onKeyDown={(event) => event.key === "Enter" && commitCapital(event.currentTarget.value)}
            />
          </label>
          <div className="tx-val-field">
            <span>Risk profile</span>
            <div className="tx-seg" role="group" aria-label="Risk profile">
              {screen.profiles.map((p) => (
                <button key={p.id} type="button" className={p.id === profile.id ? "is-active" : ""} aria-pressed={p.id === profile.id} onClick={() => setValuePlan({ valueProfile: p.id as ValueProfileId })}>
                  {p.label}
                </button>
              ))}
            </div>
          </div>
          <p className="tx-val-sub tx-val-profilenote">{PROFILE_NOTES[profile.id]}</p>
        </div>
        <div className="tx-val-tiles">
          <Tile label="Stocks" value={String(profile.holdings.length)} sub={`across ${buckets.length} buckets`} />
          <Tile label="Basket P/E" value={num(st.pe)} sub={benchIndex ? `${benchIndex.name}: ${num(benchIndex.pe)}` : "weighted harmonic"} />
          <Tile label="Avg ROCE" value={pct(st.roce)} sub="non-financials, 3 years" />
          <Tile label="Dividend yield" value={pct(st.dividendYield, 1)} sub="trailing, weighted" />
          <Tile label="Beta to NIFTY 500" value={num(st.beta, 2)} sub="last 12 months" />
          <Tile label="Volatility" value={pct(st.vol)} sub={`a year; NIFTY 500 ${pct(st.benchVol)}`} />
        </div>
      </section>

      <div className="tx-val-two">
        <section className="tx-val-card">
          <h3>Allocation by bucket</h3>
          <div className="tx-val-alloc" role="img" aria-label={buckets.map((id) => `${labelOf(id)} ${pct(profile.bucketWeights[id])}`).join(", ")}>
            {buckets.map((id) => (
              <span key={id} className={`is-${id}`} style={{ flexGrow: profile.bucketWeights[id] }} title={`${labelOf(id)}: ${pct(profile.bucketWeights[id])} · ${inr(capital * profile.bucketWeights[id])}`} />
            ))}
          </div>
          <ul className="tx-val-legendlist">
            {buckets.map((id) => (
              <li key={id}>
                <i className={`tx-val-swatch is-${id}`} />
                <span>{labelOf(id)}</span>
                <b>{pct(profile.bucketWeights[id])}</b>
                <span className="tx-dim">{inr(capital * profile.bucketWeights[id])}</span>
              </li>
            ))}
          </ul>
          <p className="tx-val-sub">Stocks are equal-weighted inside each bucket. The largest single position is {pct(maxWeight, 1)}.</p>
        </section>
        <section className="tx-val-card">
          <h3>Sector exposure</h3>
          <div className="tx-val-hbars">
            {sectors.map((s) => (
              <Fragment key={s.sector}>
                <span className="tx-val-hbar-name" title={s.sector}>
                  {s.sector}
                </span>
                <span className="tx-val-hbar-track" title={`${s.sector}: ${pct(s.weight, 1)}${s.weight > SECTOR_CAP ? " (over the cap)" : ""}`}>
                  <b className={s.weight > SECTOR_CAP + 1e-9 ? "is-over" : ""} style={{ width: `${(s.weight / maxSector) * 100}%` }} />
                  <i style={{ left: `${(SECTOR_CAP / maxSector) * 100}%` }} />
                </span>
                <span className="tx-val-hbar-value">{pct(s.weight, 1)}</span>
              </Fragment>
            ))}
          </div>
          <p className="tx-val-sub">The line marks the {pct(SECTOR_CAP)} sector cap the portfolio keeps to.</p>
        </section>
      </div>

      <section className="tx-val-card">
        <h3>
          Holdings and what each tranche buys <span className="tx-dim">select a stock for its profile</span>
        </h3>
        <div className="tx-val-tablewrap">
          <table className="tx-scr-table tx-val-table tx-val-holdings" aria-label="Model portfolio holdings">
            <thead>
              <tr>
                <th className="is-left">Stock</th>
                <th>Weight</th>
                <th>Target ₹</th>
                <th>Price</th>
                {tranches.map((t) => (
                  <th key={t.index} title={`Shares in tranche ${t.index + 1} (${pct(t.fraction)} of the target)`}>
                    {t.index === 0 ? "Buy now" : monthLabel(t.when)}
                  </th>
                ))}
                <th>P/E</th>
                <th>Score</th>
              </tr>
            </thead>
            <tbody>
              {buckets.map((bucket) => (
                <Fragment key={bucket}>
                  <tr className="tx-val-group is-static">
                    <td colSpan={6 + tranches.length} className="is-left">
                      <i className={`tx-val-swatch is-${bucket}`} />
                      {labelOf(bucket)} · {pct(profile.bucketWeights[bucket])} · {inr(capital * profile.bucketWeights[bucket])}
                    </td>
                  </tr>
                  {profile.holdings
                    .filter((h) => h.bucket === bucket)
                    .map((h) => {
                      const row = rows.get(h.symbol);
                      const pos = positionOf.get(h.symbol);
                      return (
                        <tr
                          key={h.symbol}
                          data-symbol={h.symbol}
                          tabIndex={0}
                          className={selected === h.symbol ? "is-active" : ""}
                          aria-selected={selected === h.symbol}
                          onClick={() => onOpen(h.symbol)}
                          onKeyDown={(event) => {
                            if (event.key === "Enter" || event.key === " ") {
                              event.preventDefault();
                              onOpen(h.symbol);
                            }
                          }}
                        >
                          <td className="is-left">
                            <span className="tx-val-name">
                              <b>{h.symbol}</b>
                              <span>{row?.name ?? ""}</span>
                            </span>
                          </td>
                          <td>{pct(h.weight, 1)}</td>
                          <td>{inr(pos?.target ?? 0)}</td>
                          <td>{price(row?.price)}</td>
                          {(pos?.shares ?? tranches.map(() => 0)).map((n, i) => (
                            <td key={i} className={n === 0 ? "tx-dim" : ""}>
                              {n}
                            </td>
                          ))}
                          <td>{num(row?.pe)}</td>
                          <td>
                            <ScoreCell value={row?.scores.total ?? null} />
                          </td>
                        </tr>
                      );
                    })}
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
        <p className="tx-val-sub">
          Tranche 1 buys {inr(plan.spent[0])} against the {inr(plan.planned[0])} planned, because orders are whole shares (an expensive share is bought one at a time, so some
          tranches skip it).
          {plan.unaffordable.length > 0 && ` At this capital, ${plan.unaffordable.join(", ")} can't be bought at all (one share costs more than its whole target): raise the capital or leave it out.`}{" "}
          Prices are the {dayLabel(screen.asOf)} closes, so recompute before ordering.
        </p>
      </section>

      <section className="tx-val-card">
        <h3>Entry plan: three tranches</h3>
        <ol className="tx-val-steps">
          {tranches.map((t) => (
            <li key={t.index}>
              <span className="tx-val-when">{t.index === 0 ? `Now · ${dayLabel(t.when)}` : `After ${t.season!.quarter} results · ${dayLabel(t.when)}`}</span>
              <span className="tx-val-amount">{inr(capital * t.fraction)}</span>
              <span className="tx-val-sub">
                Tranche {t.index + 1}, {pct(t.fraction)}
                {t.season ? ` (the ${t.season.label} results are due by ${dayLabel(t.when - 86_400_000)}). ` : ". "}
                {TRANCHE_TEXT[t.index] ?? ""}
              </span>
            </li>
          ))}
        </ol>
        <ul className="tx-val-rules">
          <li>
            <b>Speed-up rule:</b>{" "}
            {niftyClose !== null
              ? `if NIFTY 50 closes below ${Math.round(earlyBuyLevel(niftyClose)).toLocaleString("en-IN")} (${pct(EARLY_BUY_DROP)} under the ${dayLabel(screen.asOf)} close of ${Math.round(niftyClose).toLocaleString("en-IN")}), `
              : `if NIFTY 50 closes ${pct(EARLY_BUY_DROP)} or more under its ${dayLabel(screen.asOf)} close, `}
            buy the next tranche straight away instead of waiting for its date.
          </li>
          <li>
            <b>Before every tranche,</b> re-read each holding&apos;s latest quarter. Skip a stock (and spread its money over the rest of its bucket) if profit fell more than 25% for a
            reason that isn&apos;t one-off, debt jumped, or a governance issue appeared.
          </li>
          <li>
            <b>Small caps fill slowly:</b> use limit orders near the last price and keep each order under 5% of the day&apos;s traded value.
          </li>
        </ul>
      </section>

      <section className="tx-val-card">
        <h3>
          How this basket has behaved (hindsight) <span className="tx-dim">indexed to 100, 3 years to {dayLabel(screen.asOf)}</span>
        </h3>
        {st.curve.t.length > 1 ? <HindsightChart curve={st.curve} /> : <p className="tx-dim">Not enough price history for the basket.</p>}
        <div className="tx-val-tiles">
          <Tile label="Last 1 year" value={pct(st.ret1y, 0, true)} sub={`NIFTY 500 ${pct(st.benchRet1y, 0, true)}`} />
          <Tile label="Last 3 years" value={pct(st.ret3y, 0, true)} sub={`NIFTY 500 ${pct(st.benchRet3y, 0, true)}`} />
          <Tile label="Worst fall, 3 years" value={pct(st.maxDrawdown3y)} sub={`NIFTY 500 ${pct(st.benchMaxDrawdown3y)}`} />
          <Tile label="Volatility, 1 year" value={pct(st.vol)} sub={`NIFTY 500 ${pct(st.benchVol)}`} />
        </div>
        <p className="tx-val-sub tx-val-caption">{hindsightCaption(st)}</p>
      </section>

      <section className="tx-val-card">
        <h3>Holding rules</h3>
        <ul className="tx-val-rules">
          <li>
            <b>Review after each results season</b> (mid-Feb, end-May, mid-Aug, mid-Nov). Re-run the screen once a year after the full-year results (June).
          </li>
          <li>
            <b>Sell or trim</b> when the P/E climbs above 1.2× its own history, when ROCE falls below 12% for two years, when debt/equity goes above 1, or on any governance event
            (auditor exit, pledge spike, regulatory order).
          </li>
          <li>
            <b>Rebalance</b> when a bucket drifts more than 5 points from its target, or a stock grows above 7% of the portfolio.
          </li>
          {cyclicals.length > 0 && (
            <li>
              <b>Cyclicals</b> ({cyclicals.join(", ")}): hold for dividends, and trim if profits run far above their 4-year average.
            </li>
          )}
          <li>
            <b>Expect</b> 2–3 of {profile.holdings.length} names to disappoint badly. That&apos;s normal for value baskets, and diversification is how it still works.
          </li>
        </ul>
      </section>
    </div>
  );
}

function Tile({ label, value, sub }: { label: string; value: string; sub: string }) {
  return (
    <div className="tx-val-tile">
      <span className="tx-val-tile-label">{label}</span>
      <span className="tx-val-tile-value">{value}</span>
      <span className="tx-val-tile-sub">{sub}</span>
    </div>
  );
}
