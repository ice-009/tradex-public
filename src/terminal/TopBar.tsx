"use client";

import { useEffect, useState } from "react";
import { signOut, useSession } from "next-auth/react";
import { CHART_TYPES } from "@/chart/types";
import { FAVORITE_INTERVALS, INTERVALS, INTERVAL_META } from "@/core/market/intervals";
import { liveHub, type LiveStatus } from "@/client/marketData";
import { useApiUsage } from "@/client/usageFeed";
import type { ApiUsageResponse } from "@/contracts/api";
import { END_OF_DAY_INTRADAY_HINT, END_OF_DAY_LABEL, END_OF_DAY_STATUS_HINT } from "./endOfDay";
import { MarketDataDialog } from "./MarketDataDialog";
import { LAYOUTS, setLayout, updateActiveCell, useTerminal } from "./store";
import { Icons, LayoutIcon } from "./icons";
import { LayoutsMenu, type LayoutDialogState } from "./LayoutsMenu";
import { Dropdown, useTerminalUI } from "./ui";
import { TimeMachinePicker } from "./TimeMachine";
import { ThemeMenu } from "./ThemeMenu";
import { useTimeMachine } from "@/client/timeMachine";

const STATUS_LABEL: Record<LiveStatus, string> = {
  idle: "Idle",
  connecting: "Connecting",
  live: "Live",
  delayed: "Delayed",
  offline: "Feed offline",
};

