import { useState } from "react";
import type { FlowBoard, FlowRow } from "@/core/flow/types";
import {
  BLOCK_LABEL,
  BUILTIN_VIEWS,
  DEFAULT_FLOW_FILTERS,
  RR_STEPS,
  SIDE_LABEL,
  TAG_FILTERS,
  blockCell,
  boardSectors,
  currentView,
  filterRows,
  istTime,
  num,
  pct,
  rowTags,
  sanitizeViews,
  statusCell,
  times,
  upsertView,
  type FlowView,
} from "./flowModel";

const VIEW_KEY = "tradex.flow.views.v1";
function loadViews() {
  try {
    return sanitizeViews(JSON.parse(localStorage.getItem(VIEW_KEY) ?? "[]"));
  } catch {
    return [];
  }
}
export function FlowRankings({ board, onSelect }: { board: FlowBoard; onSelect: (row: FlowRow) => void }) {
  const [filters, setFilters] = useState(DEFAULT_FLOW_FILTERS);
  const [views, setViews] = useState<FlowView[]>(loadViews);
  const [name, setName] = useState("");
  const [notice, setNotice] = useState("");
  function save() {
    const next = upsertView(views, { name, filters });
    if (next === views) {
      setNotice("Choose a name distinct from the built-in views.");
      return;
    }
    try {
      localStorage.setItem(VIEW_KEY, JSON.stringify(next));
      setViews(next);
      setName("");
      setNotice("View saved.");
    } catch {
      setNotice("This browser could not save the view.");
    }
  }
  return (
    <>
      <div className="flow-controls">
        <label>
          View{" "}
          <select
            value={currentView(filters, views)?.name ?? ""}
            onChange={(e) => {
              const selected = [...BUILTIN_VIEWS, ...views].find((v) => v.name === e.target.value);
              if (selected) setFilters(selected.filters);
            }}
          >
            <option value="" disabled>
              Custom
            </option>
            {[...BUILTIN_VIEWS, ...views].map((v) => (
              <option key={v.name}>{v.name}</option>
            ))}
          </select>
        </label>
        <label>
          Sector{" "}
          <select value={filters.sector} onChange={(e) => setFilters({ ...filters, sector: e.target.value })}>
            <option value="">All sectors</option>
            {boardSectors(board).map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
        </label>
        <label>
          Minimum R:R{" "}
          <select value={filters.minRr} onChange={(e) => setFilters({ ...filters, minRr: Number(e.target.value) })}>
            {RR_STEPS.map((n) => (
              <option key={n} value={n}>
                {n || "Any"}
              </option>
            ))}
          </select>
        </label>
        <label>
          <input type="checkbox" checked={filters.hideEvents} onChange={(e) => setFilters({ ...filters, hideEvents: e.target.checked })} /> Hide event risks
        </label>
        <details>
          <summary>Context and saved views</summary>
          <div className="flow-controls">
            {TAG_FILTERS.map((t) => (
              <label key={t.id} title={t.title}>
                <input
                  type="checkbox"
                  checked={filters.tags.includes(t.id)}
                  onChange={(e) => setFilters({ ...filters, tags: e.target.checked ? [...filters.tags, t.id] : filters.tags.filter((id) => id !== t.id) })}
                />
                {t.label}
              </label>
            ))}
            <input aria-label="View name" placeholder="View name" value={name} maxLength={48} onChange={(e) => setName(e.target.value)} />
            <button disabled={!name.trim()} onClick={save}>
              Save view
            </button>
            <span role="status">{notice}</span>
          </div>
        </details>
      </div>
      {(["bull", "bear"] as const).map((side) => {
        const rows = filterRows(board[side], filters);
        return (
          <section key={side} className={"flow-card " + side}>
            <h3>
              {SIDE_LABEL[side]} board{" "}
              <small>
                {rows.length} of {board[side].length}
              </small>
            </h3>
            {rows.length ? (
              <div className="flow-table">
                <table>
                  <thead>
                    <tr>
                      {["Rank", "Symbol", "Day path", "Move", "Strength", "Percentile", "Block", "Distance to Z", "R:R", "Context", "Status"].map((h) => (
                        <th key={h}>{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((row) => {
                      const block = BLOCK_LABEL[blockCell(row)],
                        status = statusCell(row, board.mode);
                      return (
                        <tr key={row.symbol}>
                          <td>{row.strength.rank}</td>
                          <td>
                            <button className="flow-symbol" onClick={() => onSelect(row)}>
                              {row.symbol}
                            </button>
                            <small>{row.sector}</small>
                          </td>
                          <td>
                            <DayPath values={row.spark} />
                          </td>
                          <td>{pct(row.strength.movePct, 2, true)}</td>
                          <td>{times(row.strength.strength)}</td>
                          <td>{num(row.strength.percentile, 0)}</td>
                          <td title={block.title}>{block.label}</td>
                          <td>{num(row.distToZAtr)} ATR</td>
                          <td>{num(row.setup?.ladder?.rr1)}</td>
                          <td>
                            {rowTags(row).map((t) => (
                              <span className="flow-tag" key={t.id} title={t.title}>
                                {t.label}
                              </span>
                            ))}
                          </td>
                          <td title={status.title}>{status.label}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : (
              <p>No matching {SIDE_LABEL[side].toLowerCase()} rows.</p>
            )}
          </section>
        );
      })}
      <section className="flow-card">
        <h3>{board.mode === "picks" ? "Today’s picks" : "Today’s top setups (unproven)"}</h3>
        {board.mode === "watch" && <p className="flow-note">Logged by the same rules as picks so the forward record builds up. Not buy signals until the research gate passes.</p>}
        {board.picksToday.length ? (
          <ol>
            {board.picksToday.map((p) => (
              <li key={p.id}>
                {istTime(p.pickedAt)} · {p.symbol} · {SIDE_LABEL[p.side]} · entry {p.z.toFixed(2)} · stop {p.s1.toFixed(2)} · {p.outcome?.result ?? "awaiting the 15:35 score"}
              </li>
            ))}
          </ol>
        ) : (
          <p>None yet today.</p>
        )}
      </section>
    </>
  );
}

function DayPath({ values }: { values: number[] }) {
  if (values.length < 2) return <>—</>;
  const min = Math.min(...values),
    extent = Math.max(...values) - min;
  const points = values.map((v, i) => `${(i * 62) / (values.length - 1)},${extent ? 21 - (19 * (v - min)) / extent : 10}`).join(" ");
  return (
    <svg width="64" height="24" role="img" aria-label="Five-minute closes">
      <polyline points={points} fill="none" stroke="currentColor" />
    </svg>
  );
}

export function FlowMarketView({ board }: { board: FlowBoard }) {
  const maxStrength = Math.max(1, ...board.dots.map((d) => Math.abs(d.strength)));
  const plotted = board.dots.filter((d) => d.relVolume !== null);
  const maxVolume = Math.max(1, ...plotted.map((d) => d.relVolume!));
  const sectorMax = Math.max(0.001, ...board.sectors.map((s) => Math.abs(s.strength)));
  return (
    <div className="flow-market">
      <section className="flow-card">
        <h3>Sector flow</h3>
        {board.sectors.map((s) => (
          <div className="flow-sector" key={s.sector}>
            <span>{s.sector}</span>
            <div>
              <i className={s.strength >= 0 ? "bull" : "bear"} style={{ width: `${(100 * Math.abs(s.strength)) / sectorMax}%` }} />
            </div>
            <b>{num(s.strength)}</b>
          </div>
        ))}
      </section>
      <section className="flow-card">
        <h3>Market X-ray</h3>
        <p>Horizontal · signed strength. Vertical · relative volume.</p>
        {plotted.length ? (
          <svg viewBox="0 0 420 210" role="img" aria-label="Strength versus relative volume by stock">
            <path d="M 25 12 V 178 H 402 M 214 12 V 178" fill="none" stroke="var(--border-strong)" />
            {plotted.map((d) => (
              <circle
                key={d.symbol}
                cx={214 + (182 * d.strength) / maxStrength}
                cy={176 - (160 * d.relVolume!) / maxVolume}
                r={d.pick && board.mode === "picks" ? 5 : 3}
                fill={d.strength >= 0 ? "var(--pos)" : "var(--neg)"}
              >
                <title>
                  {d.symbol} · {num(d.strength)} strength · {times(d.relVolume)} volume
                </title>
              </circle>
            ))}
            <g fill="currentColor" fontSize="10">
              <text x="1" y="14">
                {num(maxVolume, 1)}×
              </text>
              <text x="25" y="195">
                −{num(maxStrength, 1)}
              </text>
              <text x="208" y="195">
                0
              </text>
              <text x="378" y="195">
                +{num(maxStrength, 1)}
              </text>
            </g>
          </svg>
        ) : (
          <p>No relative-volume observations.</p>
        )}
        <details>
          <summary>Market data ({board.dots.length})</summary>
          <div className="flow-table">
            <table>
              <thead>
                <tr>
                  <th>Symbol</th>
                  <th>Sector</th>
                  <th>Strength</th>
                  <th>Rel. volume</th>
                  <th>Turnover ₹ cr</th>
                </tr>
              </thead>
              <tbody>
                {board.dots.map((d) => (
                  <tr key={d.symbol}>
                    <td>{d.symbol}</td>
                    <td>{d.sector}</td>
                    <td>{num(d.strength)}</td>
                    <td>{times(d.relVolume)}</td>
                    <td>{num(d.turnoverCr, 1)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      </section>
    </div>
  );
}
