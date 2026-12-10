"use client";

import { Button, Section, Disclosure, EmptyState, DataTable, Stat, Segmented, InfoTip, Callout } from "@/terminal/kit";

import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import type { ValueBucketId, ValueProfile, ValueProfileId, ValueRow, ValueScreen } from "@/core/value/types";
import { EARLY_BUY_DROP, earlyBuyLevel, entryPlan, orderList, planCsv, planPortfolio, type PortfolioPlan, type Tranche } from "@/core/value/entryPlan";
import { api } from "@/client/api";
import { HindsightChart } from "./ValueCharts";
import { ScoreCell, onRowKey, type OpenStock } from "./ValueTable";
import { Icons } from "./icons";
import { setValuePlan, usePrefs } from "./uiPrefs";
import { BUCKET_ORDER, PROFILE_NOTES, SECTOR_CAP, dayLabel, hindsightCaption, inr, monthLabel, num, pct, price, sectorExposure } from "./valueModel";

// The Value panel's Plan tab (issue #105): a model portfolio for your capital
// and risk profile, how it is spread (a mosaic of every holding by bucket, and
// sector exposure), when to buy (a three-tranche timeline whose orders copy to
// the clipboard), what each tranche buys (the holdings table, exportable as
// CSV), how the basket has moved (hindsight, not a backtest) and when to sell.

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
  "The last 30% once those results are out too. Re-run the screen after the full-year (March-quarter) results."
];

/** Save text as a file (the browser's download), as the Paper panel does. */
function download(name: string, type: string, text: string) {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([text], { type }));
  link.download = name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

const isoDay = (key: number) => new Date(key).toISOString().slice(0, 10);
const trancheLabel = (t: Tranche) => (t.index === 0 ? "Tranche 1 (buy now)" : `Tranche ${t.index + 1} (after ${t.season!.quarter} results)`);

