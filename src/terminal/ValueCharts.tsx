"use client";

import { EmptyState } from "@/terminal/kit";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { dayLabel, pct } from "./valueModel";

// The Value panel's small SVG charts (issue #105), drawn at the element's real
// pixel width so lines stay crisp: the hindsight basket-vs-NIFTY 500 lines, a
// stock's 1-year sparkline, and horizontal bars for the Market tab. One hue for
// a single series, a neutral grey for the benchmark, 2px lines, a recessive
// grid, and a tooltip on hover; text stays in the ink tokens.

export function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const observer = new ResizeObserver(([entry]) => setWidth(Math.floor(entry.contentRect.width)));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return [ref, width] as const;
}

function niceTicks(min: number, max: number, count: number): number[] {
  if (!(max > min)) return [min];
  const raw = (max - min) / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? raw;
  const out: number[] = [];
  for (let v = Math.ceil(min / step) * step; v <= max + step * 1e-9; v += step) out.push(Math.round(v * 1e6) / 1e6);
  return out;
}

const HINDSIGHT_H = 240;
const HPAD = { top: 10, right: 44, bottom: 22, left: 6 };

/** Today's basket vs NIFTY 500, both indexed to 100 at the start, weekly. */
export function HindsightChart({ curve }: { curve: { t: number[]; basket: number[]; bench: number[] } }) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const n = curve.t.length;
  const geo = useMemo(() => {
    if (!width || n < 2) return null;
    const plotW = Math.max(10, width - HPAD.left - HPAD.right);
    const plotH = HINDSIGHT_H - HPAD.top - HPAD.bottom;
    const values = [...curve.basket, ...curve.bench].map((v) => v * 100);
    const lo = Math.min(...values);
    const hi = Math.max(...values);
    const pad = (hi - lo) * 0.06 || 1;
    const y0 = lo - pad;
    const y1 = hi + pad;
    const x = (i: number) => HPAD.left + (i / (n - 1)) * plotW;
    const y = (v: number) => HPAD.top + (1 - (v * 100 - y0) / (y1 - y0)) * plotH;
    const path = (series: number[]) => series.map((v, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join("");
    const years: number[] = [];
    curve.t.forEach((t, i) => {
      if (i && new Date(t).getUTCFullYear() !== new Date(curve.t[i - 1]).getUTCFullYear()) years.push(i);
    });
    return { plotW, x, y, yTicks: niceTicks(y0, y1, 4), years, basket: path(curve.basket), bench: path(curve.bench) };
  }, [width, n, curve]);

  const onMove = (event: React.PointerEvent<SVGSVGElement>) => {
    if (!geo) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const i = Math.round(((event.clientX - rect.left - HPAD.left) / geo.plotW) * (n - 1));
    setHover(Math.min(n - 1, Math.max(0, i)));
  };

  return (
    <div className="tx-val-chart" ref={ref}>
      <div className="tx-val-legend">
        <span>
          <i className="tx-val-key is-s1" /> This basket (today&apos;s picks)
        </span>
        <span>
          <i className="tx-val-key is-bench" /> NIFTY 500
        </span>
      </div>
      {geo && (
        <svg
          width={width}
          height={HINDSIGHT_H}
          onPointerMove={onMove}
          onPointerDown={onMove}
          onPointerLeave={() => setHover(null)}
          role="img"
          aria-label="Today's basket against NIFTY 500 over 3 years, both indexed to 100 at the start"
        >
          {geo.yTicks.map((v) => (
            <g key={v}>
              <line className="tx-val-grid" x1={HPAD.left} x2={HPAD.left + geo.plotW} y1={geo.y(v / 100)} y2={geo.y(v / 100)} />
              <text className="tx-val-axis" x={HPAD.left + geo.plotW + 6} y={geo.y(v / 100) + 3.5}>
                {v}
              </text>
            </g>
          ))}
          {geo.years.map((i) => (
            <text key={i} className="tx-val-axis" x={geo.x(i)} y={HINDSIGHT_H - 6} textAnchor="middle">
              {new Date(curve.t[i]).getUTCFullYear()}
            </text>
          ))}
          <path className="tx-val-line is-bench" d={geo.bench} />
          <path className="tx-val-line is-s1" d={geo.basket} />
          {hover !== null ? (
            <g>
              <line className="tx-val-cross" x1={geo.x(hover)} x2={geo.x(hover)} y1={HPAD.top} y2={HINDSIGHT_H - HPAD.bottom} />
              <circle className="tx-val-dot is-bench" cx={geo.x(hover)} cy={geo.y(curve.bench[hover])} r={4} />
              <circle className="tx-val-dot is-s1" cx={geo.x(hover)} cy={geo.y(curve.basket[hover])} r={4} />
            </g>
          ) : (
            <g>
              <circle className="tx-val-dot is-bench" cx={geo.x(n - 1)} cy={geo.y(curve.bench[n - 1])} r={4} />
              <circle className="tx-val-dot is-s1" cx={geo.x(n - 1)} cy={geo.y(curve.basket[n - 1])} r={4} />
            </g>
          )}
        </svg>
      )}
      {geo && hover !== null && (
        <div className="tx-val-tip" style={{ left: Math.min(width - 180, Math.max(0, geo.x(hover) + 12)), top: 30 }}>
          <strong>{dayLabel(curve.t[hover])}</strong>
          <span>
            <i className="tx-val-key is-s1" /> Basket <b>{(curve.basket[hover] * 100).toFixed(1)}</b>
          </span>
          <span>
            <i className="tx-val-key is-bench" /> NIFTY 500 <b>{(curve.bench[hover] * 100).toFixed(1)}</b>
          </span>
        </div>
      )}
    </div>
  );
}

const SPARK_H = 110;
const SPAD = { top: 8, right: 6, bottom: 8, left: 6 };

/** A stock's weekly closes over the last year (first = 1), with the screen day's price as the reference. */
export function Sparkline({ spark, asOf }: { spark: number[]; asOf: number }) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const n = spark.length;
  const geo = useMemo(() => {
    if (!width || n < 2) return null;
    const plotW = Math.max(10, width - SPAD.left - SPAD.right);
    const lo = Math.min(...spark);
    const hi = Math.max(...spark);
    const x = (i: number) => SPAD.left + (i / (n - 1)) * plotW;
    const y = (v: number) => SPAD.top + (1 - (v - lo) / (hi - lo || 1)) * (SPARK_H - SPAD.top - SPAD.bottom);
    const line = spark.map((v, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join("");
    return { plotW, x, y, line, area: `${line}L${x(n - 1).toFixed(1)},${SPARK_H - SPAD.bottom}L${x(0).toFixed(1)},${SPARK_H - SPAD.bottom}Z` };
  }, [width, n, spark]);

  if (n < 2) return <EmptyState compact title="No price history" />;
  const last = spark[n - 1];
  const onMove = (event: React.PointerEvent<SVGSVGElement>) => {
    if (!geo) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const i = Math.round(((event.clientX - rect.left - SPAD.left) / geo.plotW) * (n - 1));
    setHover(Math.min(n - 1, Math.max(0, i)));
  };
  const weeks = hover === null ? 0 : n - 1 - hover;

  return (
    <div className="tx-val-chart" ref={ref}>
      {geo && (
        <svg width={width} height={SPARK_H} onPointerMove={onMove} onPointerDown={onMove} onPointerLeave={() => setHover(null)} role="img" aria-label="Price over the last year, weekly">
          <line className="tx-val-base" x1={SPAD.left} x2={SPAD.left + geo.plotW} y1={geo.y(spark[0])} y2={geo.y(spark[0])} />
          <path className="tx-val-area" d={geo.area} />
          <path className="tx-val-line is-s1" d={geo.line} />
          {hover !== null && <line className="tx-val-cross" x1={geo.x(hover)} x2={geo.x(hover)} y1={SPAD.top} y2={SPARK_H - SPAD.bottom} />}
          <circle className="tx-val-dot is-s1" cx={geo.x(hover ?? n - 1)} cy={geo.y(spark[hover ?? n - 1])} r={4} />
        </svg>
      )}
      {geo && hover !== null && (
        <div className="tx-val-tip" style={{ left: Math.min(width - 180, Math.max(0, geo.x(hover) + 12)), top: 4 }}>
          <strong>{weeks === 0 ? dayLabel(asOf) : `~${weeks} week${weeks === 1 ? "" : "s"} before ${dayLabel(asOf)}`}</strong>
          <span>
            Price vs the screen day <b>{pct(spark[hover] / last - 1, 1, true)}</b>
          </span>
          <span>
            Since a year earlier <b>{pct(spark[hover] / spark[0] - 1, 1, true)}</b>
          </span>
        </div>
      )}
    </div>
  );
}

export interface BarDatum {
  name: string;
  value: number;
  /** The benchmark bar: neutral grey. */
  bench?: boolean;
  label: string;
  tip: ReactNode;
}

const ROW_H = 24;

/** Shorten a row name to fit `width` px at ~6.6 px a character (the tooltip has it in full). */
const fitName = (name: string, width: number) => {
  const max = Math.max(6, Math.floor(width / 6.6));
  return name.length <= max ? name : `${name.slice(0, max - 1).trimEnd()}…`;
};

/** Horizontal bars, one per row, from a zero line (negative values go left). */
export function BarChart({ data, min, max, ticks, format, ariaLabel }: { data: BarDatum[]; min: number; max: number; ticks: number[]; format: (v: number) => string; ariaLabel: string }) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<{ index: number; x: number; y: number } | null>(null);
  const labelW = Math.min(210, Math.max(120, width * 0.36));
  const valueW = 46;
  const plotW = Math.max(10, width - labelW - valueW - 8);
  const height = data.length * ROW_H + 22;
  const x = (v: number) => labelW + ((v - min) / (max - min || 1)) * plotW;
  const zero = x(Math.max(min, Math.min(max, 0)));

  return (
    <div className="tx-val-chart" ref={ref}>
      {width > 0 && (
        <svg width={width} height={height} role="img" aria-label={ariaLabel} onPointerLeave={() => setHover(null)}>
          {ticks.map((v) => (
            <g key={v}>
              <line className="tx-val-grid" x1={x(v)} x2={x(v)} y1={0} y2={height - 18} />
              <text className="tx-val-axis" x={x(v)} y={height - 4} textAnchor="middle">
                {format(v)}
              </text>
            </g>
          ))}
          <line className="tx-val-zero" x1={zero} x2={zero} y1={0} y2={height - 18} />
          {data.map((d, i) => {
            const top = i * ROW_H + 4;
            const end = x(Math.max(min, Math.min(max, d.value)));
            const left = Math.min(zero, end);
            const barW = Math.max(2, Math.abs(end - zero));
            return (
              <g
                key={d.name}
                className={hover?.index === i ? "is-hover" : ""}
                onPointerMove={(event) => {
                  const box = (event.currentTarget.ownerSVGElement as SVGSVGElement).getBoundingClientRect();
                  setHover({ index: i, x: event.clientX - box.left, y: event.clientY - box.top });
                }}
              >
                <rect className="tx-val-hit" x={0} y={top - 2} width={width} height={ROW_H} />
                <text className="tx-val-barname" x={labelW - 8} y={top + 12} textAnchor="end">
                  {fitName(d.name, labelW - 12)}
                </text>
                <rect className={`tx-val-bar ${d.bench ? "is-bench" : "is-s1"}`} x={left} y={top + 3} width={barW} height={12} rx={2} />
                <text className="tx-val-barvalue" x={Math.max(end, zero) + 6} y={top + 12}>
                  {d.label}
                </text>
              </g>
            );
          })}
        </svg>
      )}
      {hover && (
        <div className="tx-val-tip" style={{ left: Math.min(width - 200, Math.max(0, hover.x + 12)), top: Math.max(0, hover.y - 64) }}>
          {data[hover.index].tip}
        </div>
      )}
    </div>
  );
}

/** A column's path: square at the baseline `y0`, 4px rounded at the data end `y1` (either direction). */
function columnPath(x: number, w: number, y0: number, y1: number): string {
  const h = Math.abs(y1 - y0);
  const r = Math.min(4, w / 2, h);
  const up = y1 < y0;
  const end = y1;
  const s = up ? 1 : -1; // direction from the data end back toward the baseline
  return [
    `M${x},${y0}`,
    `L${x},${end + s * r}`,
    `Q${x},${end} ${x + r},${end}`,
    `L${x + w - r},${end}`,
    `Q${x + w},${end} ${x + w},${end + s * r}`,
    `L${x + w},${y0}`,
    "Z",
  ].join("");
}

export interface ColumnDatum {
  label: string;
  value: number | null;
  tip: ReactNode;
}

const COL_H = 120;
const CPAD = { top: 16, right: 4, bottom: 18, left: 4 };

/**
 * Vertical columns from a zero line, one per period, one series (the card's
 * title names it). `polarity` colours gains and losses (up/down tokens);
 * otherwise one hue. The newest value is labelled; the rest are in the tooltip.
 */
export function ColumnChart({ data, ariaLabel, polarity = false, format }: { data: ColumnDatum[]; ariaLabel: string; polarity?: boolean; format: (value: number) => string }) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const values = data.map((d) => d.value).filter((v): v is number => v !== null && Number.isFinite(v));
  const lo = Math.min(0, ...values);
  const hi = Math.max(0, ...values);
  const plotW = Math.max(10, width - CPAD.left - CPAD.right);
  const plotH = COL_H - CPAD.top - CPAD.bottom;
  const y = (v: number) => CPAD.top + (1 - (v - lo) / (hi - lo || 1)) * plotH;
  const slot = data.length ? plotW / data.length : plotW;
  const barW = Math.min(24, Math.max(4, slot * 0.6));
  const zero = y(0);
  const lastIndex = data.map((d) => d.value !== null).lastIndexOf(true);

  return (
    <div className="tx-val-chart" ref={ref}>
      {width > 0 && (
        <svg width={width} height={COL_H} role="img" aria-label={ariaLabel} onPointerLeave={() => setHover(null)}>
          <line className="tx-val-zero" x1={CPAD.left} x2={CPAD.left + plotW} y1={zero} y2={zero} />
          {data.map((d, i) => {
            const cx = CPAD.left + slot * i + slot / 2;
            const v = d.value;
            const tone = v === null ? "" : polarity ? (v < 0 ? "is-neg" : "is-pos") : "is-s1";
            return (
              <g key={`${d.label}-${i}`} className={hover === i ? "is-hover" : ""} onPointerMove={() => setHover(i)} onPointerDown={() => setHover(i)}>
                <rect className="tx-val-hit" x={cx - slot / 2} y={0} width={slot} height={COL_H - CPAD.bottom + 2} />
                {v !== null && Number.isFinite(v) && Math.abs(y(v) - zero) >= 0.5 && <path className={`tx-val-col ${tone}`} d={columnPath(cx - barW / 2, barW, zero, y(v))} />}
                {v === null && (
                  <text className="tx-val-axis" x={cx} y={zero - 4} textAnchor="middle">
                    –
                  </text>
                )}
                {i === lastIndex && v !== null && (
                  <text className="tx-val-barvalue" x={cx} y={v >= 0 ? y(v) - 4 : y(v) + 11} textAnchor="middle">
                    {format(v)}
                  </text>
                )}
                <text className="tx-val-axis" x={cx} y={COL_H - 4} textAnchor="middle">
                  {d.label}
                </text>
              </g>
            );
          })}
        </svg>
      )}
      {hover !== null && data[hover] && (
        <div className="tx-val-tip" style={{ left: Math.min(Math.max(0, width - 180), Math.max(0, CPAD.left + slot * hover + slot / 2 + 10)), top: 4 }}>
          {data[hover].tip}
        </div>
      )}
    </div>
  );
}

