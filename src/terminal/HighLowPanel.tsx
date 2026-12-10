"use client";

import { useMemo } from "react";
import { formatPrice } from "@/core/format";
import { toggleShortlist, updateActiveCell, updateScreener, useTerminal } from "./store";
import { useScreenerFeed } from "@/client/screenerFeed";
import { Icons } from "./icons";
import { istParts } from "@/core/market/session";
import { useHighLowFeed, useHighLowPolling } from "@/client/highLowFeed";
import { Button, DataTable, EmptyState, IconButton, InfoTip, PanelHeader, Pill, Segmented, SplitBar, cx } from "./kit";
import { scanPill, sweepLabel } from "./exploreModel";
import "./explore.css";

export { useHighLowFeed, useHighLowPolling };

// Live feed of F&O stocks making a new day high / low, in cash or near-month
// futures. The server scans every 20 s (src/server/services/highLowScanner.ts); the terminal
// asks for anything new every 5 s and prints it at the top of the table.
// On the UI kit (#148): a PanelHeader with the scan's state as a pill and the
// day's highs against lows as one bar, every filter on one compact row, and
// each state without rows as an EmptyState.

const istMinutes = (at: number) => istParts(at).minutes;
const time = (at: number) => new Date(at).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false, timeZone: "Asia/Kolkata" });