export function TopBar({ onLayoutDialog }: { onLayoutDialog: (dialog: LayoutDialogState) => void }) {
  const cell = useTerminal((state) => state.cells[state.activeCell]);
  const layout = useTerminal((state) => state.layout);
  const ui = useTerminalUI();
  const { data: session } = useSession();
  const [status, setStatus] = useState<LiveStatus>(liveHub.status);
  const usage = useApiUsage();
  const pastDay = useTimeMachine((state) => state.info?.label ?? state.asOf);

  useEffect(() => liveHub.onStatus(setStatus), []);

  // The hub has no broker: intraday intervals are off (with the reason in their tooltip).
  const endOfDay = usage?.hub.endOfDay ?? false;
  const off = (value: (typeof INTERVALS)[number]["value"]) => endOfDay && INTERVAL_META[value].intraday;
  const moreIntervals = INTERVALS.filter((meta) => !FAVORITE_INTERVALS.includes(meta.value));
  const intervalIsMore = !FAVORITE_INTERVALS.includes(cell.interval);

  return (
    <header className="tx-topbar">
      <div className="tx-brand" title="Tradex">
        TX
      </div>

      <button type="button" className="tx-tb-btn tx-symbol-btn" onClick={() => ui.openSearch()} title="Change symbol">
        <Icons.search size={15} />
        <span>{cell.symbol}</span>
      </button>

      <span className="tx-tb-sep" />

      <div className="tx-tb-group">
        {/* Scrolls on its own on phones; the menus stay outside it so they aren't clipped. */}
        <div className="tx-tb-intervals">
          {FAVORITE_INTERVALS.map((value) => (
            <button
              type="button"
              key={value}
              className={`tx-tb-btn tx-interval ${cell.interval === value ? "is-active" : ""}`}
              title={off(value) ? `${INTERVAL_META[value].title}: ${END_OF_DAY_INTRADAY_HINT}` : INTERVAL_META[value].title}
              disabled={off(value)}
              onClick={() => updateActiveCell({ interval: value })}
            >
              {INTERVAL_META[value].label}
            </button>
          ))}
        </div>
        <Dropdown
          title="More intervals"
          className={intervalIsMore ? "is-active" : ""}
          trigger={
            <>
              {intervalIsMore ? INTERVAL_META[cell.interval].label : ""}
              <Icons.chevronDown size={14} />
            </>
          }
        >
          {(close) =>
            moreIntervals.map((meta) => (
              <button
                type="button"
                key={meta.value}
                className={`tx-menu-item ${cell.interval === meta.value ? "is-active" : ""}`}
                disabled={off(meta.value)}
                title={off(meta.value) ? END_OF_DAY_INTRADAY_HINT : undefined}
                onClick={() => {
                  updateActiveCell({ interval: meta.value });
                  close();
                }}
              >
                {meta.title}
              </button>
            ))
          }
        </Dropdown>
      </div>

      {/* Phones: the toolbar wraps here into a second row (globals.css, "Phones"). */}
      <span className="tx-tb-break" aria-hidden />
      <span className="tx-tb-sep" />

      <Dropdown
        title="Chart type"
        trigger={
          <>
            <Icons.candles size={17} />
            <Icons.chevronDown size={13} />
          </>
        }
      >
        {(close) => (
          <>
            {CHART_TYPES.map((type) => (
              <button
                type="button"
                key={type.value}
                className={`tx-menu-item ${cell.chartType === type.value ? "is-active" : ""}`}
                onClick={() => {
                  updateActiveCell({ chartType: type.value });
                  close();
                }}
              >
                <span className="tx-check">{cell.chartType === type.value && <Icons.check size={14} />}</span>
                {type.label}
              </button>
            ))}
            <div className="tx-menu-sep" />
            <button type="button" className="tx-menu-item" onClick={() => updateActiveCell({ showVolume: !cell.showVolume })}>
              <span className="tx-check">{cell.showVolume && <Icons.check size={14} />}</span>Volume
            </button>
            <button
              type="button"
              className="tx-menu-item"
              onClick={() => updateActiveCell({ scaleMode: cell.scaleMode === "log" ? "linear" : "log" })}
            >
              <span className="tx-check">{cell.scaleMode === "log" && <Icons.check size={14} />}</span>Log scale
            </button>
          </>
        )}
      </Dropdown>

      <button type="button" className="tx-tb-btn" onClick={() => ui.openIndicators()} title="Indicators (/)">
        <Icons.indicators size={17} />
        <span>Indicators</span>
      </button>

      <span className="tx-tb-sep" />

      <Dropdown title="Layout" trigger={<LayoutIcon layout={layout} />}>
        {(close) =>
          LAYOUTS.map((entry) => (
            <button
              type="button"
              key={entry.id}
              className={`tx-menu-item ${layout === entry.id ? "is-active" : ""}`}
              onClick={() => {
                setLayout(entry.id);
                close();
              }}
            >
              <LayoutIcon layout={entry.id} />
              {entry.label}
            </button>
          ))
        }
      </Dropdown>

      <LayoutsMenu onDialog={onLayoutDialog} />

      <span className="tx-tb-spacer" />

      <TimeMachinePicker />

      <ApiUsageMeter usage={usage} />

      {pastDay ? (
        <span className="tx-status tx-status-past" title={`Time Machine: the terminal as of ${pastDay}'s close. No live prices.`}>
          <span className="tx-status-dot" />
          Time Machine
        </span>
      ) : (
        <span
          className={`tx-status tx-status-${endOfDay ? "eod" : status}`}
          title={[
            endOfDay ? `${END_OF_DAY_LABEL}. ${END_OF_DAY_STATUS_HINT}` : status === "delayed" ? "No live stream from the hub: prices are polled every ~15 s" : "Market data feed",
            usage ? hubSummary(usage.hub) : "",
          ]
            .filter(Boolean)
            .join("\n")}
        >
          <span className="tx-status-dot" />
          {endOfDay ? "End-of-day" : STATUS_LABEL[status]}
        </span>
      )}

      <ThemeMenu />

      <Dropdown
        title="Account"
        align="right"
        trigger={<span className="tx-avatar">{(session?.user?.email ?? "?").slice(0, 1).toUpperCase()}</span>}
      >
        {() => (
          <>
            <div className="tx-menu-note">{session?.user?.email}</div>
            <button type="button" className="tx-menu-item" onClick={() => signOut({ callbackUrl: "/auth/signin" })}>
              <Icons.logout size={15} />
              Sign out
            </button>
          </>
        )}
      </Dropdown>
    </header>
  );
}

