"use client";

import { Disclosure, Section, Button, EmptyState, Pill } from "@/terminal/kit";

import { Fragment, useMemo } from "react";
import type { ValueList, ValueRow, ValueScreen } from "@/core/value/types";
import { Gauge, MiniSpark } from "./ValueCharts";
import { StockChips } from "./ValueTable";
import { dipsAtSupport } from "./valueDipModel";
import { bestIdeas, ideaLine, listLeaders, temperatureIndices, themeViews } from "./valueInsights";
import { LISTS, LIST_ORDER, crore, dayLabel, num, ordinal, pct, tone } from "./valueModel";

// The Value panel's opening view (issue #105): today's best ideas as cards,
// the market's temperature (where Nifty 50, Bank and smallcap P/Es sit in
// their decade), how the screen narrowed the market down, each shortlist's
// leaders and the best themes. Every name opens its drawer; every block leads
// to the tab with the detail.

export type OverviewTarget = "plan" | "lists" | "dips" | "explore" | "map" | "themes" | "market";

export function ValueOverview({
  screen,
  rows,
  onOpen,
  onGo,
  onShowList,
  pastDay
}: {
  screen: ValueScreen;
  rows: Map<string, ValueRow>;
  onOpen: (symbol: string) => void;
  onGo: (tab: OverviewTarget) => void;
  onShowList: (list: ValueList) => void;
  pastDay: boolean;
}) {
  const ideas = useMemo(() => bestIdeas(screen.rows, 6), [screen.rows]);
  const temps = useMemo(() => temperatureIndices(screen.indices), [screen.indices]);
  const lists = useMemo(() => listLeaders(screen.rows, LIST_ORDER, 3), [screen.rows]);
  const dips = useMemo(() => dipsAtSupport(screen.rows), [screen.rows]);
  const held = useMemo(() => new Set(screen.profiles.flatMap((p) => p.holdings.map((h) => h.symbol))).size, [screen.profiles]);
  const listed = useMemo(() => screen.rows.filter((row) => row.lists.length > 0).length, [screen.rows]);
  const themes = useMemo(
    () =>
      themeViews(screen.themes, (symbol) => rows.get(symbol))
        .filter((view) => view.members.length > 0 && view.theme.medianScore !== null)
        .sort((a, b) => b.theme.medianScore! - a.theme.medianScore!)
        .slice(0, 4),
    [screen.themes, rows]
  );

  const c = screen.counts;
  const funnel: Array<[string, number, string]> = [
    ["NSE stocks with a year of trading", c.universe, "The starting universe"],
    ["Liquid enough", c.liquid, "At least ₹1 cr traded a day"],
    ["Scored", c.scored, "Fundamentals present and market cap ≥ ₹1,000 cr"],
    ["Pass the red flags", c.passing, "No losses, heavy debt, weak F-score, poor cash conversion, falling knife or restructuring"],
    ["On a shortlist", listed, "Made at least one of the five shortlists"],
    ["In a model portfolio", held, "Held by at least one of the three risk profiles"]
  ];
  const top = Math.max(1, c.universe);

  return (
    <div className="tx-val-page" data-testid="value-overview">
      <Section
        title="Today's best ideas"
        info={
          <>
            {" "}
            <span className="tx-dim">
              {pastDay ? "Time Machine · " : ""}
              {dayLabel(screen.asOf)} · the highest composite scores on the shortlists, no cyclicals or profit warnings, one per industry
            </span>
          </>
        }
      >
        {ideas.length ? (
          <div className="tx-val-ideas">
            {ideas.map((row, i) => (
              <IdeaCard key={row.symbol} row={row} rank={i + 1} onOpen={onOpen} />
            ))}
          </div>
        ) : (
          <EmptyState compact title="No qualifying ideas today" />
        )}
      </Section>

      <div className="tx-val-two">
        <Section
          title="Market temperature"
          info={
            <>
              <span className="tx-dim">where each index&apos;s P/E sits in its last 10 years</span>
            </>
          }
        >
          {temps.length ? (
            <div className="tx-val-temps">
              {temps.map((index) => (
                <Fragment key={index.name}>
                  <span className="tx-val-ellipsis" title={index.name}>
                    {index.name}
                  </span>
                  <span className="tx-val-temppe">
                    P/E <b>{num(index.pe)}</b>
                  </span>
                  <Gauge value={index.percentile} label={`${index.name}: P/E at the ${ordinal(index.percentile)} percentile of its last 10 years (median ${num(index.medianPe10y)})`} />
                </Fragment>
              ))}
            </div>
          ) : (
            <EmptyState compact title="No index valuations on this day" />
          )}
          <Disclosure summary="Details">
            0 = the cheapest the index has been in 10 years, 100 = the dearest; the tick marks the middle.{" "}
            <Button size="sm" variant="ghost" type="button" className="tx-scr-clear" onClick={() => onGo("market")}>
              Market →
            </Button>
          </Disclosure>
        </Section>

        <Section
          title="Market funnel"
          info={
            <>
              <span className="tx-dim">companies at each step</span>
            </>
          }
        >
          <div className="tx-val-hbars is-funnel">
            {funnel.map(([label, count, title]) => (
              <Fragment key={label}>
                <span className="tx-val-hbar-name" title={title}>
                  {label}
                </span>
                <span className="tx-val-hbar-track" title={`${label}: ${count.toLocaleString("en-IN")}`}>
                  <b style={{ width: `${Math.max(0.5, (count / top) * 100)}%` }} />
                </span>
                <span className="tx-val-hbar-value">{count.toLocaleString("en-IN")}</span>
              </Fragment>
            ))}
          </div>
          <Button size="sm" variant="ghost" type="button" className="tx-scr-clear" onClick={() => onGo("map")}>
            Value map →
          </Button>
        </Section>
      </div>

      <Section
        title="Shortlists"
        info={
          <>
            <span className="tx-dim">each list&apos;s best three by composite score, and today&apos;s dips at a support</span>
          </>
        }
      >
        <div className="tx-val-listgrid">
          {lists.map(({ list, count, leaders }) => (
            <div key={list} className="tx-val-listcard">
              <button type="button" className="tx-val-listhead" onClick={() => onShowList(list)} title={LISTS[list].intro}>
                <span>{LISTS[list].label}</span>
                <span className="tx-scr-count">{count}</span>
              </button>
              <ol>
                {leaders.map((row) => (
                  <li key={row.symbol}>
                    <Button size="sm" variant="ghost" type="button" onClick={() => onOpen(row.symbol)} title={row.name}>
                      <b>{row.symbol}</b>
                      <span className={tone(row.ret1y)}>{pct(row.ret1y, 0, true)}</span>
                    </Button>
                  </li>
                ))}
                {!leaders.length && (
                  <li>
                    <EmptyState compact title="No shortlist members today" />
                  </li>
                )}
              </ol>
            </div>
          ))}
          <div className="tx-val-listcard is-dips" data-testid="overview-dips">
            <button type="button" className="tx-val-listhead" onClick={() => onGo("dips")} title="Good businesses pulled back to a support level: see the Dips tab (and its evidence)">
              <span>Dips at support</span>
              <span className="tx-scr-count">{dips.length}</span>
            </button>
            <ol>
              {dips.slice(0, 3).map((row) => (
                <li key={row.symbol}>
                  <Button size="sm" variant="ghost" type="button" onClick={() => onOpen(row.symbol)} title={`${row.name}: ${row.dip?.note ?? ""}`}>
                    <b>{row.symbol}</b>
                    <span className="is-down">{pct(row.dip?.offHigh ?? null)}</span>
                  </Button>
                </li>
              ))}
              {!dips.length && (
                <li>
                  <EmptyState compact title="None today" />
                </li>
              )}
            </ol>
          </div>
        </div>
      </Section>

      {themes.length > 0 && (
        <Section
          title="Strongest themes"
          info={
            <>
              <span className="tx-dim">median composite score of their members</span>
            </>
          }
        >
          <div className="tx-val-listgrid">
            {themes.map(({ theme, members }) => (
              <div key={theme.id} className="tx-val-listcard">
                <button type="button" className="tx-val-listhead" onClick={() => onGo("themes")} title={`${theme.label}: see every theme`}>
                  <span className="tx-val-ellipsis">{theme.label}</span>
                  <span className="tx-scr-count">{theme.medianScore!.toFixed(2)}</span>
                </button>
                <Disclosure summary="Details">
                  {members.length} scored
                  {theme.indexPercentile !== null ? ` · index P/E ${ordinal(theme.indexPercentile)} pct` : ""}
                  {theme.medianPe !== null ? ` · median P/E ${num(theme.medianPe)}` : ""}
                </Disclosure>
              </div>
            ))}
          </div>
        </Section>
      )}
    </div>
  );
}

