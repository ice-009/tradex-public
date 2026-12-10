"use client";

import { Section, Disclosure, EmptyState, InfoTip } from "@/terminal/kit";

import { useMemo } from "react";
import type { ValueCompany } from "@/core/value/types";
import { useValueCompany } from "@/client/valueFeed";
import { ColumnChart, LineChart, type ColumnDatum } from "./ValueCharts";
import { croreShort, fiscalQuarterLabel, fiscalYearLabel, median, quarterlyYoy } from "./valueInsights";
import { dayLabel, monthLabel, num, pct } from "./valueModel";

// The stock drawer's statement history (issue #105, round 2), from
// GET /api/value/company: five fiscal years of revenue, profit and free cash
// flow (small multiples, one axis each), ROCE, the last quarters' profit
// against a year earlier, and the point-in-time P/E against its own median.
// Loading keeps the block's height (no layout shift); unavailable and error
// answers say so, with Retry for an error.

const BLOCK_MIN_H = 520;

export function ValueHistory({ symbol }: { symbol: string }) {
  const { data, loading, retry } = useValueCompany(symbol);

  if (!data || (loading && data.status !== "ready"))
    return (
      <div className="tx-val-history" data-testid="value-history-loading" style={{ minHeight: BLOCK_MIN_H }}>
        <EmptyState kind="loading" title="Loading statement history" />
      </div>
    );
  if (data.status === "unavailable")
    return (
      <div data-testid="value-history-unavailable">
        <EmptyState compact title="No statement history available" action={<InfoTip label="History details">{data.reason}</InfoTip>} />
      </div>
    );
  if (data.status === "error")
    return (
      <div data-testid="value-history-error">
        <EmptyState compact kind="error" title="Statement history unavailable" onRetry={retry}>
          <InfoTip label="History error">{data.error}</InfoTip>
        </EmptyState>
      </div>
    );
  return <HistoryCharts company={data.company} />;
}

function annualColumns(annual: ValueCompany["annual"], pick: (year: ValueCompany["annual"][number]) => number | null, name: string): ColumnDatum[] {
  return annual.map((year) => {
    const value = pick(year);
    return {
      label: fiscalYearLabel(year.end),
      value,
      tip: (
        <>
          <strong>
            {fiscalYearLabel(year.end)} <span className="tx-dim">to {dayLabel(year.end)}</span>
          </strong>
          <span>
            {name} <b>₹{croreShort(value)}</b>
          </span>
          <span className="tx-dim">
            Public from {dayLabel(year.availableFrom)}
            {year.estimated ? " (estimated)" : ""}
          </span>
        </>
      )
    };
  });
}

function HistoryCharts({ company }: { company: ValueCompany }) {
  const annual = useMemo(() => [...company.annual].sort((a, b) => a.end - b.end), [company.annual]);
  const quarters = useMemo(() => quarterlyYoy(company.quarterly).filter((q) => q.yoy !== null), [company.quarterly]);
  const pe = useMemo(() => [...company.peHistory].sort((a, b) => a.t - b.t), [company.peHistory]);
  const peMedian = useMemo(() => median(pe.map((p) => p.pe)), [pe]);
  const lastPe = [...pe].reverse().find((p) => p.pe !== null)?.pe ?? null;

  if (!annual.length && !quarters.length && pe.length < 2) {
    return (
      <div className="tx-val-history" data-testid="value-history">
        <Section title="Five years of results">
          <EmptyState compact title="No statement history available" />
        </Section>
      </div>
    );
  }

  const roce = annual.map((year) => ({ t: year.end, value: year.roce }));
  const hasRoce = roce.filter((p) => p.value !== null).length >= 2;
  const multiples: Array<{ title: string; data: ColumnDatum[] }> = [
    {
      title: "Revenue",
      data: annualColumns(annual, (y) => y.revenue, "Revenue")
    },
    {
      title: "Net profit",
      data: annualColumns(annual, (y) => y.netIncome, "Net profit")
    },
    {
      title: "Free cash flow",
      data: annualColumns(annual, (y) => y.freeCashFlow, "Free cash flow")
    }
  ];

  return (
    <div className="tx-val-history" data-testid="value-history">
      <Section title="Five years of results">
        {annual.length > 0 && (
          <div className="tx-val-histgrid">
            {multiples.map((m) => (
              <figure key={m.title} className="tx-val-fig">
                <figcaption>{m.title}</figcaption>
                <ColumnChart data={m.data} ariaLabel={`${m.title} by fiscal year`} polarity={m.title !== "Revenue"} format={(v) => croreShort(v)} />
              </figure>
            ))}
            <figure className="tx-val-fig">
              <figcaption>ROCE</figcaption>
              {hasRoce ? (
                <LineChart
                  points={roce}
                  ariaLabel="Return on capital employed by fiscal year"
                  format={(v) => pct(v)}
                  label="ROCE"
                  dateLabel={(t) => `${fiscalYearLabel(t)} (to ${dayLabel(t)})`}
                  tickLabel={fiscalYearLabel}
                />
              ) : (
                <EmptyState compact title="Not reported" />
              )}
            </figure>
          </div>
        )}

        {quarters.length === 1 && (
          <Disclosure summary="Details">
            {fiscalQuarterLabel(quarters[0].end)} profit: <b className={quarters[0].yoy! < 0 ? "is-down" : "is-up"}>{pct(quarters[0].yoy, 0, true)}</b> against the same quarter a year earlier.
          </Disclosure>
        )}
        {quarters.length > 1 && (
          <figure className="tx-val-fig">
            <figcaption>Quarterly profit against the same quarter a year earlier</figcaption>
            <ColumnChart
              ariaLabel="Quarterly net profit growth year on year"
              polarity
              format={(v) => pct(v, 0, true)}
              data={quarters.map((q) => ({
                label: fiscalQuarterLabel(q.end),
                value: q.yoy,
                tip: (
                  <>
                    <strong>{fiscalQuarterLabel(q.end)}</strong>
                    <span>
                      Profit vs a year earlier <b>{pct(q.yoy, 0, true)}</b>
                    </span>
                    <span>
                      Net profit <b>₹{croreShort(q.netIncome)}</b>
                    </span>
                  </>
                )
              }))}
            />
          </figure>
        )}

        {pe.filter((p) => p.pe !== null).length >= 2 && (
          <figure className="tx-val-fig">
            <figcaption>
              P/E as it stood each month{" "}
              <span className="tx-dim">
                now {num(lastPe)}
                {peMedian !== null ? `, median ${num(peMedian)}` : ""}
              </span>
            </figcaption>
            <LineChart
              points={pe.map((p) => ({ t: p.t, value: p.pe }))}
              ariaLabel="Point-in-time P/E by month against its median"
              format={(v) => num(v, v >= 100 ? 0 : 1)}
              label="P/E"
              reference={peMedian !== null ? { value: peMedian, label: "Median" } : null}
              dateLabel={monthLabel}
            />
            <Disclosure summary="Details">On the trailing profit public at each month end, so it never uses results that weren&apos;t out yet. Gaps are loss-making months.</Disclosure>
          </figure>
        )}
      </Section>
    </div>
  );
}
