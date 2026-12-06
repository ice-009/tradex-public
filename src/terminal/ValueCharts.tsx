"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { dayLabel, pct } from "./valueModel";

// The Value panel's small SVG charts (issue #105), drawn at the element's real
// pixel width so lines stay crisp: the hindsight basket-vs-NIFTY 500 lines, a
// stock's 1-year sparkline, and horizontal bars for the Market tab. One hue for
// a single series, a neutral grey for the benchmark, 2px lines, a recessive
// grid, and a tooltip on hover; text stays in the ink tokens.

function useWidth<T extends HTMLElement>() {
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

  if (n < 2) return <p className="tx-dim">No price history.</p>;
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