export function ValuePlan({ screen, rows, onOpen, selected }: { screen: ValueScreen; rows: Map<string, ValueRow>; onOpen: OpenStock; selected: string | null }) {
  const capital = usePrefs((prefs) => prefs.valueCapital);
  const profileId = usePrefs((prefs) => prefs.valueProfile);
  const [draft, setDraft] = useState<string | null>(null);
  const { copied, copy, dismiss } = useCopy();
  const profile = screen.profiles.find((p) => p.id === profileId) ?? screen.profiles.find((p) => p.id === "balanced") ?? screen.profiles[0];
  const tranches = useMemo(() => entryPlan(screen.asOf), [screen.asOf]);
  const niftyClose = useNiftyClose(screen.asOf);
  const plan = useMemo(
    () =>
      profile
        ? planPortfolio(
            capital,
            profile.holdings,
            (symbol) => rows.get(symbol)?.price ?? null,
            tranches.map((t) => t.fraction)
          )
        : null,
    [capital, profile, rows, tranches]
  );
  const sectors = useMemo(() => (profile ? sectorExposure(profile.holdings, (symbol) => rows.get(symbol)) : []), [profile, rows]);

  if (!profile || !plan) return <EmptyState title="No model portfolio available" />;

  const st = profile.stats;
  const labelOf = (id: string) => screen.buckets.find((b) => b.id === id)?.label ?? id;
  const buckets = BUCKET_ORDER.filter((id) => (profile.bucketWeights[id] ?? 0) > 0);
  const benchIndex = screen.indices.find((i) => /^nifty 500$/i.test(i.name)) ?? screen.indices.find((i) => /^nifty 50$/i.test(i.name));
  const maxWeight = Math.max(...profile.holdings.map((h) => h.weight));
  const maxSector = Math.max(SECTOR_CAP * 1.2, ...sectors.map((s) => s.weight));
  const cyclicals = profile.holdings.filter((h) => h.bucket === "cyc").map((h) => rows.get(h.symbol)?.name ?? h.symbol);
  const positionOf = new Map(plan.positions.map((p) => [p.symbol, p]));
  const describe = (symbol: string) => {
    const holding = profile.holdings.find((h) => h.symbol === symbol);
    const row = rows.get(symbol);
    return {
      name: row?.name ?? "",
      bucket: holding ? labelOf(holding.bucket) : "",
      sector: row?.sector ?? ""
    };
  };
  const commitCapital = (text: string) => {
    const value = Number(text.replace(/[^\d.]/g, ""));
    if (Number.isFinite(value) && value >= MIN_CAPITAL) setValuePlan({ valueCapital: Math.round(value) });
    setDraft(null);
  };

  return (
    <div className="tx-val-page">
      <Callout kind="warning" title="Research portfolio">
        <InfoTip label="About this portfolio">Illustrative allocation, not personal investment advice. Verify company filings before investing.</InfoTip>
      </Callout>
      <Disclosure summary="Before investing">
        A research screen and a worked example of how to act on it, not personal investment advice. Check each company&apos;s latest filings before buying, and invest only money you won&apos;t need
        for at least 3 years.
      </Disclosure>

      <Section title="Portfolio">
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
            <Segmented
              label="Risk profile"
              options={screen.profiles.map((p) => ({
                value: p.id,
                label: p.label
              }))}
              value={profile.id}
              onChange={(id) => setValuePlan({ valueProfile: id as ValueProfileId })}
            />
          </div>
          <Disclosure summary="Details">{PROFILE_NOTES[profile.id]}</Disclosure>
        </div>
        <div className="tx-val-tiles">
          <Tile label="Stocks" value={String(profile.holdings.length)} sub={`across ${buckets.length} buckets`} />
          <Tile label="Basket P/E" value={num(st.pe)} sub={benchIndex ? `${benchIndex.name}: ${num(benchIndex.pe)}` : "weighted harmonic"} />
          <Tile label="Avg ROCE" value={pct(st.roce)} sub="non-financials, 3 years" />
          <Tile label="Dividend yield" value={pct(st.dividendYield, 1)} sub="trailing, weighted" />
          <Tile label="Beta to NIFTY 500" value={num(st.beta, 2)} sub="last 12 months" />
          <Tile label="Volatility" value={pct(st.vol)} sub={`a year; NIFTY 500 ${pct(st.benchVol)}`} />
        </div>
      </Section>

      <div className="tx-val-two">
        <Section
          title="Allocation"
          info={
            <>
              <span className="tx-dim">every holding, sized by weight and grouped by bucket</span>
            </>
          }
        >
          <Mosaic profile={profile} buckets={buckets} labelOf={labelOf} rows={rows} capital={capital} selected={selected} onOpen={onOpen} />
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
          <Disclosure summary="Details">Stocks are equal-weighted inside each bucket. The largest single position is {pct(maxWeight, 1)}.</Disclosure>
        </Section>
        <Section title="Sector exposure">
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
          <Disclosure summary="Details">The line marks the {pct(SECTOR_CAP)} sector cap the portfolio keeps to.</Disclosure>
        </Section>
      </div>

      <Section
        title="Entry plan"
        info={
          <>
            <span className="tx-dim">each later tranche waits for a fresh results season</span>
          </>
        }
      >
        <Timeline tranches={tranches} capital={capital} plan={plan} asOf={screen.asOf} onCopy={(t) => copy("timeline", trancheLabel(t), orderList(plan, t, trancheLabel(t), screen.asOf))} />
        <CopyStatus copied={copied?.where === "timeline" ? copied : null} onDismiss={dismiss} />
        <Disclosure summary="Rules">
          <ul className="tx-val-rules">
            <li>
              <b>Speed-up rule:</b>{" "}
              {niftyClose !== null
                ? `if NIFTY 50 closes below ${Math.round(earlyBuyLevel(niftyClose)).toLocaleString("en-IN")} (${pct(EARLY_BUY_DROP)} under the ${dayLabel(screen.asOf)} close of ${Math.round(niftyClose).toLocaleString("en-IN")}), `
                : `if NIFTY 50 closes ${pct(EARLY_BUY_DROP)} or more under its ${dayLabel(screen.asOf)} close, `}
              buy the next tranche straight away instead of waiting for its date.
            </li>
            <li>
              <b>Before every tranche,</b> re-read each holding&apos;s latest quarter. Skip a stock (and spread its money over the rest of its bucket) if profit fell more than 25% for a reason that
              isn&apos;t one-off, debt jumped, or a governance issue appeared.
            </li>
            <li>
              <b>Small caps fill slowly:</b> use limit orders near the last price and keep each order under 5% of the day&apos;s traded value.
            </li>
          </ul>
        </Disclosure>
      </Section>

      <Section title="Holdings">
        <div className="tx-val-cardhead">
          <span className="tx-tb-spacer" />
          <Button
            size="sm"
            variant="ghost"
            type="button"
            className="tx-btn"
            onClick={() => copy("holdings", trancheLabel(tranches[0]), orderList(plan, tranches[0], trancheLabel(tranches[0]), screen.asOf))}
            title="Copy tranche 1's orders as text"
          >
            <Icons.clone size={14} /> Copy buy-now orders
          </Button>
          <Button
            size="sm"
            variant="ghost"
            type="button"
            className="tx-btn"
            onClick={() =>
              download(
                `tradex-value-plan-${profile.id}-${isoDay(screen.asOf)}.csv`,
                "text/csv",
                planCsv(plan, tranches, (symbol) => describe(symbol))
              )
            }
            title="Download the holdings and tranche shares as CSV"
          >
            <Icons.list size={14} /> Download CSV
          </Button>
        </div>
        <CopyStatus copied={copied?.where === "holdings" ? copied : null} onDismiss={dismiss} />
        <div className="tx-val-tablewrap">
          <DataTable caption="Model portfolio holdings" className="tx-val-table tx-val-holdings">
            <thead>
              <tr>
                <th className="is-left">Stock</th>
                <th>Weight</th>
                <th className="is-p2">Target ₹</th>
                <th className="is-p3">Price</th>
                {tranches.map((t) => (
                  <th key={t.index} title={`Shares in tranche ${t.index + 1} (${pct(t.fraction)} of the target)`}>
                    {t.index === 0 ? "Buy now" : monthLabel(t.when)}
                  </th>
                ))}
                <th className="is-p3">P/E</th>
                <th className="is-p2">Score</th>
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
                          onKeyDown={(event) => onRowKey(event, h.symbol, onOpen, selected !== null)}
                        >
                          <td className="is-left">
                            <span className="tx-val-name" title={row?.name}>
                              <b>{h.symbol}</b>
                              <span>{row?.name ?? ""}</span>
                            </span>
                          </td>
                          <td className="is-num">{pct(h.weight, 1)}</td>
                          <td className="is-p2">{inr(pos?.target ?? 0)}</td>
                          <td className="is-p3">{price(row?.price)}</td>
                          {(pos?.shares ?? tranches.map(() => 0)).map((n, i) => (
                            <td key={i} className={n === 0 ? "tx-dim" : ""}>
                              {n}
                            </td>
                          ))}
                          <td className="is-p3">{num(row?.pe)}</td>
                          <td className="is-p2">
                            <ScoreCell value={row?.scores.total ?? null} />
                          </td>
                        </tr>
                      );
                    })}
                </Fragment>
              ))}
            </tbody>
          </DataTable>
        </div>
        <Disclosure summary="Details">
          Tranche 1 buys {inr(plan.spent[0])} against the {inr(plan.planned[0])} planned, because orders are whole shares (an expensive share is bought one at a time, so some tranches skip it).
          {plan.unaffordable.length > 0 &&
            ` At this capital, ${plan.unaffordable.join(", ")} can't be bought at all (one share costs more than its whole target): raise the capital or leave it out.`}{" "}
          Prices are the {dayLabel(screen.asOf)} closes, so recompute before ordering.
        </Disclosure>
      </Section>

      <Section
        title="Basket history"
        info={
          <>
            <span className="tx-dim">indexed to 100, 3 years to {dayLabel(screen.asOf)}</span>
          </>
        }
      >
        {st.curve.t.length > 1 ? <HindsightChart curve={st.curve} /> : <EmptyState compact title="Not enough price history for the basket" />}
        <div className="tx-val-tiles">
          <Tile label="Last 1 year" value={pct(st.ret1y, 0, true)} sub={`NIFTY 500 ${pct(st.benchRet1y, 0, true)}`} />
          <Tile label="Last 3 years" value={pct(st.ret3y, 0, true)} sub={`NIFTY 500 ${pct(st.benchRet3y, 0, true)}`} />
          <Tile label="Worst fall, 3 years" value={pct(st.maxDrawdown3y)} sub={`NIFTY 500 ${pct(st.benchMaxDrawdown3y)}`} />
          <Tile label="Volatility, 1 year" value={pct(st.vol)} sub={`NIFTY 500 ${pct(st.benchVol)}`} />
        </div>
        <Disclosure summary="Details">{hindsightCaption(st)}</Disclosure>
      </Section>

      <Section title="Holding rules">
        <Disclosure summary="Rules">
          <ul className="tx-val-rules">
            <li>
              <b>Review after each results season</b> (mid-Feb, end-May, mid-Aug, mid-Nov). Re-run the screen once a year after the full-year results (June).
            </li>
            <li>
              <b>Sell or trim</b> when the P/E climbs above 1.2× its own history, when ROCE falls below 12% for two years, when debt/equity goes above 1, or on any governance event (auditor exit,
              pledge spike, regulatory order).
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
        </Disclosure>
      </Section>
    </div>
  );
}

