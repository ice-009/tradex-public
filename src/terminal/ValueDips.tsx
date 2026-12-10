"use client";

import { Disclosure, DataTable, Button, EmptyState, InfoTip, Section, Pill, StatRow, Stat, Callout } from "@/terminal/kit";

import "./supports.css";
import { useMemo, useState } from "react";
import type { ValueRow, ValueScreen } from "@/core/value/types";
import { openOnChart } from "./chartSupports";
import { Icons } from "./icons";
import { addToWatchlist, useTerminal } from "./store";
import { MAX_PINNED } from "./ValueCompare";
import {
  DIP_AWARENESS,
  DIP_STATES,
  distanceWords,
  dipGroups,
  ladderScale,
  nearestSupport,
  nearestWords,
  peHistoryWords,
  supportLabel,
  SUPPORT_KINDS,
  volumeWords,
  type DipState
} from "./valueDipModel";
import { dayLabel, num, pct, price } from "./valueModel";

// The Value panel's Dips tab (issue #113): fundamentally strong companies that
// have pulled back to a support level. It opens with the evidence, plainly:
// on price alone, buying dips didn't beat random picks (docs/research/dips.md),
// so the list only takes companies that pass the quality bar. Groups by dip
// state, best first; broken supports and falling knives are collapsed and
// there to warn. A card shows how far the stock is off its high, its supports
// on a small price ladder, volume and P/E against its own history, the
// engine's note, and opens on the chart with its supports drawn
// (chartSupports.ts). DipSection is the stock drawer's version.

const EVIDENCE_URL = "https://github.com/ice-009/tradex-public/blob/main/docs/research/dips.md";
/** Groups off the dip list (pullbacks, broken, knives) can run long: this many show before "Show all". */
const SHOWN = 12;

/** The banner's open state, the expanded groups and the groups shown in full survive switching tabs. */
const kept: {
  evidenceOpen: boolean;
  open: Partial<Record<DipState, boolean>>;
  all: Partial<Record<DipState, boolean>>;
} = { evidenceOpen: false, open: {}, all: {} };

export function ValueDips({
  screen,
  onOpen,
  selected,
  pinned,
  onPin,
  pastDay,
  onExplore
}: {
  onExplore: (state: DipState) => void;
  screen: ValueScreen;
  onOpen: (symbol: string) => void;
  selected: string | null;
  pinned: string[];
  onPin: (symbol: string) => void;
  pastDay: boolean;
}) {
  const groups = useMemo(() => dipGroups(screen.rows), [screen.rows]);
  const [all, setAll] = useState(kept.all);
  const atSupport = groups[0].rows.length + groups[1].rows.length;

  return (
    <div className="tx-val-page" data-testid="value-dips">
      <Callout kind="warning" title="No proven dip edge" />
      <Evidence />
      <Disclosure summary="Details">
        {pastDay ? "Time Machine · " : ""}Dips at the close of {dayLabel(screen.asOf)}: good businesses 10–35% under their 52-week high, long trend still rising. <b>{atSupport}</b>{" "}
        {atSupport === 1 ? "is" : "are"} at a support level.
      </Disclosure>
      {groups.map(({ state, rows, left }) => {
        const listed = state === "turning" || state === "at_support";
        const shown = listed || all[state] ? rows : rows.slice(0, SHOWN);
        const body = (
          <>
            {rows.length ? (
              <div className="tx-val-dipcards">
                {shown.map((row) => (
                  <DipCard key={row.symbol} row={row} onOpen={onOpen} selected={selected === row.symbol} pinned={pinned} onPin={onPin} quiet={DIP_AWARENESS.has(state)} />
                ))}
              </div>
            ) : (
              <EmptyState
                compact
                title={state === "turning" || state === "at_support" ? "No qualifying dips today" : "No companies in this state"}
                action={<InfoTip label="About this empty list">{emptyLine(state, atSupport)}</InfoTip>}
              />
            )}
            {left > 0 && (
              <div className="tx-val-dipmore">
                <Pill>{left} more</Pill>
                <InfoTip label="About unlisted dips">
                  {left} more are {DIP_STATES[state].short.toLowerCase()} but not on the Dip list: weaker fundamentals or the list cap.
                </InfoTip>
                <Button size="sm" variant="ghost" onClick={() => onExplore(state)}>
                  See them in Explore →
                </Button>
              </div>
            )}
            {shown.length < rows.length && (
              <div className="tx-val-more">
                <Button
                  size="sm"
                  variant="ghost"
                  type="button"
                  className="tx-btn"
                  onClick={() => {
                    kept.all = { ...kept.all, [state]: true };
                    setAll(kept.all);
                  }}
                >
                  Show all {rows.length}
                </Button>
              </div>
            )}
          </>
        );
        const heading = (
          <>
            <DipStateDot state={state} />
            {DIP_STATES[state].label} <span className="tx-scr-count">{rows.length}</span>
          </>
        );
        return DIP_AWARENESS.has(state) ? (
          <details
            key={state}
            className="tx-val-card tx-val-dipgroup is-awareness"
            data-state={state}
            open={kept.open[state] ?? false}
            onToggle={(event) => {
              kept.open[state] = event.currentTarget.open;
            }}
          >
            <summary>
              <h3>{heading}</h3>
              <Pill tone="warn">Watch only</Pill>
            </summary>
            {body}
          </details>
        ) : (
          <div key={state} data-state={state}>
            <Section title={DIP_STATES[state].label} meta={<Pill>{rows.length}</Pill>} info={DIP_STATES[state].explain}>
              <InfoTip label={`About ${DIP_STATES[state].label}`}>{DIP_STATES[state].explain}</InfoTip>
              {body}
            </Section>
          </div>
        );
      })}
    </div>
  );
}

