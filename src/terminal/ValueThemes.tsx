"use client";

import { Section, Button, EmptyState, Disclosure, Stat } from "@/terminal/kit";

import { useMemo } from "react";
import type { ValueRow, ValueScreen } from "@/core/value/types";
import { Gauge } from "./ValueCharts";
import { ScoreCell } from "./ValueTable";
import { temperatureWord, themeViews, type ThemeView } from "./valueInsights";
import { num, ordinal } from "./valueModel";

// The Value panel's Themes tab (issue #105): investment themes (NSE thematic
// indices and hand-kept keyword groups) as cards — how dear the theme's index
// is against its own decade, its members' median score and P/E, and its best
// three names. A card opens Explore filtered to the theme.

export function ValueThemes({
  screen,
  rows,
  onOpen,
  onExploreTheme
}: {
  screen: ValueScreen;
  rows: Map<string, ValueRow>;
  onOpen: (symbol: string) => void;
  onExploreTheme: (themeId: string) => void;
}) {
  const views = useMemo(
    () =>
      themeViews(screen.themes, (symbol) => rows.get(symbol))
        .filter((view) => view.members.length > 0)
        .sort((a, b) => (b.theme.medianScore ?? -1) - (a.theme.medianScore ?? -1) || a.theme.label.localeCompare(b.theme.label)),
    [screen.themes, rows]
  );

  if (!views.length) {
    return (
      <div data-testid="value-themes-empty">
        <EmptyState title="No themes in this screen" />
      </div>
    );
  }

  return (
    <div className="tx-val-page">
      <Disclosure summary="Details">
        Themes group companies by what they sell, not by their numbers. A theme at a low P/E percentile is cheap against its own last 10 years; the score is the median of its members&apos; composite
        scores. Ordered by that median, best first.
      </Disclosure>
      <div className="tx-val-themegrid">
        {views.map((view) => (
          <ThemeCard key={view.theme.id} view={view} onOpen={onOpen} onExploreTheme={onExploreTheme} />
        ))}
      </div>
    </div>
  );
}

function ThemeCard({ view, onOpen, onExploreTheme }: { view: ThemeView; onOpen: (symbol: string) => void; onExploreTheme: (themeId: string) => void }) {
  const { theme, members, passing } = view;
  const percentile = theme.indexPercentile;
  return (
    <div className="tx-val-theme" data-theme-id={theme.id}>
      <Section title={theme.label}>
        {theme.index ? (
          <div className="tx-val-themeindex">
            <span className="tx-val-ellipsis" title={theme.index}>
              {theme.index}
            </span>
            <Gauge value={percentile} label={percentile === null ? `${theme.index}: no P/E history` : `${theme.index} P/E at the ${ordinal(percentile)} percentile of 10 years`} />
            <span className="tx-val-themepct">{percentile === null ? "–" : `${ordinal(percentile)} pct`}</span>
            <span className="tx-val-sub tx-val-themeword">{temperatureWord(percentile)}</span>
          </div>
        ) : (
          <EmptyState compact title="No NSE index follows this theme: a keyword group" />
        )}
        <div className="tx-val-metrics">
          <Stat label="Median score" value={<>{theme.medianScore === null ? "–" : theme.medianScore.toFixed(2)}</>} />
          <Stat label="Median P/E" value={<>{num(theme.medianPe)}</>} />
        </div>
        <ul className="tx-val-themetop" aria-label={`Best of ${theme.label}`}>
          {members.slice(0, 3).map((row) => (
            <li key={row.symbol}>
              <Button size="sm" variant="ghost" type="button" onClick={() => onOpen(row.symbol)} title={`${row.name}: open its profile`}>
                <b>{row.symbol}</b>
                <span className="tx-val-ellipsis">{row.name}</span>
                <ScoreCell value={row.scores.total} />
              </Button>
            </li>
          ))}
        </ul>
        <Button size="sm" variant="ghost" type="button" className="tx-btn tx-val-themego" onClick={() => onExploreTheme(theme.id)}>
          All {members.length} in Explore →
        </Button>
      </Section>
    </div>
  );
}