function Tile({ label, value, sub }: { label: string; value: string; sub: string }) {
  return <Stat label={label} value={value} sub={sub} />;
}

// ------------------------------------------------------------------ copying orders

interface Copied {
  /** Which button asked (the status shows beside it). */
  where: "timeline" | "holdings";
  label: string;
  text: string;
  ok: boolean;
}

/** Copy text to the clipboard; when the browser refuses (no permission, not a secure context), keep the text to show for copying by hand. */
function useCopy() {
  const [copied, setCopied] = useState<Copied | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => void (timer.current && clearTimeout(timer.current)), []);
  const copy = async (where: Copied["where"], label: string, text: string) => {
    if (timer.current) clearTimeout(timer.current);
    try {
      if (!navigator.clipboard?.writeText) throw new Error("no clipboard");
      await navigator.clipboard.writeText(text);
      setCopied({ where, label, text, ok: true });
      timer.current = setTimeout(() => setCopied(null), 3000);
    } catch {
      setCopied({ where, label, text, ok: false });
    }
  };
  return { copied, copy, dismiss: () => setCopied(null) };
}

function CopyStatus({ copied, onDismiss }: { copied: Copied | null; onDismiss?: () => void }) {
  const area = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (copied && !copied.ok) area.current?.select();
  }, [copied]);
  if (!copied) return null;
  if (copied.ok) {
    const count = copied.text.split("\n").filter((line) => line.startsWith("BUY ")).length;
    return (
      <p className="tx-val-copystatus is-ok" role="status" data-testid="value-copy-status">
        <Icons.check size={14} /> Copied {copied.label}: {count} order
        {count === 1 ? "" : "s"}.
      </p>
    );
  }
  return (
    <div className="tx-val-copyfallback" data-testid="value-copy-fallback">
      <p className="tx-val-copystatus" role="status">
        This browser didn&apos;t allow copying. The orders are selected below: press Ctrl+C (⌘C on a Mac).
        {onDismiss && (
          <Button size="sm" variant="ghost" type="button" className="tx-scr-clear" onClick={onDismiss}>
            Close
          </Button>
        )}
      </p>
      <textarea ref={area} className="tx-input" readOnly rows={Math.min(10, copied.text.split("\n").length)} value={copied.text} aria-label={`${copied.label} orders`} />
    </div>
  );
}

