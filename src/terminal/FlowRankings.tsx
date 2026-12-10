import { useState } from "react";
import type { FlowBoard, FlowPickRecord, FlowRow } from "@/core/flow/types";
import { Button, DataTable, Disclosure, DivergingBar, EmptyState, Glyph, Pill, Section, Select, Sparkline, type Tone } from "./kit";
import { TradeCard, TradeDetail } from "./trade/TradeCard";
import { flowOutcomeStatus, plannedRR, rCell } from "./trade/tradeModel";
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
  filtersActive,
  istTime,
  lastPrice,
  num,
  outcomePill,
  pct,
  price,
  rowTags,
  sanitizeViews,
  signedStrength,
  statusCell,
  strengthMax,
  times,
  upsertView,
  type BlockCell,
  type FlowView,
} from "./flowModel";

// The Flow tab's Rankings and Market views (#130), on the UI kit (#145): the
// filters on one compact row, each board a table whose strength is a bar from
// one centre line (bull right, bear left, one scale for both boards), states
// as pills, today's logged setups as TradeCards (#162), and the Market view's
// sector flow as the same diverging bars.

const VIEW_KEY = "tradex.flow.views.v1";
function loadViews() {
  try {
    return sanitizeViews(JSON.parse(localStorage.getItem(VIEW_KEY) ?? "[]"));
  } catch {
    return [];
  }
}