function emptyLine(state: DipState, atSupport: number): string {
  if (state === "turning")
    return atSupport ? "None turned up on volume in the last session." : "No good business is at a support today. That's normal in strong markets, when good companies trade near their highs.";
  if (state === "at_support") return atSupport ? "Every dip at a support has turned up (above)." : "Nothing to buy here today; the pullbacks below are the ones to watch.";
  if (state === "pullback") return "No good business is 10–35% under its high with a rising trend.";
  if (state === "broken") return "No good business has broken its support.";
  return "No good business is a falling knife today.";
}

// ------------------------------------------------------------------ the evidence

function Evidence() {
  return (
    <details
      className="tx-val-evidence"
      open={kept.evidenceOpen}
      onToggle={(event) => {
        kept.evidenceOpen = event.currentTarget.open;
      }}
      data-testid="dip-evidence"
    >
      <summary>
        <Icons.chevronDown size={14} />
        <b>Dip evidence</b> · No proven edge
      </summary>
      <div className="tx-val-evidencebody">
        <div>
          On NSE from 2010 to 2026, no price-only dip rule beat picking stocks at random. Breakouts to new highs on heavy volume did better, and falling knives lost money. So this list only takes
          companies with good fundamentals, and even then the 2025–26 test found no proven edge: the list beat the market by +1.2% over 120 sessions (not significant), no better than quality stocks
          near their highs. Treat a dip as a chance to buy a business you already want, in parts, never as a signal on its own, and never a falling knife.
        </div>
        <dl className="tx-val-evidencestats" aria-label="Backtest returns per year, 2010–2026, 20 slots, 60-session holds, after costs">
          <div>
            <dt>Random picks</dt>
            <dd>+10.5%/yr</dd>
          </div>
          <div>
            <dt>Best dip rule</dt>
            <dd>+7.3%/yr</dd>
          </div>
          <div className="is-good">
            <dt>Breakouts on volume</dt>
            <dd>+16.6%/yr</dd>
          </div>
          <div className="is-bad">
            <dt>Falling knives</dt>
            <dd>−4.4%/yr</dd>
          </div>
        </dl>
        <a href={EVIDENCE_URL} target="_blank" rel="noopener noreferrer" className="tx-val-evidencelink">
          The numbers: docs/research/dips.md ↗
        </a>
      </div>
    </details>
  );
}

// ------------------------------------------------------------------ pieces

export function DipStateDot({ state }: { state: DipState }) {
  return <i className={`tx-val-dipdot is-${DIP_STATES[state].tone}`} aria-hidden />;
}

export function DipStateChip({ state }: { state: DipState }) {
  return (
    <span className={`tx-val-dipchip is-${DIP_STATES[state].tone}`} title={DIP_STATES[state].explain}>
      {DIP_STATES[state].short}
    </span>
  );
}