function IdeaCard({ row, rank, onOpen }: { row: ValueRow; rank: number; onOpen: (symbol: string) => void }) {
  return (
    <button
      type="button"
      className="tx-val-idea"
      data-symbol={row.symbol}
      onClick={() => onOpen(row.symbol)}
      aria-label={`${rank}. ${row.symbol}, ${row.name}: score ${row.scores.total?.toFixed(2) ?? "–"}. ${ideaLine(row)}`}
    >
      <span className="tx-val-ideahead">
        <span className="tx-val-idearank">{rank}</span>
        <span className="tx-val-ideaname">
          <b>{row.symbol}</b>
          <span title={row.name}>{row.name}</span>
        </span>
        <span className="tx-val-ideascore" title="Composite score, 0–1">
          {row.scores.total?.toFixed(2) ?? "–"}
        </span>
      </span>
      <span className="tx-val-ideaspark">
        <MiniSpark spark={row.spark} width={104} height={34} />
        <span className="tx-val-ideastats">
          <span className="tx-dim" title={`P/E ${num(row.pe)} · market cap ₹${crore(row.marketCap)}`}>
            ₹{crore(row.marketCap)}
          </span>
        </span>
      </span>
      <span className="tx-val-ideapills">
        <Pill>
          {row.financial ? "ROE" : "ROCE"} {pct(row.financial ? row.roe3y : row.roce3y)}
        </Pill>
        <Pill>P/E {num(row.pe)}</Pill>
        <Pill tone={row.ret1y === null ? "neutral" : row.ret1y < 0 ? "neg" : "pos"}>{pct(row.ret1y, 0, true)} 1y</Pill>
      </span>
      <StockChips row={row} />
    </button>
  );
}