const compact = (value: number) => (value >= 10_000 ? `${Math.round(value / 1000)}k` : value >= 1000 ? `${(value / 1000).toFixed(1)}k` : String(value));

/** "Connected via Market Data Hub" and the hub's health, for tooltips. */
function hubSummary(hub: ApiUsageResponse["hub"]): string {
  if (!hub.configured) return "No Market Data Hub configured (HUB_URL, HUB_KEY): sample data only";
  if (!hub.reachable) return `Market Data Hub at ${hub.url} unreachable${hub.error ? `: ${hub.error}` : ""}`;
  if (hub.endOfDay) return `${END_OF_DAY_LABEL}: Market Data Hub at ${hub.url}${hub.version ? `, v${hub.version}` : ""}${hub.healthy === false ? ` · ${hub.problems.length} problem${hub.problems.length === 1 ? "" : "s"}` : ""}`;
  const broker = hub.brokerConnected === null ? "" : hub.brokerConnected ? " · its broker is connected" : " · its broker is NOT connected";
  const feed = hub.feed ? ` · live feed ${hub.feed}` : "";
  const health = hub.healthy === false ? ` · ${hub.problems.length} problem${hub.problems.length === 1 ? "" : "s"}` : "";
  return `Connected via Market Data Hub (${hub.url}${hub.version ? `, v${hub.version}` : ""})${broker}${feed}${health}${hub.streamOpen ? " · price stream open" : ""}`;
}

/** The hub's broker calls today against its daily cap; amber past 70 %, red past 90 %, after a 429, or when the hub is down. */
function ApiUsageMeter({ usage }: { usage: ApiUsageResponse | null }) {
  const [open, setOpen] = useState(false);
  if (!usage) return null;
  const share = usage.dayCap ? usage.usedToday / usage.dayCap : 0;
  const hubDown = !usage.hub.reachable || (usage.hub.brokerConnected === false && !usage.hub.endOfDay) || usage.hub.healthy === false;
  const tone = usage.strikes > 0 || share >= 0.9 || hubDown ? "is-bad" : share >= 0.7 ? "is-warn" : "";
  const title = [
    hubSummary(usage.hub),
    usage.hub.reachable && !usage.hub.endOfDay
      ? [
          `The hub's broker (${usage.plan === "prime" ? "Prime" : "Standard"} plan) · data API calls today: ${usage.usedToday.toLocaleString("en-IN")} of ${usage.dayCap.toLocaleString("en-IN")} (limit ${usage.limits.perDay.toLocaleString("en-IN")})`,
          `Last minute: ${usage.usedThisMinute} of ${usage.minuteCap} (limit ${usage.limits.perMinute})`,
          `Charts & searches ${usage.byPriority.user} · watchlist & alerts ${usage.byPriority.refresh} · scans ${usage.byPriority.background}`,
          usage.strikes ? `Rate-limited ${usage.strikes}× today${usage.coolingDown ? " — paused for a minute" : ""}` : "No rate-limit hits today",
        ].join("\n")
      : "",
    "Tradex makes no broker or NSE requests itself: the hub does, for every app connected to it",
    "Click for the hub's health and data freshness",
  ]
    .filter(Boolean)
    .join("\n");
  return (
    <>
      <button type="button" className={`tx-api-meter ${tone}`} title={title} onClick={() => setOpen(true)}>
        <span className="tx-api-meter-bar" aria-hidden>
          <i style={{ width: `${Math.min(100, share * 100)}%` }} />
        </span>
        {!usage.hub.configured ? "No hub" : usage.hub.endOfDay ? "Hub · EOD" : `Hub ${compact(usage.usedToday)}/${compact(usage.dayCap)}`}
      </button>
      {open && <MarketDataDialog onClose={() => setOpen(false)} />}
    </>
  );
}