// ------------------------------------------------------------------ the tranche timeline

const DAY_MS = 86_400_000;

function Timeline({ tranches, capital, plan, asOf, onCopy }: { tranches: Tranche[]; capital: number; plan: PortfolioPlan; asOf: number; onCopy: (tranche: Tranche) => void }) {
  return (
    <ol className="tx-val-timeline" aria-label="Entry plan timeline">
      {tranches.map((t) => {
        const weeks = Math.round((t.when - asOf) / (7 * DAY_MS));
        const orders = plan.positions.filter((p) => (p.shares[t.index] ?? 0) > 0).length;
        return (
          <li key={t.index} className={t.index === 0 ? "is-now" : ""}>
            <span className="tx-val-tlnode" aria-hidden>
              {t.index + 1}
            </span>
            <span className="tx-val-when">{t.index === 0 ? "Now" : `After ${t.season!.quarter} results`}</span>
            <span className="tx-val-tldate">
              {dayLabel(t.when)}
              {t.index > 0 && <span className="tx-dim"> · in ~{weeks} weeks</span>}
            </span>
            <span className="tx-val-amount">{inr(capital * t.fraction)}</span>
            <span className="tx-val-sub">
              {pct(t.fraction)} · {orders} orders · {inr(plan.spent[t.index] ?? 0)}
            </span>
            <InfoTip label={`About tranche ${t.index + 1}`}>
              {t.season ? `Results due by ${dayLabel(t.when - DAY_MS)}. ` : ""}
              {TRANCHE_TEXT[t.index] ?? ""}
            </InfoTip>
            <Button size="sm" variant="ghost" type="button" className="tx-btn-outline tx-val-tlcopy" onClick={() => onCopy(t)} disabled={!orders}>
              <Icons.clone size={13} /> Copy tranche {t.index + 1} orders
            </Button>
          </li>
        );
      })}
    </ol>
  );
}

