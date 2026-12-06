"use client";

import { useMemo } from "react";
import type { ValueRow, ValueScreen } from "@/core/value/types";
import { Gauge } from "./ValueCharts";
import { ScoreCell } from "./ValueTable";
import { Icons } from "./icons";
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
  onExploreTheme,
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
    [screen.themes, rows],
  );

  if (!views.length) {
    return (
      <div className="tx-scr-state" data-testid="value-themes-empty">
        <Icons.sectors size={22} />
        <strong>No themes in this screen</strong>
        <span>Themes (defence, railways, power, consumption and others) come with the screen&apos;s next build. They need the hub&apos;s thematic index data.</span>
      </div>
    );
  }

  return (
    <div className="tx-val-page">
      <p className="tx-val-intro">
        Themes group companies by what they sell, not by their numbers. A theme at a low P/E percentile is cheap against its own last 10 years; the score is the median of its
        members&apos; composite scores. Ordered by that median, best first.
      </p>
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
    <section className="tx-val-card tx-val-theme" aria-label={`Theme: ${theme.label}`} data-theme-id={theme.id}>
      <header className="tx-val-themehead">
        <h3 className="tx-val-ellipsis" title={theme.label}>
          {theme.label}
        </h3>
        <span className="tx-dim">
          {members.length} here · {passing} pass
        </span>
      </header>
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
        <p className="tx-val-sub">No NSE index follows this theme: a keyword group.</p>
      )}
      <dl className="tx-val-kv is-compact">
        <div>
          <dt title="Median composite score of every scored member in the market">Median score</dt>
          <dd>{theme.medianScore === null ? "–" : theme.medianScore.toFixed(2)}</dd>
        </div>
        <div>
          <dt title="Median P/E of every scored member in the market">Median P/E</dt>
          <dd>{num(theme.medianPe)}</dd>
        </div>
      </dl>
      <ul className="tx-val-themetop" aria-label={`Best of ${theme.label}`}>
        {members.slice(0, 3).map((row) => (
          <li key={row.symbol}>
            <button type="button" onClick={() => onOpen(row.symbol)} title={`${row.name}: open its profile`}>
              <b>{row.symbol}</b>
              <span className="tx-val-ellipsis">{row.name}</span>
              <ScoreCell value={row.scores.total} />
            </button>
          </li>
        ))}
      </ul>
      <button type="button" className="tx-btn tx-val-themego" onClick={() => onExploreTheme(theme.id)}>
        All {members.length} in Explore →
      </button>
    </section>
  );
}