/** Price against its supports and its 52-week high, on one horizontal scale; the nearest support is bolder. */
export function SupportLadder({ row }: { row: ValueRow }) {
  const dip = row.dip;
  if (!dip) return null;
  const ladder = ladderScale(row.price, dip);
  const nearest = ladder.supports.find((mark) => mark.nearest) ?? null;
  const align = (x: number) => (x < 0.18 ? "is-start" : x > 0.82 ? "is-end" : "");
  const describe = [
    `Price ₹${price(row.price)}`,
    ...ladder.supports.map((mark) => `${supportLabel(mark.level)} ₹${price(mark.price)} (price ${distanceWords(mark.level.distance)})`),
    ...(ladder.high ? [`52-week high ₹${price(ladder.high.price)}`] : [])
  ].join("; ");
  return (
    <div className="tx-val-ladder" role="img" aria-label={`Support ladder: ${describe}`} data-testid="support-ladder">
      <div className="tx-val-ladder-top">
        <span className={`tx-val-ladder-now ${align(ladder.last.x)}`} style={{ left: `${ladder.last.x * 100}%` }}>
          ₹{price(row.price)}
        </span>
      </div>
      <div className="tx-val-ladder-track">
        {ladder.high && <i className="tx-val-ladder-high" style={{ left: `${ladder.high.x * 100}%` }} title={`52-week high ₹${price(ladder.high.price)}`} />}
        {nearest && (
          <b
            className="tx-val-ladder-gap"
            style={{
              left: `${Math.min(nearest.x, ladder.last.x) * 100}%`,
              width: `${Math.abs(ladder.last.x - nearest.x) * 100}%`
            }}
          />
        )}
        {ladder.supports.map((mark) => (
          <i
            key={`${mark.level.kind}-${mark.price}`}
            className={`tx-val-ladder-support ${mark.nearest ? "is-nearest" : ""}`}
            style={{ left: `${mark.x * 100}%` }}
            title={`${supportLabel(mark.level)} ₹${price(mark.price)}: ${SUPPORT_KINDS[mark.level.kind]?.explain ?? ""}. The price is ${distanceWords(mark.level.distance)}.`}
          />
        ))}
        <i className="tx-val-ladder-dot" style={{ left: `${ladder.last.x * 100}%` }} />
      </div>
      <div className="tx-val-ladder-bottom">
        {nearest && (
          <span className={`tx-val-ladder-label is-support ${align(nearest.x)}`} style={{ left: `${nearest.x * 100}%` }}>
            {supportLabel(nearest.level)}
          </span>
        )}
        {ladder.high && (
          <span className="tx-val-ladder-label is-end" style={{ left: `${ladder.high.x * 100}%` }}>
            52w high
          </span>
        )}
      </div>
    </div>
  );
}

/** The dip's numbers in one line each: off the high and days, volume, P/E against its own history. */
function DipFacts({ row }: { row: ValueRow }) {
  const dip = row.dip!;
  const volume = volumeWords(dip.volumeDryUp);
  const pe = peHistoryWords(row);
  return (
    <StatRow>
      <Stat size="sm" label="Off high" value={pct(dip.offHigh)} tone="neg" />
      <Stat size="sm" label="Sessions" value={dip.daysInDip} />
      {volume && <Stat size="sm" label="Volume" value={`${num(dip.volumeDryUp, 2)}×`} sub={<InfoTip label="Volume comparison">{volume}</InfoTip>} />}
      {pe && <Stat size="sm" label="P/E vs own" value={`${num(row.peVsHistory, 2)}×`} sub={<InfoTip label="P/E history">{pe}</InfoTip>} />}
      {dip.turnedOn !== null && dip.state === "turning" && <Pill tone="pos">{dayLabel(dip.turnedOn, false)}</Pill>}
    </StatRow>
  );
}

