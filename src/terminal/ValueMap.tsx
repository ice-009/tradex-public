"use client";

import { DataTable, Section, Disclosure, Select, Button, EmptyState } from "@/terminal/kit";

import { useMemo, useState, type KeyboardEvent, type PointerEvent } from "react";
import type { ValueRow, ValueScreen, ValueStrategy } from "@/core/value/types";
import { useWidth } from "./ValueCharts";
import { MAP_GROUPS, MAP_GROUP_ORDER, QUADRANTS, bubbleRadius, mapGroupOf, nearestPoint, quadrantOf, sectorGrid, type MapGroup, type Quadrant, type SectorCell } from "./valueInsights";
import { STRATEGIES, STRATEGY_ORDER, crore, num, pct, sectorsOf } from "./valueModel";

// The Value panel's Map tab (issue #105): every scored company placed by its
// value score (x, right = cheaper) and quality score (y, up = better), bubble
// area = market cap, coloured by the shortlist it made (three validated hues
// and a neutral grey: a scatter carries at most three hues). Hover or arrow
// keys show a company; click or Enter opens its drawer. Below it, a grid of
// each sector's medians. The Explore tab is the table view of the same rows.

interface MapFilters {
  passingOnly: boolean;
  listedOnly: boolean;
  sector: string;
  strategy: ValueStrategy | "";
}
const kept: { filters: MapFilters } = {
  filters: { passingOnly: false, listedOnly: false, sector: "", strategy: "" }
};

const MAP_H = 420;
const PAD = { top: 12, right: 16, bottom: 34, left: 40 };

export function ValueMap({ screen, onOpen, selected, onExploreSector }: { screen: ValueScreen; onOpen: (symbol: string) => void; selected: string | null; onExploreSector: (sector: string) => void }) {
  const [filters, setFiltersState] = useState<MapFilters>(kept.filters);
  const setFilters = (patch: Partial<MapFilters>) => {
    const next = { ...filters, ...patch };
    kept.filters = next;
    setFiltersState(next);
  };
  const sectors = useMemo(() => sectorsOf(screen.rows), [screen.rows]);
  const scored = useMemo(() => screen.rows.filter((row) => row.scores.value !== null && row.scores.quality !== null), [screen.rows]);
  const visible = useMemo(
    () => scored.filter((row) => (!filters.passingOnly || row.passes) && (!filters.listedOnly || row.lists.length > 0) && (!filters.strategy || row.strategies.includes(filters.strategy))),
    [scored, filters.passingOnly, filters.listedOnly, filters.strategy]
  );
  const counts = useMemo(() => {
    const out: Record<Quadrant, number> = {
      cheap_good: 0,
      good: 0,
      cheap: 0,
      neither: 0
    };
    for (const row of visible) if (!filters.sector || row.sector === filters.sector) out[quadrantOf(row)!] += 1;
    return out;
  }, [visible, filters.sector]);
  const groupCounts = useMemo(() => {
    const out: Record<MapGroup, number> = {
      core: 0,
      small: 0,
      fin: 0,
      other: 0
    };
    for (const row of visible) out[mapGroupOf(row)] += 1;
    return out;
  }, [visible]);
  const grid = useMemo(() => sectorGrid(screen.rows), [screen.rows]);

  return (
    <div className="tx-val-page">
      <Section
        title="Value map"
        info={
          <>
            <span className="tx-dim">right = cheaper, up = better business; bubble size = market cap</span>
          </>
        }
      >
        <div className="tx-val-filters" role="group" aria-label="Map filters">
          <Button
            size="sm"
            type="button"
            className={`tx-scr-chip ${filters.passingOnly ? "is-active" : ""}`}
            pressed={filters.passingOnly}
            onClick={() => setFilters({ passingOnly: !filters.passingOnly })}
          >
            Pass the red flags
          </Button>
          <Button
            size="sm"
            type="button"
            className={`tx-scr-chip ${filters.listedOnly ? "is-active" : ""}`}
            pressed={filters.listedOnly}
            onClick={() => setFilters({ listedOnly: !filters.listedOnly })}
          >
            On a shortlist
          </Button>
          <Select
            label="Picked by" aria-label="Picked by"
            value={filters.strategy}
            options={[
              { value: "", label: "Any strategy" },
              ...STRATEGY_ORDER.map((id) => ({
                value: id,
                label: STRATEGIES[id].name
              }))
            ]}
            onChange={(value) => setFilters({ strategy: value as MapFilters["strategy"] })}
          />
          <Select
            label="Highlight a sector" aria-label="Highlight a sector"
            value={filters.sector}
            options={[{ value: "", label: "All sectors" }, ...sectors.map((value) => ({ value, label: value }))]}
            onChange={(value) => setFilters({ sector: value })}
          />
          <span className="tx-val-count">
            {visible.length.toLocaleString("en-IN")} of {scored.length.toLocaleString("en-IN")} companies
          </span>
        </div>
        <ul className="tx-val-legend tx-val-maplegend" aria-label="Colour key">
          {MAP_GROUP_ORDER.map((group) => (
            <li key={group}>
              <i className={`tx-val-dotkey is-${group}`} /> {MAP_GROUPS[group]} <span className="tx-dim">{groupCounts[group]}</span>
            </li>
          ))}
        </ul>
        {visible.length ? <Scatter rows={visible} sector={filters.sector} selected={selected} onOpen={onOpen} /> : <EmptyState compact title="No companies match these filters" />}
        <ul className="tx-val-quads">
          {(["cheap_good", "good", "cheap", "neither"] as Quadrant[]).map((q) => (
            <li key={q} title={QUADRANTS[q].explain}>
              <b>{counts[q].toLocaleString("en-IN")}</b> {QUADRANTS[q].label}
            </li>
          ))}
        </ul>
        <Disclosure summary="Details">
          Scores are percentile ranks within non-financials or within financials, so a bank and a cement maker sit on comparable scales. Use Explore for the same companies as a table.
        </Disclosure>
      </Section>

      <SectorGrid cells={grid} onExploreSector={onExploreSector} />
    </div>
  );
}