export interface LinePoint {
  t: number;
  value: number | null;
}

const LINE_H = 120;
/** Least horizontal room between two x-axis labels of a line chart, px ("FY26" in the axis font is ~26 px). */
const MIN_LABEL_GAP = 36;
const LPAD = { top: 10, right: 40, bottom: 18, left: 4 };

/**
 * One series over time (2px line, crosshair + tooltip), with an optional
 * labelled reference level (e.g. the stock's own median P/E). Gaps (null) break
 * the line. The y-axis sits on the right, as on the terminal's charts.
 */
export function LineChart({
  points,
  ariaLabel,
  format,
  reference,
  label,
  dateLabel = (t: number) => dayLabel(t),
  tickLabel = (t: number) => String(new Date(t).getUTCFullYear()),
}: {
  points: LinePoint[];
  ariaLabel: string;
  format: (value: number) => string;
  reference?: { value: number; label: string } | null;
  label: string;
  dateLabel?: (t: number) => string;
  tickLabel?: (t: number) => string;
}) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const n = points.length;
  const geo = useMemo(() => {
    const values = points.map((p) => p.value).filter((v): v is number => v !== null && Number.isFinite(v));
    if (!width || n < 2 || !values.length) return null;
    if (reference) values.push(reference.value);
    const lo = Math.min(...values);
    const hi = Math.max(...values);
    const pad = (hi - lo) * 0.08 || Math.abs(hi) * 0.1 || 1;
    const y0 = lo - pad;
    const y1 = hi + pad;
    const plotW = Math.max(10, width - LPAD.left - LPAD.right);
    const plotH = LINE_H - LPAD.top - LPAD.bottom;
    const x = (i: number) => LPAD.left + (i / (n - 1)) * plotW;
    const y = (v: number) => LPAD.top + (1 - (v - y0) / (y1 - y0)) * plotH;
    let d = "";
    let pen = false;
    points.forEach((p, i) => {
      if (p.value === null || !Number.isFinite(p.value)) {
        pen = false;
        return;
      }
      d += `${pen ? "L" : "M"}${x(i).toFixed(1)},${y(p.value).toFixed(1)}`;
      pen = true;
    });
    // Few points (fiscal years): label each with `tickLabel`; many (months): mark each new calendar year.
    const candidates: number[] = [];
    points.forEach((p, i) => {
      if (n <= 8 || (i && new Date(p.t).getUTCFullYear() !== new Date(points[i - 1].t).getUTCFullYear())) candidates.push(i);
    });
    // Keep labels at least MIN_LABEL_GAP px apart (a narrow drawer chart can't fit "FY22 … FY26"): always the last, then every one that clears the gap going back.
    const years: number[] = [];
    for (let k = candidates.length - 1; k >= 0; k -= 1) {
      const i = candidates[k];
      if (!years.length || x(years[years.length - 1]) - x(i) >= MIN_LABEL_GAP) years.push(i);
    }
    years.reverse();
    return { x, y, plotW, d, ticks: niceTicks(y0, y1, 3), years };
  }, [width, n, points, reference]);

  if (n < 2) return <EmptyState compact title="Not enough history" />;
  const onMove = (event: React.PointerEvent<SVGSVGElement>) => {
    if (!geo) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const i = Math.round(((event.clientX - rect.left - LPAD.left) / geo.plotW) * (n - 1));
    setHover(Math.min(n - 1, Math.max(0, i)));
  };
  const lastIndex = points.map((p) => p.value !== null).lastIndexOf(true);
  const focus = hover ?? lastIndex;
  const fp = focus >= 0 ? points[focus] : null;

  return (
    <div className="tx-val-chart" ref={ref}>
      {geo && (
        <svg width={width} height={LINE_H} role="img" aria-label={ariaLabel} onPointerMove={onMove} onPointerDown={onMove} onPointerLeave={() => setHover(null)}>
          {geo.ticks.map((v) => (
            <g key={v}>
              <line className="tx-val-grid" x1={LPAD.left} x2={LPAD.left + geo.plotW} y1={geo.y(v)} y2={geo.y(v)} />
              <text className="tx-val-axis" x={LPAD.left + geo.plotW + 6} y={geo.y(v) + 3.5}>
                {format(v)}
              </text>
            </g>
          ))}
          {geo.years.map((i) => (
            <text key={i} className="tx-val-axis" x={geo.x(i)} y={LINE_H - 4} textAnchor={n <= 8 && i === 0 ? "start" : n <= 8 && i === n - 1 ? "end" : "middle"}>
              {n <= 8 ? tickLabel(points[i].t) : new Date(points[i].t).getUTCFullYear()}
            </text>
          ))}
          {reference && (
            <g>
              <line className="tx-val-ref" x1={LPAD.left} x2={LPAD.left + geo.plotW} y1={geo.y(reference.value)} y2={geo.y(reference.value)} />
              <text className="tx-val-reflabel" x={LPAD.left + 2} y={geo.y(reference.value) - 4}>
                {reference.label}
              </text>
            </g>
          )}
          <path className="tx-val-line is-s1" d={geo.d} />
          {hover !== null && <line className="tx-val-cross" x1={geo.x(hover)} x2={geo.x(hover)} y1={LPAD.top} y2={LINE_H - LPAD.bottom} />}
          {fp && fp.value !== null && <circle className="tx-val-dot is-s1" cx={geo.x(focus)} cy={geo.y(fp.value)} r={4} />}
        </svg>
      )}
      {geo && hover !== null && (
        <div className="tx-val-tip" style={{ left: Math.min(Math.max(0, width - 180), Math.max(0, geo.x(hover) + 12)), top: 4 }}>
          <strong>{dateLabel(points[hover].t)}</strong>
          <span>
            <i className="tx-val-key is-s1" /> {label} <b>{points[hover].value === null ? "–" : format(points[hover].value!)}</b>
          </span>
          {reference && (
            <span>
              <i className="tx-val-key is-ref" /> {reference.label} <b>{format(reference.value)}</b>
            </span>
          )}
        </div>
      )}
    </div>
  );
}