/** `quiet`: no primary button (broken supports and knives are shown to warn, not to buy). */
function DipActions({ row, pinned, onPin, quiet = false }: { row: ValueRow; pinned: string[]; onPin: (symbol: string) => void; quiet?: boolean }) {
  const inWatchlist = useTerminal((state) => state.watchlist.includes(row.symbol));
  const isPinned = pinned.includes(row.symbol);
  return (
    <div className="tx-val-dipactions">
      <Button
        size="sm"
        variant={quiet ? "secondary" : "primary"}
        type="button"
        onClick={() => openOnChart(row)}
        title="Show the daily chart with these support levels drawn"
      >
        <Icons.candles size={14} /> Open on chart
      </Button>
      <Button size="sm" variant="ghost" type="button" className="tx-btn" onClick={() => addToWatchlist(row.symbol)} disabled={inWatchlist} title="Add to the open watchlist">
        <Icons.star size={14} /> {inWatchlist ? "In watchlist" : "Watchlist"}
      </Button>
      <Button
        size="sm"
        variant="ghost"
        type="button"
        className={`tx-btn ${isPinned ? "is-active" : ""}`}
        pressed={isPinned}
        onClick={() => onPin(row.symbol)}
        title={isPinned ? "Remove from Compare" : pinned.length >= MAX_PINNED ? `Pin to Compare (replaces ${pinned[0]}, the oldest of ${MAX_PINNED})` : "Pin to the Compare tab (up to 4)"}
      >
        <Icons.list size={14} /> {isPinned ? "Pinned" : "Compare"}
      </Button>
    </div>
  );
}

function DipCard({
  row,
  onOpen,
  selected,
  pinned,
  onPin,
  quiet
}: {
  row: ValueRow;
  onOpen: (symbol: string) => void;
  selected: boolean;
  pinned: string[];
  onPin: (symbol: string) => void;
  quiet: boolean;
}) {
  const dip = row.dip!;
  const nearest = nearestWords(dip);
  return (
    <article className={`tx-val-dipcard ${selected ? "is-active" : ""}`} data-symbol={row.symbol} aria-label={`${row.symbol}: ${DIP_STATES[dip.state].short}`}>
      <header className="tx-val-diphead">
        <button type="button" className="tx-val-dipname" onClick={() => onOpen(row.symbol)} title={`${row.name}: open the profile`}>
          <b>{row.symbol}</b>
          <span>{row.name}</span>
        </button>
        <span className="tx-val-ideascore" title="Composite score, 0–1 (a rank within its group, not a forecast)">
          {row.scores.total?.toFixed(2) ?? "–"}
        </span>
        <span className="tx-val-dipq" title="Quality score: percentile within its group, 100 = best">
          Q {row.scores.quality === null ? "–" : Math.round(row.scores.quality * 100)}
        </span>
      </header>
      <DipFacts row={row} />
      <SupportLadder row={row} />
      {nearest && (
        <div className="tx-val-dipnearest">
          <span className="tx-dim">Nearest support</span>
          <InfoTip label="Nearest support">{nearest}</InfoTip>
        </div>
      )}
      {dip.note && <InfoTip label="Dip assessment">{dip.note}</InfoTip>}
      <DipActions row={row} pinned={pinned} onPin={onPin} quiet={quiet} />
    </article>
  );
}

// ------------------------------------------------------------------ the drawer's section

/** The stock drawer's "Dip" section: state, ladder, every support, the note. */
export function DipSection({ row }: { row: ValueRow }) {
  const dip = row.dip;
  if (!dip) return null;
  const nearest = nearestSupport(dip);
  return (
    <div data-testid="drawer-dip">
      <Section title="Dip" meta={<DipStateChip state={dip.state} />}>
        <DipFacts row={row} />
        <SupportLadder row={row} />
        {dip.supports.length > 0 && (
          <DataTable caption={`${row.symbol}'s support levels`} className="tx-val-supports">
            <tbody>
              {dip.supports.map((level) => (
                <tr key={`${level.kind}-${level.price}`} className={level === nearest ? "is-nearest" : ""}>
                  <th scope="row" title={SUPPORT_KINDS[level.kind]?.explain}>
                    {supportLabel(level)}
                  </th>
                  <td className="is-num">₹{price(level.price)}</td>
                  <td className="tx-dim">price {distanceWords(level.distance)}</td>
                </tr>
              ))}
            </tbody>
          </DataTable>
        )}
        {dip.note && <InfoTip label="Dip assessment">{dip.note}</InfoTip>}
        <Disclosure summary="Details">&ldquo;Open on chart&rdquo; draws these levels. Price-only dips didn&apos;t beat random picks: the business is the reason to own it.</Disclosure>
      </Section>
    </div>
  );
}
