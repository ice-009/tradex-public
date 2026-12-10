"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { signOut, useSession } from "next-auth/react";
import { CHART_TYPES } from "@/chart/types";
import { FAVORITE_INTERVALS, INTERVALS, INTERVAL_META } from "@/core/market/intervals";
import { liveHub, type LiveStatus } from "@/client/marketData";
import { useApiUsage } from "@/client/usageFeed";
import type { ApiUsageResponse } from "@/contracts/api";
import { AskAiButton } from "./AiChat";
import { END_OF_DAY_INTRADAY_HINT, END_OF_DAY_LABEL, END_OF_DAY_STATUS_HINT } from "./endOfDay";
import { MarketDataDialog } from "./MarketDataDialog";
import { LAYOUTS, setLayout, updateActiveCell, useTerminal } from "./store";
import { Icons, LayoutIcon } from "./icons";
import { LayoutsMenu, type LayoutDialogState } from "./LayoutsMenu";
import { Dropdown, useTerminalUI } from "./ui";
import { ReplayPill } from "./ReplayPill";
import { hubState } from "./shellModel";
import { ThemeMenu } from "./ThemeMenu";

// The top bar (#146): the symbol and interval, then the chart controls as one
// group, then the app controls as another: the command palette (⌘K), ✦ Ask AI
// (#165, only with an API key), the Live /
// Replay pill (the feed's state, and the Time Machine's entry), the hub's status
// dot, the theme and the account menu.

const noSubscribe = () => () => {};

export function TopBar({ onLayoutDialog }: { onLayoutDialog: (dialog: LayoutDialogState) => void }) {
  const cell = useTerminal((state) => state.cells[state.activeCell]);
  const layout = useTerminal((state) => state.layout);
  const ui = useTerminalUI();
  const { data: session } = useSession();
  const [status, setStatus] = useState<LiveStatus>(liveHub.status);
  const usage = useApiUsage();
  // "⌘" on Apple devices, "Ctrl " elsewhere (the server and first paint say ⌘).
  const modKey = useSyncExternalStore(noSubscribe, () => (/Mac|iPhone|iPad/.test(navigator.platform) ? "⌘" : "Ctrl "), () => "⌘");

  useEffect(() => liveHub.onStatus(setStatus), []);

  // The hub has no broker: intraday intervals are off (with the reason in their tooltip).
  const endOfDay = usage?.hub.endOfDay ?? false;
  const off = (value: (typeof INTERVALS)[number]["value"]) => endOfDay && INTERVAL_META[value].intraday;
  const moreIntervals = INTERVALS.filter((meta) => !FAVORITE_INTERVALS.includes(meta.value));
  const intervalIsMore = !FAVORITE_INTERVALS.includes(cell.interval);
  const statusTitle = [
    endOfDay ? `${END_OF_DAY_LABEL}. ${END_OF_DAY_STATUS_HINT}` : status === "delayed" ? "No live stream from the hub: prices are polled every ~15 s" : "Market data feed",
    usage ? hubSummary(usage.hub) : "",
  ]
    .filter(Boolean)
    .join("\n");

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

      {/* Chart controls: what the active chart draws and how the charts are laid out. */}
      <div className="tx-tb-tools" role="group" aria-label="Chart">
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
      </div>

      <span className="tx-tb-spacer" />

      {/* App controls: commands, live or replay, market data, theme, account. */}
      <div className="tx-tb-app" role="group" aria-label="App">
        <button type="button" className="tx-tb-btn tx-cmdk" onClick={() => ui.openPalette()} title={`Command palette (${modKey}K)`} aria-label="Command palette" aria-keyshortcuts="Meta+K Control+K">
          <Icons.search size={14} />
          <span>Search</span>
          <kbd>{modKey}K</kbd>
        </button>

        <AskAiButton />

        <ReplayPill status={status} endOfDay={endOfDay} statusTitle={statusTitle} />

        <HubDot usage={usage} />

        <ThemeMenu />

        <Dropdown
          title="Account"
          align="right"
          trigger={<span className="tx-avatar">{(session?.user?.email ?? "?").slice(0, 1).toUpperCase()}</span>}
        >
          {() => (
            <>
              <div className="tx-menu-note">{session?.user?.email}</div>
              <a className="tx-menu-item" href="/brief">
                <Icons.calendar size={15} />
                Today&rsquo;s brief
              </a>
              <a className="tx-menu-item" href="/health">
                <Icons.realtime size={15} />
                Health
              </a>
              <div className="tx-menu-sep" />
              <button type="button" className="tx-menu-item" onClick={() => signOut({ callbackUrl: "/auth/signin" })}>
                <Icons.logout size={15} />
                Sign out
              </button>
            </>
          )}
        </Dropdown>
      </div>
    </header>
  );
}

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

/**
 * The Market Data Hub as one dot (#146): green, amber past 70 % of the day's broker
 * budget, red when the hub is down or rate-limited. The numbers are in its tooltip;
 * a click opens the Market data panel (the full picture is on /health).
 */
function HubDot({ usage }: { usage: ApiUsageResponse | null }) {
  const [open, setOpen] = useState(false);
  const state = hubState(usage);
  const title = usage
    ? [
        hubSummary(usage.hub),
        usage.hub.reachable && !usage.hub.endOfDay
          ? [
              `The hub's broker (${usage.plan === "prime" ? "Prime" : "Standard"} plan) · data API calls today: ${usage.usedToday.toLocaleString("en-IN")} of ${usage.dayCap.toLocaleString("en-IN")} (limit ${usage.limits.perDay.toLocaleString("en-IN")})`,
              `Last minute: ${usage.usedThisMinute} of ${usage.minuteCap} (limit ${usage.limits.perMinute})`,
              `Charts & searches ${usage.byPriority.user} · watchlist & alerts ${usage.byPriority.refresh} · scans ${usage.byPriority.background}`,
              usage.strikes ? `Rate-limited ${usage.strikes}× today${usage.coolingDown ? " — paused for a minute" : ""}` : "No rate-limit hits today",
            ].join("\n")
          : "",
        "Click for the hub's health and data freshness",
      ]
        .filter(Boolean)
        .join("\n")
    : state.label;
  const share = usage?.dayCap ? Math.min(1, usage.usedToday / usage.dayCap) : 0;
  return (
    <>
      <button type="button" className={`tx-tb-btn tx-hubdot tone-${state.tone}`} title={title} aria-label={state.label} onClick={() => setOpen(true)} data-testid="hub-dot">
        <span className="tx-hubdot-ring" style={{ background: `conic-gradient(currentColor ${Math.round(share * 360)}deg, var(--surface-3) 0)` }} aria-hidden="true">
          <i />
        </span>
      </button>
      {open && <MarketDataDialog onClose={() => setOpen(false)} />}
    </>
  );
}