/** A tiny decorative 1-year line for idea cards (the drawer has the full, interactive one). */
export function MiniSpark({ spark, width = 120, height = 32 }: { spark: number[]; width?: number; height?: number }) {
  if (spark.length < 2) return <svg width={width} height={height} aria-hidden />;
  const lo = Math.min(...spark);
  const hi = Math.max(...spark);
  const x = (i: number) => 1 + (i / (spark.length - 1)) * (width - 6);
  const y = (v: number) => 3 + (1 - (v - lo) / (hi - lo || 1)) * (height - 6);
  const d = spark.map((v, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join("");
  const last = spark.length - 1;
  return (
    <svg className="tx-val-minispark" width={width} height={height} viewBox={`0 0 ${width} ${height}`} aria-hidden>
      <line className="tx-val-base" x1={1} x2={width - 5} y1={y(spark[0])} y2={y(spark[0])} />
      <path className="tx-val-line is-s1" d={d} />
      <circle className="tx-val-dot is-s1" cx={x(last)} cy={y(spark[last])} r={3} />
    </svg>
  );
}

/** A 0–100 track with a marker (e.g. an index P/E percentile), the midpoint ticked. */
export function Gauge({ value, label }: { value: number | null; label: string }) {
  const v = value === null ? null : Math.max(0, Math.min(100, value));
  return (
    <span className="tx-val-gauge" role="img" aria-label={label} title={label}>
      <span className="tx-val-gauge-mid" />
      {v !== null && <span className="tx-val-gauge-dot" style={{ left: `${v}%` }} />}
    </span>
  );
}