// ------------------------------------------------------------------ scatter

interface Point {
  row: ValueRow;
  x: number;
  y: number;
  r: number;
  group: MapGroup;
}

function Scatter({ rows, sector, selected, onOpen }: { rows: ValueRow[]; sector: string; selected: string | null; onOpen: (symbol: string) => void }) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const [cursor, setCursor] = useState<number | null>(null);
  const plotW = Math.max(10, width - PAD.left - PAD.right);
  const plotH = MAP_H - PAD.top - PAD.bottom;

  // Largest first, so small bubbles draw on top and stay reachable.
  const points = useMemo<Point[]>(() => {
    const maxCap = Math.max(1, ...rows.map((row) => row.marketCap));
    return [...rows]
      .sort((a, b) => b.marketCap - a.marketCap)
      .map((row) => ({
        row,
        x: PAD.left + row.scores.value! * plotW,
        y: PAD.top + (1 - row.scores.quality!) * plotH,
        r: bubbleRadius(row.marketCap, maxCap),
        group: mapGroupOf(row)
      }));
  }, [rows, plotW, plotH]);
  // Keyboard order: best composite first.
  const keyOrder = useMemo(
    () =>
      points
        .map((point, index) => ({ index, total: point.row.scores.total ?? -1 }))
        .sort((a, b) => b.total - a.total)
        .map((entry) => entry.index),
    [points]
  );

  const active = hover ?? (cursor !== null ? keyOrder[cursor] : null);
  const point = active !== null ? points[active] : undefined;

  const onMove = (event: PointerEvent<SVGSVGElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    const index = nearestPoint(points, event.clientX - box.left, event.clientY - box.top, 24);
    setHover(index >= 0 ? index : null);
  };
  const onKey = (event: KeyboardEvent<SVGSVGElement>) => {
    if (!points.length) return;
    const step = event.key === "ArrowRight" || event.key === "ArrowDown" ? 1 : event.key === "ArrowLeft" || event.key === "ArrowUp" ? -1 : 0;
    if (step) {
      event.preventDefault();
      setHover(null);
      setCursor((current) => (current === null ? 0 : (current + step + keyOrder.length) % keyOrder.length));
    } else if ((event.key === "Enter" || event.key === " ") && point) {
      event.preventDefault();
      onOpen(point.row.symbol);
    }
  };

  const ticks = [0, 0.25, 0.5, 0.75, 1];
  const tipLeft = point ? (point.x + 14 + 220 > width ? point.x - 14 - 220 : point.x + 14) : 0;
  const tipTop = point ? Math.min(MAP_H - 150, Math.max(0, point.y - 40)) : 0;

  return (
    <div className="tx-val-chart tx-val-map" ref={ref}>
      {width > 0 && (
        <svg
          width={width}
          height={MAP_H}
          role="img"
          tabIndex={0}
          aria-label={`Value score against quality score for ${rows.length} companies. Arrow keys step through them, best score first; Enter opens one.`}
          onPointerMove={onMove}
          onPointerLeave={() => setHover(null)}
          onClick={() => point && onOpen(point.row.symbol)}
          onKeyDown={onKey}
          onBlur={() => setCursor(null)}
          className={point ? "is-pointing" : ""}
        >
          {ticks.map((t) => (
            <g key={t}>
              <line className="tx-val-grid" x1={PAD.left + t * plotW} x2={PAD.left + t * plotW} y1={PAD.top} y2={PAD.top + plotH} />
              <line className="tx-val-grid" x1={PAD.left} x2={PAD.left + plotW} y1={PAD.top + (1 - t) * plotH} y2={PAD.top + (1 - t) * plotH} />
              <text className="tx-val-axis" x={PAD.left + t * plotW} y={MAP_H - 18} textAnchor="middle">
                {Math.round(t * 100)}
              </text>
              <text className="tx-val-axis" x={PAD.left - 6} y={PAD.top + (1 - t) * plotH + 3.5} textAnchor="end">
                {Math.round(t * 100)}
              </text>
            </g>
          ))}
          <line className="tx-val-zero" x1={PAD.left + plotW / 2} x2={PAD.left + plotW / 2} y1={PAD.top} y2={PAD.top + plotH} />
          <line className="tx-val-zero" x1={PAD.left} x2={PAD.left + plotW} y1={PAD.top + plotH / 2} y2={PAD.top + plotH / 2} />
          <text className="tx-val-quadlabel" x={PAD.left + plotW - 8} y={PAD.top + 16} textAnchor="end">
            {QUADRANTS.cheap_good.label}
          </text>
          <text className="tx-val-quadlabel" x={PAD.left + 8} y={PAD.top + 16}>
            {QUADRANTS.good.label}
          </text>
          <text className="tx-val-quadlabel" x={PAD.left + plotW - 8} y={PAD.top + plotH - 8} textAnchor="end">
            {QUADRANTS.cheap.label}
          </text>
          <text className="tx-val-quadlabel" x={PAD.left + 8} y={PAD.top + plotH - 8}>
            {QUADRANTS.neither.label}
          </text>
          <text className="tx-val-axistitle" x={PAD.left + plotW / 2} y={MAP_H - 3} textAnchor="middle">
            Value score (percentile) →
          </text>
          <g className={sector ? "is-dimming" : ""}>
            {points.map((p) => (
              <circle
                key={p.row.symbol}
                data-symbol={p.row.symbol}
                className={`tx-val-bubble is-${p.group} ${sector && p.row.sector !== sector ? "is-dim" : ""} ${p.row.passes ? "" : "is-flagged"}`}
                cx={p.x}
                cy={p.y}
                r={p.r}
              />
            ))}
          </g>
          {points
            .filter((p) => p.row.symbol === selected)
            .map((p) => (
              <circle key="selected" className="tx-val-bubble-ring is-selected" cx={p.x} cy={p.y} r={p.r + 3} />
            ))}
          {point && <circle className="tx-val-bubble-ring" cx={point.x} cy={point.y} r={point.r + 3} />}
        </svg>
      )}
      <span className="tx-val-yaxistitle" aria-hidden>
        ↑ Quality score
      </span>
      {point && (
        <div className="tx-val-tip" style={{ left: Math.max(0, tipLeft), top: tipTop, minWidth: 220 }}>
          <strong>
            {point.row.symbol} <span className="tx-dim">{MAP_GROUPS[point.group]}</span>
          </strong>
          <span className="tx-val-tipname">{point.row.name}</span>
          <span>
            Value score <b>{Math.round(point.row.scores.value! * 100)}</b>
          </span>
          <span>
            Quality score <b>{Math.round(point.row.scores.quality! * 100)}</b>
          </span>
          <span>
            Composite <b>{point.row.scores.total === null ? "–" : point.row.scores.total.toFixed(2)}</b>
          </span>
          <span>
            P/E <b>{num(point.row.pe)}</b>
          </span>
          <span>
            Market cap <b>₹{crore(point.row.marketCap)}</b>
          </span>
          <span>
            1y return <b>{pct(point.row.ret1y, 0, true)}</b>
          </span>
          {!point.row.passes && <span className="tx-val-tipwarn">Fails the red-flag filter</span>}
          <span className="tx-dim">Click{cursor !== null ? " or Enter" : ""} for its profile</span>
        </div>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ sector grid

/** Each sector's median scores and 1-year return; intensity grows with the value (one hue for scores, up/down for returns). */
function SectorGrid({ cells, onExploreSector }: { cells: SectorCell[]; onExploreSector: (sector: string) => void }) {
  const maxRet = Math.max(0.01, ...cells.map((cell) => Math.abs(cell.ret1y ?? 0)));
  // Scores shade by where they sit between this grid's lowest and highest, so the differences show.
  const span = (pick: (cell: SectorCell) => number | null) => {
    const values = cells.map(pick).filter((v): v is number => v !== null);
    const lo = Math.min(...values);
    const hi = Math.max(...values);
    return (v: number | null) => (v === null ? null : hi > lo ? (v - lo) / (hi - lo) : 0.5);
  };
  const valueShade = span((cell) => cell.value);
  const qualityShade = span((cell) => cell.quality);
  if (!cells.length) return <EmptyState compact title="No sector data available" />;
  return (
    <Section
      title="Sectors at a glance"
      info={
        <>
          <span className="tx-dim">medians of the scored companies, cheapest first; darker = higher in this table. Select a sector to explore it.</span>
        </>
      }
    >
      <div className="tx-val-tablewrap">
        <DataTable caption="Sector medians" className="tx-val-table tx-val-heat">
          <thead>
            <tr>
              <th className="is-left">Sector</th>
              <th title="Scored companies (and how many pass the red flags)">Companies</th>
              <th title="Median value score, 0–100 (higher = cheaper)">Value</th>
              <th title="Median quality score, 0–100">Quality</th>
              <th title="Median 1-year price return">1y return</th>
              <th className="is-p3" title="Median P/E of the profitable companies">
                P/E
              </th>
            </tr>
          </thead>
          <tbody>
            {cells.map((cell) => (
              <tr
                key={cell.sector}
                data-sector={cell.sector}
                tabIndex={0}
                onClick={() => onExploreSector(cell.sector)}
                onKeyDown={(event) => (event.key === "Enter" || event.key === " ") && (event.preventDefault(), onExploreSector(cell.sector))}
              >
                <td className="is-left">
                  <span className="tx-val-ellipsis" title={cell.sector}>
                    {cell.sector}
                  </span>
                </td>
                <td className="is-num">
                  {cell.count} <span className="tx-dim">· {cell.passing} pass</span>
                </td>
                <HeatCell value={cell.value} intensity={valueShade(cell.value)} tone="s1" text={cell.value === null ? "–" : String(Math.round(cell.value * 100))} />
                <HeatCell value={cell.quality} intensity={qualityShade(cell.quality)} tone="s1" text={cell.quality === null ? "–" : String(Math.round(cell.quality * 100))} />
                <HeatCell value={cell.ret1y} intensity={cell.ret1y === null ? null : Math.abs(cell.ret1y) / maxRet} tone={(cell.ret1y ?? 0) < 0 ? "neg" : "pos"} text={pct(cell.ret1y, 0, true)} />
                <td className="is-p3">{num(cell.pe)}</td>
              </tr>
            ))}
          </tbody>
        </DataTable>
      </div>
    </Section>
  );
}

function HeatCell({ value, intensity, tone, text }: { value: number | null; intensity: number | null; tone: "s1" | "pos" | "neg"; text: string }) {
  return (
    <td className="tx-val-heatcell">
      {value !== null && intensity !== null && <i className={`is-${tone}`} style={{ opacity: 0.08 + Math.max(0, Math.min(1, intensity)) * 0.47 }} />}
      <span>{text}</span>
    </td>
  );
}