const BLOCK_TONE: Record<BlockCell, Tone> = { fresh: "accent", tested: "info", broken: "neg", none: "neutral", no_bars: "neutral" };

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
  const allViews = [...BUILTIN_VIEWS, ...views];
  const scale = strengthMax(board);
  return (
    <>
      <div className="flow-filters tx-toolbar">
        <Select
          label="View"
          size="sm"
          placeholder="Custom"
          options={allViews.map((v) => ({ value: v.name, label: v.name }))}
          value={currentView(filters, views)?.name ?? ""}
          onChange={(value) => {
            const picked = allViews.find((v) => v.name === value);
            if (picked) setFilters(picked.filters);
          }}
        />
        <Select label="Sector" size="sm" options={[{ value: "", label: "All" }, ...boardSectors(board).map((s) => ({ value: s, label: s }))]} value={filters.sector} onChange={(sector) => setFilters({ ...filters, sector })} />
        <Select
          label="Minimum R:R"
          shortLabel="Min R:R"
          size="sm"
          options={RR_STEPS.map((n) => ({ value: n, label: n ? `≥ ${n}` : "Any" }))}
          value={filters.minRr}
          onChange={(minRr) => setFilters({ ...filters, minRr })}
        />
        <Button size="sm" pressed={filters.hideEvents} onClick={() => setFilters({ ...filters, hideEvents: !filters.hideEvents })}>
          Hide event risks
        </Button>
        {filtersActive(filters) && (
          <Button size="sm" variant="ghost" onClick={() => setFilters(DEFAULT_FLOW_FILTERS)}>
            Clear
          </Button>
        )}
        <Disclosure
          className="flow-more"
          summary={
            <>
              Context and saved views{filters.tags.length > 0 && <span className="tx-tab-count">{filters.tags.length}</span>}
            </>
          }
        >
          <div className="tx-toolbar">
            {TAG_FILTERS.map((t) => (
              <Button
                key={t.id}
                size="sm"
                title={t.title}
                pressed={filters.tags.includes(t.id)}
                onClick={() => setFilters({ ...filters, tags: filters.tags.includes(t.id) ? filters.tags.filter((id) => id !== t.id) : [...filters.tags, t.id] })}
              >
                {t.label}
              </Button>
            ))}
          </div>
          <div className="tx-toolbar flow-save">
            <input className="tx-input" aria-label="View name" placeholder="View name" value={name} maxLength={48} onChange={(e) => setName(e.target.value)} />
            <Button size="sm" disabled={!name.trim()} onClick={save}>
              Save view
            </Button>
            <span role="status" className="flow-notice">
              {notice}
            </span>
          </div>
        </Disclosure>
      </div>
      {(["bull", "bear"] as const).map((side) => {
        const rows = filterRows(board[side], filters);
        return (
          <Section key={side} title={`${SIDE_LABEL[side]} board`} tone={side === "bull" ? "pos" : "neg"} meta={`${rows.length} of ${board[side].length}`}>
            {rows.length ? (
              <DataTable caption={`${SIDE_LABEL[side]} board`}>
                <thead>
                  <tr>
                    <th className="is-num">#</th>
                    <th className="is-sticky">Symbol</th>
                    <th>Day path</th>
                    <th className="is-num">Move</th>
                    <th className="flow-col-strength">Strength</th>
                    <th>Block</th>
                    <th className="is-num">To Z</th>
                    <th className="is-num">R:R</th>
                    <th>Context</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => {
                    const cell = blockCell(row);
                    const block = BLOCK_LABEL[cell];
                    const status = statusCell(row, board.mode);
                    const move = row.strength.movePct;
                    const reasons = row.status.kind === "watch" ? row.status.reasons.length : 0;
                    return (
                      <tr key={row.symbol} className="is-clickable" onClick={() => onSelect(row)}>
                        <td className="is-num flow-rank">{row.strength.rank}</td>
                        <td className="is-sticky flow-symbol-cell">
                          <button
                            type="button"
                            className="flow-symbol"
                            onClick={(e) => {
                              e.stopPropagation();
                              onSelect(row);
                            }}
                          >
                            {row.symbol}
                          </button>
                          <small>{row.sector}</small>
                        </td>
                        <td>
                          <Sparkline values={row.spark} label="Five-minute closes" tone={side === "bull" ? "pos" : "neg"} />
                        </td>
                        <td className={`is-num tx-tone tone-${move > 0 ? "pos" : move < 0 ? "neg" : "neutral"}`}>{pct(move, 2, true)}</td>
                        <td className="flow-col-strength">
                          <DivergingBar
                            value={signedStrength(row)}
                            max={scale}
                            valueText={times(row.strength.strength)}
                            label={`Strength ${times(row.strength.strength)}${row.strength.percentile === null ? "" : `, ${num(row.strength.percentile, 0)}th percentile`}`}
                          />
                        </td>
                        <td title={block.title}>{cell === "no_bars" ? <span className="flow-dim">—</span> : <Pill tone={BLOCK_TONE[cell]}>{block.label}</Pill>}</td>
                        <td className="is-num">{row.distToZAtr === null ? <span className="flow-dim">–</span> : `${num(row.distToZAtr)} ATR`}</td>
                        <td className="is-num">{num(row.setup?.ladder?.rr1)}</td>
                        <td>
                          <span className="flow-tags">
                            {rowTags(row).map((t) => (
                              <span className="flow-tag" key={t.id} title={t.title}>
                                {t.label}
                              </span>
                            ))}
                          </span>
                        </td>
                        <td title={status.title}>
                          {status.kind === "pick" ? (
                            <Pill tone={board.mode === "picks" ? (side === "bull" ? "pos" : "neg") : "accent"} solid={board.mode === "picks"}>
                              {status.label}
                            </Pill>
                          ) : (
                            <span className="flow-reason">
                              <span className="flow-reason-text">{status.label}</span>
                              {reasons > 1 && <span className="flow-more-reasons">+{reasons - 1}</span>}
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </DataTable>
            ) : (
              <EmptyState
                compact
                title={board[side].length ? `No matching ${SIDE_LABEL[side].toLowerCase()} rows` : `No ${SIDE_LABEL[side].toLowerCase()} rows yet`}
                action={
                  board[side].length && filtersActive(filters) ? (
                    <Button size="sm" variant="ghost" onClick={() => setFilters(DEFAULT_FLOW_FILTERS)}>
                      Clear filters
                    </Button>
                  ) : undefined
                }
              />
            )}
          </Section>
        );
      })}
      <Section
        title={board.mode === "picks" ? "Today’s picks" : "Today’s top setups"}
        meta={board.mode === "watch" ? <Pill tone="warn">Unproven</Pill> : `${board.picksToday.length}`}
        info={board.mode === "watch" ? "Logged by the same rules as picks so the forward record builds up. Not buy signals until the research gate passes." : "Scored after the close (15:35): filled or not, and the result in R."}
      >
        {board.picksToday.length ? (
          <ul className="tx-trade-list" aria-label="Today’s setups">
            {board.picksToday.map((p) => (
              <FlowPickCard key={p.id} pick={p} board={board} onSelect={onSelect} />
            ))}
          </ul>
        ) : (
          <p className="flow-dim flow-none">None yet today.</p>
        )}
      </Section>
    </>
  );
}

export function FlowMarketView({ board }: { board: FlowBoard }) {
  const maxStrength = Math.max(1, ...board.dots.map((d) => Math.abs(d.strength)));
  const plotted = board.dots.filter((d) => d.relVolume !== null);
  const maxVolume = Math.max(1, ...plotted.map((d) => d.relVolume!));
  const sectorMax = Math.max(0.001, ...board.sectors.map((s) => Math.abs(s.strength)));
  const sectors = [...board.sectors].sort((a, b) => b.strength - a.strength);
  return (
    <div className="flow-market">
      <Section title="Sector flow" info="Mean signed strength of each sector’s F&O stocks: right of the line is bullish, left is bearish.">
        {sectors.length ? (
          <ul className="flow-sectors">
            {sectors.map((s) => (
              <li key={s.sector}>
                <span className="flow-sector-name">{s.sector}</span>
                <DivergingBar value={s.strength} max={sectorMax} valueText={num(s.strength)} label={`${s.sector}: ${num(s.strength)} strength, ${s.up} up, ${s.down} down`} />
              </li>
            ))}
          </ul>
        ) : (
          <EmptyState compact title="No sector flow yet" />
        )}
      </Section>
      <Section title="Market X-ray" info="Each dot is a stock. Horizontal: signed strength (bullish right, bearish left). Vertical: volume against its usual by this time. Larger dots are picks.">
        {plotted.length ? (
          <svg className="flow-xray" viewBox="0 0 420 214" role="img" aria-label="Strength versus relative volume by stock">
            <rect x="214" y="12" width="188" height="166" className="flow-xray-bull" />
            <rect x="25" y="12" width="189" height="166" className="flow-xray-bear" />
            <path d="M 25 12 V 178 H 402 M 214 12 V 178" fill="none" className="flow-xray-axis" />
            {plotted.map((d) => (
              <circle
                key={d.symbol}
                cx={214 + (182 * d.strength) / maxStrength}
                cy={176 - (160 * d.relVolume!) / maxVolume}
                r={d.pick && board.mode === "picks" ? 5 : 3}
                className={d.strength >= 0 ? "flow-dot-bull" : "flow-dot-bear"}
              >
                <title>
                  {d.symbol} · {num(d.strength)} strength · {times(d.relVolume)} volume
                </title>
              </circle>
            ))}
            <g className="flow-xray-text">
              <text x="1" y="14">
                {num(maxVolume, 1)}×
              </text>
              <text x="25" y="195">
                −{num(maxStrength, 1)}
              </text>
              <text x="210" y="195">
                0
              </text>
              <text x="402" y="195" textAnchor="end">
                +{num(maxStrength, 1)}
              </text>
              <text x="32" y="210">
                ← Bearish
              </text>
              <text x="396" y="210" textAnchor="end">
                Bullish →
              </text>
            </g>
          </svg>
        ) : (
          <EmptyState compact title="No volume readings yet" />
        )}
        <Disclosure summary={`Market data (${board.dots.length})`}>
          <DataTable dense maxHeight={320} caption="Market data">
            <thead>
              <tr>
                <th>Symbol</th>
                <th>Sector</th>
                <th className="is-num">Strength</th>
                <th className="is-num">Rel. volume</th>
                <th className="is-num">Turnover ₹ cr</th>
              </tr>
            </thead>
            <tbody>
              {board.dots.map((d) => (
                <tr key={d.symbol}>
                  <td className="flow-strong">{d.symbol}</td>
                  <td>{d.sector}</td>
                  <td className={`is-num tx-tone tone-${d.strength > 0 ? "pos" : d.strength < 0 ? "neg" : "neutral"}`}>{num(d.strength)}</td>
                  <td className="is-num">{times(d.relVolume)}</td>
                  <td className="is-num">{num(d.turnoverCr, 1)}</td>
                </tr>
              ))}
            </tbody>
          </DataTable>
        </Disclosure>
      </Section>
    </div>
  );
}

/**
 * One of today's logged setups as a TradeCard (#162): the side, the cash or
 * futures board it came from, its 15:35 score as the status, Z (entry), S1
 * (stop) and T1 on the bar, the R it made or the R:R it planned. "Log" opens
 * the setup sheet, where it goes into your journal.
 */
function FlowPickCard({ pick, board, onSelect }: { pick: FlowPickRecord; board: FlowBoard; onSelect: (row: FlowRow) => void }) {
  const row = board[pick.side].find((r) => r.symbol === pick.symbol) ?? null;
  const outcome = outcomePill(pick.outcome);
  const status = flowOutcomeStatus(pick.outcome);
  const rr = plannedRR(pick.z, pick.s1, pick.t1);
  return (
    <TradeCard
      symbol={pick.symbol}
      side={pick.side === "bull" ? "long" : "short"}
      instrument={pick.instrument}
      status={status}
      statusText={pick.outcome ? undefined : "Awaiting 15:35"}
      statusTitle={outcome.label}
      meta={`${istTime(pick.pickedAt)} · #${pick.rank}`}
      onOpen={row ? () => onSelect(row) : undefined}
      openTitle={`Open the ${pick.symbol} setup`}
      levels={{ stop: pick.s1, entry: pick.z, target: pick.t1, last: pick.outcome?.exitPrice ?? (row ? lastPrice(row) : null), entryName: "Z", lastName: pick.outcome?.exitPrice ? "exit" : "now", exitText: "3:15 PM" }}
      r={pick.outcome?.r !== null && pick.outcome?.r !== undefined ? rCell("final", pick.outcome.r, 2) : rCell("planned", rr)}
      size={null}
      action={
        row && !pick.outcome ? (
          <Button size="sm" icon={<Glyph.book size={14} />} onClick={() => onSelect(row)}>
            Log
          </Button>
        ) : undefined
      }
      details={
        <>
          <TradeDetail label="Picked">
            {istTime(pick.pickedAt)} IST · rank {pick.rank} · strength {num(pick.strength)}
          </TradeDetail>
          {(pick.t2 !== null || pick.t3 !== null) && (
            <TradeDetail label="Targets">
              {[pick.t1, pick.t2, pick.t3].map((t, i) => (t === null ? null : `T${i + 1} ${price(t)}`)).filter(Boolean).join(" · ")}
            </TradeDetail>
          )}
          <TradeDetail label="Result">{outcome.label}</TradeDetail>
        </>
      }
    />
  );
}