// ------------------------------------------------------------------ the allocation mosaic

/** Every holding as a tile: a column per bucket (width = the bucket's weight), each stock a cell (height = its weight). */
function Mosaic({
  profile,
  buckets,
  labelOf,
  rows,
  capital,
  selected,
  onOpen
}: {
  profile: ValueProfile;
  buckets: ValueBucketId[];
  labelOf: (id: string) => string;
  rows: Map<string, ValueRow>;
  capital: number;
  selected: string | null;
  onOpen: OpenStock;
}) {
  return (
    <div className="tx-val-mosaic" role="group" aria-label={`Allocation: ${buckets.map((id) => `${labelOf(id)} ${pct(profile.bucketWeights[id])}`).join(", ")}`}>
      {buckets.map((id) => {
        const holdings = profile.holdings.filter((h) => h.bucket === id);
        return (
          <div key={id} className="tx-val-mosaiccol" style={{ flexGrow: profile.bucketWeights[id] }}>
            {holdings.map((h) => {
              const row = rows.get(h.symbol);
              return (
                <button
                  key={h.symbol}
                  type="button"
                  className={`tx-val-tile-cell ${selected === h.symbol ? "is-selected" : ""}`}
                  style={{
                    flexGrow: h.weight / (profile.bucketWeights[id] || 1)
                  }}
                  onClick={() => onOpen(h.symbol)}
                  title={`${h.symbol}${row ? ` · ${row.name}` : ""}\n${labelOf(id)} · ${pct(h.weight, 1)} · ${inr(capital * h.weight)}`}
                  aria-label={`${h.symbol}, ${pct(h.weight, 1)} of the portfolio, ${labelOf(id)}`}
                >
                  <i className={`is-${id}`} aria-hidden />
                  <span>{h.symbol}</span>
                  <span className="tx-val-tile-w">{pct(h.weight, 1)}</span>
                </button>
              );
            })}
          </div>
        );
      })}
    </div>
  );
}
