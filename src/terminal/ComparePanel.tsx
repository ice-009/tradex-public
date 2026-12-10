"use client";

import { useEffect, useMemo, useState } from "react";
import { formatCompact, formatPrice } from "@/core/format";
import type { AnalyzedStock } from "@/contracts/api";
import { api } from "@/client/api";
import type { SetupScore } from "@/core/screener/score";
import type { TradePlan } from "@/core/screener/screens";
import { switchList, toggleShortlist, updateScreener, useTerminal } from "./store";
import { GROUP_LABEL, focusSetup, resultsNote, scorePlan, useScreenerFeed } from "@/client/screenerFeed";
import { lotsForRisk } from "@/core/market/futures";
import { openIdea } from "./ideaActions";
import { useLotSize } from "@/client/lotsFeed";
import { HOLD_BARS } from "@/core/screener/backtest";
import { drawPlanOnChart } from "./SetupCard";
import { ScoreChip } from "./ScoreBits";
import { useFactorReceipts, useScoreGate } from "./useReceipts";
import { OrderTicket } from "./OrderTicket";
import { SymbolLogo } from "./Watchlist";
import { usePrefs } from "./uiPrefs";
import { Icons } from "./icons";
import { Button, Callout, DataTable, EmptyState, Glyph, IconButton, InfoTip, PanelHeader, Pill, Select, TabPanel, Tabs, cx } from "./kit";
import { pctFrom, planBar, stackDots, stackHeight } from "./exploreModel";
import "./explore.css";

// Compare (#148), on the UI kit: the open list ranked by its best plan. The
// leader is a Callout ("Best: BEL") with the reasons as pills; "Plans" is a
// grid with one column per stock (sticky header and row labels); "Factors" is
// one row per score factor with a dot per stock on a shared scale, the leader
// of each row in green and the picked stock in the accent colour.

const REFRESH_MS = 5 * 60 * 1000;
const MAX_COMPARE = 20;
const TABS_ID = "compare-views";
type View = "plans" | "factors";

interface Candidate {
  symbol: string;
  name: string;
  stock: AnalyzedStock;
  plan: TradePlan;
  /** Setup the plan comes from; null = levels read off the chart. */
  source: { screenId: string; name: string; group: string } | null;
  score: SetupScore;
  /** How many screener setups this stock matches. */
  setups: number;
}

/** "Market caution (weak trend or breadth)" → "Market caution": the reason in brackets goes to the tooltip. */
const shortLabel = (label: string) => label.replace(/\s*\(.*\)\s*$/, "");

const SCORE_FORMULA =
  "Score = trend 15 + relative strength 15 + accumulation 10 + pattern 15 + reward:risk 15 + stop distance 10 + not extended 10 + track record 10, minus penalties. Each stock is scored on its best plan (its screener setups, or levels read off the chart). A ranking aid, not advice.";