export function HighLowPanel() {
  const prefs = useTerminal((state) => state.screener);
  const height = prefs.height;
  const watchlist = useTerminal((state) => state.watchlist);
  const activeSymbol = useTerminal((state) => state.cells[state.activeCell].symbol);
  const ideas = useScreenerFeed((current) => current.ideas);
  const data = useHighLowFeed((current) => current);
  const filter = prefs.hl;

  const rows = useMemo(() => {
    const inList = new Set(watchlist);
    let list = data.events.filter(
      (event) =>
        (filter.kind === "all" || event.kind === filter.kind) &&
        (filter.segment === "both" || event.segment === filter.segment) &&
        (!filter.listOnly || inList.has(event.symbol)) &&
        (!filter.from930 || istMinutes(event.at) >= 9 * 60 + 30),
    );
    if (filter.latestOnly) {
      const seen = new Set<string>();
      list = [...list].reverse().filter((event) => {
        const key = `${event.symbol}|${event.segment}|${event.kind}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
      return list.slice(0, 400);
    }
    return [...list].reverse().slice(0, 400);
  }, [data.events, filter, watchlist]);

  const shortlisted = useMemo(() => new Set(watchlist), [watchlist]);
  const patch = (next: Partial<typeof filter>) => updateScreener({ hl: { ...filter, ...next } });
  const pill = scanPill(data.status);
  const live = data.status === "live";
  const filtered = data.events.length > 0 && !rows.length;

  let empty: React.ReactNode = null;
  if (!rows.length) {
    if (data.status === "no-hub") empty = <EmptyState title="Connect a Market Data Hub">The scan needs live quotes.</EmptyState>;
    else if (data.status === "error") empty = <EmptyState kind="error" title="Scan unavailable">It tries again every 5 s.</EmptyState>;
    else if (filtered)
      empty = (
        <EmptyState
          title="Nothing matches"
          action={
            <Button size="sm" onClick={() => patch({ kind: "all", segment: "both", listOnly: false, from930: false })}>
              Show all
            </Button>
          }
        />
      );
    else if (data.status === "closed") empty = <EmptyState kind="closed" title="Market closed">The scan runs 9:15–15:30 IST.</EmptyState>;
    else if (data.status === "starting") empty = <EmptyState kind="loading" title="Starting the scan" />;
    else
      empty = (
        <EmptyState title={`Watching ${data.instruments || "all"} instruments`}>{data.futures ? "New highs and lows print here." : "Cash only while futures load."}</EmptyState>
      );
  }

  return (
    <section className="tx-scr hl-panel" aria-label="Day high and low" style={{ height: prefs.maximized ? undefined : `min(${height}px, 42vh)` }}>
      <PanelHeader
        title="Day high / low"
        actions={
          <>
            <Pill tone={pill.tone} dot className={cx(live && "hl-live")} title={live && data.lastPollAt ? `${data.instruments} instruments · last read ${time(data.lastPollAt)}` : undefined}>
              {pill.label}
            </Pill>
            {live && (
              <InfoTip label="About the scan">
                {data.lastPollAt ? `${data.instruments} instruments, last read ${time(data.lastPollAt)}. ` : ""}
                {data.sweepMs ? `Full sweep every ${sweepLabel(data.sweepMs)}. ` : "API budget for today used: live symbols only. "}
                Every F&amp;O stock is re-read through the Market Data Hub&apos;s quotes at a pace that fits its broker&apos;s daily limit. A late read still catches the new high/low
                (quotes carry the day&apos;s range); symbols streaming live (open charts, top of the watchlist) are checked on every tick.
              </InfoTip>
            )}
            <SplitBar up={data.totals.highs} down={data.totals.lows} label={`Today: ${data.totals.highs} new highs, ${data.totals.lows} new lows`} className="hl-totals" />
          </>
        }
      />
      <div className="hl-bar tx-toolbar" role="group" aria-label="Filters">
        <Segmented
          label="Event"
          size="sm"
          options={[
            { value: "all", label: "All" },
            { value: "high", label: "▲ Highs", ariaLabel: "Highs" },
            { value: "low", label: "▼ Lows", ariaLabel: "Lows" },
          ]}
          value={filter.kind}
          onChange={(kind) => patch({ kind })}
        />
        <Segmented
          label="Segment"
          size="sm"
          options={[
            { value: "both", label: "Cash + Fut" },
            { value: "cash", label: "Cash" },
            { value: "fut", label: "Fut" },
          ]}
          value={filter.segment}
          onChange={(segment) => patch({ segment })}
        />
        <span className="hl-sep" aria-hidden="true" />
        <Button size="sm" pressed={filter.latestOnly} onClick={() => patch({ latestOnly: !filter.latestOnly })} title="One row per stock: its latest new high / low">
          Latest only
        </Button>
        <Button size="sm" pressed={filter.from930} onClick={() => patch({ from930: !filter.from930 })} title="Hide the first 15 minutes, when nearly everything makes a new high or low">
          From 9:30
        </Button>
        <Button size="sm" icon={<Icons.star size={13} filled={filter.listOnly} />} pressed={filter.listOnly} onClick={() => patch({ listOnly: !filter.listOnly })} title="Only stocks on the open list">
          Open list
        </Button>
        <InfoTip label="How the scan works">New rows print at the top. The first quote of the day is the baseline, so only breaks after you open the terminal show up.</InfoTip>
      </div>
      {empty ?? (
        <DataTable caption="New day highs and lows" className="hl-table">
          <thead>
            <tr>
              <th>Time</th>
              <th className="is-sticky">Symbol</th>
              <th>Event</th>
              <th className="is-num">Price</th>
              <th className="is-num" title="The day high / low it broke">
                Broke
              </th>
              <th className="is-num">LTP</th>
              <th className="is-num">Chg%</th>
              <th className="is-num" title="How many new highs (or lows) today">
                #
              </th>
              <th className="hl-col-actions">
                <span className="tx-sr-only">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((event) => {
              const idea = ideas.get(event.symbol);
              const high = event.kind === "high";
              const tone = high ? "pos" : "neg";
              const listed = shortlisted.has(event.symbol);
              return (
                <tr key={event.seq} className={cx("is-clickable hl-row", high ? "is-high" : "is-low", event.symbol === activeSymbol && "is-active")} onClick={() => updateActiveCell({ symbol: event.symbol })}>
                  <td className="ex-dim hl-time">{time(event.at)}</td>
                  <td className="is-sticky">
                    <span className="hl-sym">
                      <span className="tx-scr-symbol">{event.symbol}</span>
                      <span className={cx("hl-seg", event.segment === "fut" && "is-fut")}>{event.segment === "fut" ? "FUT" : "CASH"}</span>
                      {idea && (
                        <span className={`ex-setup-more tx-hz-${idea.best.screen.group}`} title={idea.hits.map((hit) => hit.screen.name).join(", ")}>
                          {idea.hits.length}
                        </span>
                      )}
                    </span>
                  </td>
                  <td>
                    <Pill tone={tone}>{high ? "▲ High" : "▼ Low"}</Pill>
                  </td>
                  <td className={`is-num tx-tone tone-${tone}`}>{formatPrice(event.price)}</td>
                  <td className="is-num ex-dim">{formatPrice(event.previous)}</td>
                  <td className="is-num">{formatPrice(event.ltp)}</td>
                  <td className={`is-num tx-tone tone-${event.changePct > 0 ? "pos" : event.changePct < 0 ? "neg" : "neutral"}`}>
                    {event.changePct >= 0 ? "+" : ""}
                    {event.changePct.toFixed(2)}%
                  </td>
                  <td className="is-num">{event.count}</td>
                  <td className="hl-col-actions">
                    <IconButton
                      size="sm"
                      className="ex-star"
                      label={listed ? "Remove from the open list" : "Add to the open list"}
                      pressed={listed}
                      icon={<Icons.star size={15} filled={listed} />}
                      onClick={(clickEvent) => {
                        clickEvent.stopPropagation();
                        toggleShortlist(event.symbol);
                      }}
                    />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </DataTable>
      )}
    </section>
  );
}