/** Rank the open list: best plan per stock (screener setups vs the chart's own levels), scored on 100. */
export function ComparePanel() {
  const lists = useTerminal((state) => state.lists);
  const activeListId = useTerminal((state) => state.activeListId);
  const height = useTerminal((state) => state.screener.height);
  const maximized = useTerminal((state) => state.screener.maximized);
  const list = lists.find((entry) => entry.id === activeListId) ?? lists[0];
  const symbols = useMemo(() => list.symbols.slice(0, MAX_COMPARE), [list.symbols]);
  const ideas = useScreenerFeed((feed) => feed.ideas);
  const track = useScreenerFeed((feed) => feed.track);
  const results = useScreenerFeed((feed) => feed.results);
  const capital = usePrefs((prefs) => prefs.capital);
  const riskPct = usePrefs((prefs) => prefs.riskPct);
  const [refreshKey, setRefreshKey] = useState(0);
  const [view, setView] = useState<View>("plans");
  const [picked, setPicked] = useState<string | null>(null);
  const key = symbols.join(",");
  // The last answer and the list it was for; anything else means "still scoring".
  const [loaded, setLoaded] = useState<{ key: string; stocks: AnalyzedStock[]; error: string | null } | null>(null);
  const stocks = useMemo(() => (!key ? [] : loaded?.key === key ? loaded.stocks : null), [key, loaded]);
  const error = loaded?.key === key ? loaded.error : null;
  const [ticket, setTicket] = useState<Candidate | null>(null);

  useEffect(() => {
    if (!key) return;
    let cancelled = false;
    const load = () =>
      api
        .analyze(key.split(","))
        .then((json) => {
          if (!cancelled) setLoaded({ key, stocks: json.stocks ?? [], error: null });
        })
        .catch((error: unknown) => !cancelled && setLoaded({ key, stocks: [], error: error instanceof Error ? error.message : "Couldn't analyze the list." }));
    void load();
    const timer = setInterval(load, REFRESH_MS);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [key, refreshKey]);

  // Receipts (#29): the same gate as the screener's scores.
  const gate = useScoreGate();
  const factorReceipts = useFactorReceipts();
  const ranked = useMemo<Candidate[]>(() => {
    if (!stocks) return [];
    const out: Candidate[] = [];
    for (const stock of stocks) {
      if (stock.missing || !stock.facts || !stock.plan) continue;
      const idea = ideas.get(stock.symbol);
      const options = [
        { plan: stock.plan, source: null, score: scorePlan(stock.symbol, stock.facts, stock.plan, { warnings: stock.warnings, track, results, gate }) },
        ...(idea?.hits ?? []).map((hit) => ({
          plan: hit.row.plan,
          source: { screenId: hit.screen.id, name: hit.screen.name, group: hit.screen.group },
          score: scorePlan(stock.symbol, hit.row.facts ?? stock.facts!, hit.row.plan, {
            screenId: hit.screen.id,
            group: hit.screen.group,
            warnings: hit.row.warnings,
            track,
            results,
            gate,
          }),
        })),
      ];
      const best = options.sort((a, b) => b.score.total - a.score.total)[0];
      out.push({ symbol: stock.symbol, name: stock.name, stock, ...best, setups: idea?.hits.length ?? 0 });
    }
    return out.sort((a, b) => b.score.total - a.score.total);
  }, [stocks, ideas, track, results, gate]);

  const missing = stocks?.filter((stock) => stock.missing).map((stock) => stock.symbol) ?? [];
  const best = ranked[0];
  const runnerUp = ranked[1];
  const rescore = () => setRefreshKey((value) => value + 1);
  const strongest = best
    ? [...best.score.parts]
        .sort((a, b) => b.points / b.max - a.points / a.max)
        .slice(0, 2)
        .map((part) => part.label)
    : [];
  const summary = best
    ? `${best.symbol} scores highest (${best.score.total}${runnerUp ? `, ${best.score.total - runnerUp.score.total} ahead of ${runnerUp.symbol}` : ""}): ${strongest.map((label) => label.toLowerCase()).join(" and ")} are its strongest points${best.score.penalties.length ? `; watch: ${best.score.penalties.map((p) => p.label.toLowerCase()).join(", ")}` : ""}.`
    : "";

  let body: React.ReactNode;
  if (!symbols.length) body = <EmptyState title="This list is empty">Star stocks in Explore, or pick another list.</EmptyState>;
  else if (error)
    body = (
      <EmptyState kind="error" title="Couldn't score the list" onRetry={rescore}>
        {error}
      </EmptyState>
    );
  else if (stocks === null) body = <EmptyState kind="loading" title="Scoring the list" />;
  else if (!ranked.length)
    body = (
      <EmptyState
        title="No daily history yet"
        action={
          <Button size="sm" onClick={() => updateScreener({ view: "screener", universe: "nifty500" })}>
            Sync Nifty 500
          </Button>
        }
      >
        Sync a universe that holds these stocks.
      </EmptyState>
    );
  else
    body = (
      <div className="cmp-body">
        {best && (
          <Callout
            kind="info"
            className="cmp-best"
            title={
              <span className="cmp-best-title">
                Best: {best.symbol} <InfoTip label="Why this one">{summary}</InfoTip>
              </span>
            }
          >
            <span className="cmp-best-pills">
              <Pill tone="pos" solid>
                {best.score.total}
              </Pill>
              {runnerUp && <Pill title={`Ahead of ${runnerUp.symbol} (${runnerUp.score.total})`}>{`+${best.score.total - runnerUp.score.total} vs ${runnerUp.symbol}`}</Pill>}
              {strongest.map((label) => (
                <Pill key={label} tone="pos" icon={<Glyph.check size={11} />}>
                  {label}
                </Pill>
              ))}
              {best.score.penalties.map((penalty) => (
                <Pill key={penalty.label} tone="warn" icon={<Glyph.warning size={11} />} title={`${penalty.label}: ${penalty.points} points`}>
                  {shortLabel(penalty.label)}
                </Pill>
              ))}
            </span>
          </Callout>
        )}
        {missing.length > 0 && (
          <Callout
            kind="warning"
            title={`No history: ${missing.length}`}
            action={
              <Button size="sm" variant="ghost" onClick={() => updateScreener({ view: "screener", universe: "nifty500" })}>
                Sync Nifty 500
              </Button>
            }
          >
            <span title="They'll score once a screener universe that contains them has synced.">{missing.join(", ")}</span>
          </Callout>
        )}
        <TabPanel tabsId={TABS_ID} value={view} className="cmp-view">
          {view === "plans" ? (
            <PlansGrid ranked={ranked} receipts={factorReceipts} capital={capital} maxLoss={(capital * riskPct) / 100} onTicket={setTicket} />
          ) : (
            <FactorDots ranked={ranked} picked={picked && ranked.some((c) => c.symbol === picked) ? picked : ranked[0].symbol} onPick={setPicked} />
          )}
        </TabPanel>
      </div>
    );

  return (
    <section className="tx-scr cmp-panel" aria-label="Compare" style={{ height: maximized ? undefined : `min(${height}px, 42vh)` }}>
      <PanelHeader
        title="Compare"
        tabs={
          <Tabs
            id={TABS_ID}
            label="Compare views"
            items={[
              { value: "plans", label: "Plans", count: ranked.length || null },
              { value: "factors", label: "Factors" },
            ]}
            value={view}
            onChange={setView}
          />
        }
        actions={
          <>
            <Select
              label="List to compare"
              shortLabel="List"
              size="sm"
              className="cmp-list"
              options={lists.map((entry) => ({ value: entry.id, label: `${entry.name} (${entry.symbols.length})` }))}
              value={list.id}
              onChange={switchList}
            />
            {list.symbols.length > MAX_COMPARE && <Pill title={`Compare scores the first ${MAX_COMPARE} stocks of the list`}>First {MAX_COMPARE}</Pill>}
            <InfoTip label="How the score works">{SCORE_FORMULA}</InfoTip>
            <IconButton size="sm" label="Re-score" icon={<Glyph.refresh size={15} />} onClick={rescore} />
          </>
        }
      />
      {body}
      {ticket && (
        <OrderTicket
          symbol={ticket.symbol}
          plan={ticket.plan}
          close={ticket.stock.close ?? ticket.plan.entry}
          setupName={ticket.source ? ticket.source.name : "Chart levels"}
          holdDays={ticket.source ? HOLD_BARS[ticket.source.group as keyof typeof HOLD_BARS] : 15}
          onClose={() => setTicket(null)}
        />
      )}
    </section>
  );
}

/** One column per stock: the plan, sizing and actions. Header and row labels stay put while it scrolls. */
function PlansGrid({
  ranked,
  receipts,
  capital,
  maxLoss,
  onTicket,
}: {
  ranked: Candidate[];
  receipts: ReturnType<typeof useFactorReceipts>;
  capital: number;
  maxLoss: number;
  onTicket: (candidate: Candidate) => void;
}) {
  const ideas = useScreenerFeed((feed) => feed.ideas);
  const results = useScreenerFeed((feed) => feed.results);
  return (
    <DataTable caption="Compare plans" className="cmp-grid">
      <thead>
        <tr>
          <th className="is-sticky cmp-rowhead">Rank</th>
          {ranked.map((candidate, index) => (
            <th key={candidate.symbol} className={cx("cmp-col", index === 0 && "is-best")}>
              <span className="cmp-head">
                <span className="cmp-rank">{index + 1}</span>
                <button type="button" className="cmp-symbol" onClick={() => openIdea(candidate.symbol, candidate.source?.screenId)} title={candidate.name}>
                  <SymbolLogo symbol={candidate.symbol} />
                  {candidate.symbol}
                </button>
                <ScoreChip score={candidate.score} receipts={receipts} />
              </span>
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        <Row label="Price">
          {ranked.map((c) => {
            const change = c.stock.changePct ?? 0;
            return (
              <td key={c.symbol} className="cmp-cell">
                {formatPrice(c.stock.close ?? 0)} <span className={`cmp-sub tx-tone tone-${change > 0 ? "pos" : change < 0 ? "neg" : "neutral"}`}>{`${change >= 0 ? "+" : ""}${change.toFixed(2)}%`}</span>
              </td>
            );
          })}
        </Row>
        <Row label="Plan from">
          {ranked.map((c) => {
            const label = c.source ? `${GROUP_LABEL[c.source.group as keyof typeof GROUP_LABEL]} · ${c.source.name}` : `Chart levels${c.stock.facts?.pattern ? ` · ${c.stock.facts.pattern.name}` : ""}`;
            return (
              <td key={c.symbol} className="cmp-cell" title={label}>
                <span className="cmp-source">
                  <span className={cx("ex-setup", c.source && `tx-hz-${c.source.group}`)}>
                    <span className="ex-setup-name">{c.source ? c.source.name : label}</span>
                  </span>
                  {c.setups > 1 && (
                    <span className="ex-setup-more" title={`${c.setups} setups on this stock`}>
                      +{c.setups - 1}
                    </span>
                  )}
                </span>
              </td>
            );
          })}
        </Row>
        <Row label="Risk · reward">
          {ranked.map((c) => {
            const bar = planBar(c.plan);
            return (
              <td key={c.symbol} className="cmp-cell">
                {bar ? (
                  <span className="ex-rr-bar cmp-plan-bar" role="img" aria-label={bar.rr !== null ? `Reward ${bar.rr.toFixed(1)} times the risk` : "Trailing exit"}>
                    <i className="is-risk" style={{ flexGrow: bar.risk }} />
                    {bar.reward > 0 ? <i className="is-reward" style={{ flexGrow: bar.reward }} /> : <i className="is-trail" style={{ flexGrow: 1.5 }} />}
                  </span>
                ) : (
                  <span className="ex-dim">—</span>
                )}
              </td>
            );
          })}
        </Row>
        <Row label="Entry">
          {ranked.map((c) => (
            <td key={c.symbol} className="cmp-cell">
              {c.plan.entry > (c.stock.close ?? 0) * 1.0005 && (
                <span className="ex-dim" title="Buy-stop: enter on a break above">
                  ↑{" "}
                </span>
              )}
              {formatPrice(c.plan.entry)}
            </td>
          ))}
        </Row>
        <Row label="Stop">
          {ranked.map((c) => (
            <td key={c.symbol} className="cmp-cell">
              <span className="tx-tone tone-neg">{formatPrice(c.plan.stop)}</span> <span className="cmp-sub">{pctFrom(c.plan.stop, c.plan.entry)}</span>
            </td>
          ))}
        </Row>
        <Row label="Target">
          {ranked.map((c) => (
            <td key={c.symbol} className="cmp-cell">
              {c.plan.target !== null ? (
                <>
                  <span className="tx-tone tone-pos">{formatPrice(c.plan.target)}</span> <span className="cmp-sub">{pctFrom(c.plan.target, c.plan.entry)}</span>
                </>
              ) : (
                "Trail"
              )}
            </td>
          ))}
        </Row>
        <Row label="R:R" info="Reward to risk, to the nearest resistance when one sits before the target.">
          {ranked.map((c) => (
            <td key={c.symbol} className="cmp-cell" title={c.score.resistanceInWay ? `Resistance at ${formatPrice(c.score.resistanceInWay)} before the target` : undefined}>
              {c.score.effectiveRR !== null ? `${c.score.effectiveRR.toFixed(1)}R` : "—"}
              {c.score.resistanceInWay ? (
                <Pill tone="warn" className="cmp-inline-pill">
                  resistance
                </Pill>
              ) : null}
            </td>
          ))}
        </Row>
        <Row label="Trail stop">
          {ranked.map((c) => (
            <td key={c.symbol} className="cmp-cell">
              {c.stock.facts && Number.isFinite(c.stock.facts.chandelier) ? formatPrice(c.stock.facts.chandelier) : "—"}
            </td>
          ))}
        </Row>
        <Row label="Lots (futures)" info="Lots whose stop-out fits your max loss per trade (capital × risk %).">
          {ranked.map((c) => (
            <LotsCell key={c.symbol} symbol={c.symbol} risk={c.plan.entry - c.plan.stop} maxLoss={maxLoss} capital={capital} />
          ))}
        </Row>
        <Row label="Results">
          {ranked.map((c) => {
            const note = resultsNote(results?.bySymbol.get(c.symbol), 30);
            return (
              <td key={c.symbol} className="cmp-cell">
                {note ? <Pill tone={note.soon ? "warn" : "neutral"}>{note.text}</Pill> : <span className="ex-dim">—</span>}
              </td>
            );
          })}
        </Row>
        <Row label="Penalties">
          {ranked.map((c) => (
            <td key={c.symbol} className="cmp-cell">
              {c.score.penalties.length ? (
                <span className="cmp-pills">
                  {c.score.penalties.map((p) => (
                    <Pill key={p.label} tone="warn" title={`${p.points} ${p.label}`}>
                      {`${p.points} ${shortLabel(p.label)}`}
                    </Pill>
                  ))}
                </span>
              ) : (
                <span className="ex-dim">none</span>
              )}
            </td>
          ))}
        </Row>
        <tr>
          <th className="is-sticky cmp-rowhead">
            <span className="tx-sr-only">Actions</span>
          </th>
          {ranked.map((c) => (
            <td key={c.symbol} className="cmp-cell">
              <span className="cmp-actions">
                <Button
                  size="sm"
                  onClick={() => {
                    if (c.source) focusSetup(c.symbol, c.source.screenId);
                    openIdea(c.symbol, c.source?.screenId);
                  }}
                >
                  Chart
                </Button>
                <IconButton
                  size="sm"
                  variant="secondary"
                  label="Save this plan on the chart as a Long Position"
                  icon={<Icons.long size={14} />}
                  disabled={!c.source}
                  onClick={() => {
                    const idea = ideas.get(c.symbol);
                    const hit = idea?.hits.find((entry) => entry.screen.id === c.source?.screenId);
                    if (hit) drawPlanOnChart(hit);
                    openIdea(c.symbol, c.source?.screenId);
                  }}
                />
                <IconButton size="sm" variant="secondary" label="Order ticket: entry and GTT OCO exit values" icon={<Icons.ticket size={14} />} onClick={() => onTicket(c)} />
                <IconButton size="sm" variant="secondary" label="Remove from this list" icon={<Icons.x size={14} />} onClick={() => toggleShortlist(c.symbol)} />
              </span>
            </td>
          ))}
        </tr>
      </tbody>
    </DataTable>
  );
}

/**
 * One row per score factor: a dot per stock on the factor's 0–max scale. The
 * leader of each row is green, the picked stock is the accent colour and sits
 * on top; its points and the reason are on the right.
 */
function FactorDots({ ranked, picked, onPick }: { ranked: Candidate[]; picked: string; onPick: (symbol: string) => void }) {
  const factors = ranked[0]?.score.parts.map((part) => ({ key: part.key, label: part.label, max: part.max })) ?? [];
  const current = ranked.find((c) => c.symbol === picked) ?? ranked[0];
  const rows = [
    {
      key: "total",
      label: "Score",
      max: 100,
      values: ranked.map((c) => ({ key: c.symbol, value: c.score.total })),
      mine: { points: current.score.total, detail: current.score.penalties.length ? current.score.penalties.map((p) => `${p.points} ${p.label}`).join(" · ") : "no penalties" },
    },
    ...factors.map((factor) => {
      const part = (c: Candidate) => c.score.parts.find((entry) => entry.key === factor.key);
      return {
        key: factor.key,
        label: factor.label,
        max: factor.max,
        values: ranked.map((c) => ({ key: c.symbol, value: part(c)?.points ?? 0 })),
        mine: { points: part(current)?.points ?? 0, detail: part(current)?.detail ?? "" },
      };
    }),
  ];
  return (
    <div className="cmp-factors">
      <div className="cmp-picker tx-toolbar" role="group" aria-label="Highlight a stock">
        {ranked.map((c, index) => (
          <Button key={c.symbol} size="sm" pressed={c.symbol === current.symbol} onClick={() => onPick(c.symbol)}>
            {c.symbol}
            <span className={cx("tx-tab-count", index === 0 && "cmp-lead")}>{c.score.total}</span>
          </Button>
        ))}
      </div>
      <ul className="cmp-rows">
        {rows.map((row) => {
          const dots = stackDots(row.values, row.max);
          const top = Math.max(...row.values.map((v) => v.value));
          const levels = Math.min(stackHeight(dots), 6);
          return (
            <li key={row.key} className={cx("cmp-row", row.key === "total" && "is-total")}>
              <span className="cmp-row-label">
                {row.label}
                <small>/{row.max}</small>
              </span>
              <span className="cmp-track" style={{ height: 9 + (levels - 1) * 7 }} role="img" aria-label={`${row.label}: ${row.values.map((v) => `${v.key} ${v.value}`).join(", ")}`}>
                <span className="cmp-axis" aria-hidden="true" />
                {dots.map((dot) => {
                  const value = row.values.find((v) => v.key === dot.key)!.value;
                  const isPicked = dot.key === current.symbol;
                  return (
                    <span
                      key={dot.key}
                      className={cx("cmp-dot", value === top && ranked.length > 1 && "is-top", isPicked && "is-picked")}
                      style={{ left: `${dot.x * 100}%`, bottom: Math.min(dot.level, 5) * 7 }}
                      title={`${dot.key} · ${row.label} ${value}/${row.max}`}
                    />
                  );
                })}
              </span>
              <span className="cmp-row-mine" title={row.mine.detail}>
                <b>{row.mine.points}</b>
                <span className="cmp-row-detail">{row.mine.detail}</span>
              </span>
            </li>
          );
        })}
      </ul>
      <p className="cmp-key" aria-hidden="true">
        <span className="cmp-dot is-top" /> leader <span className="cmp-dot is-picked" /> {current.symbol} <span className="cmp-dot" /> others
      </p>
    </div>
  );
}

/** Lots that fit the max loss for one candidate (lot size per stock, so it's its own component). */
function LotsCell({ symbol, risk, maxLoss, capital }: { symbol: string; risk: number; maxLoss: number; capital: number }) {
  const { lot } = useLotSize(symbol);
  if (!lot)
    return (
      <td className="cmp-cell">
        <span className="ex-dim">lot n/a</span>
      </td>
    );
  const { lots, riskPerLot } = lotsForRisk(maxLoss, risk, lot);
  return (
    <td className="cmp-cell" title={`Lot ${lot} · one lot risks ₹${formatCompact(riskPerLot)} (${((riskPerLot / capital) * 100).toFixed(1)}% of capital)`}>
      <span className={lots === 0 ? "tx-tone tone-warn" : undefined}>
        {lots} × {lot}
      </span>{" "}
      <span className="cmp-sub">₹{formatCompact(lots * riskPerLot)}</span>
    </td>
  );
}

function Row({ label, info, children }: { label: string; info?: string; children: React.ReactNode }) {
  return (
    <tr>
      <th scope="row" className="is-sticky cmp-rowhead">
        {label}
        {info && <InfoTip label={`About ${label}`}>{info}</InfoTip>}
      </th>
      {children}
    </tr>
  );
}
