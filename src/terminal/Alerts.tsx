"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import type { AlertCreateRequest, AlertEventDto, AlertRuleDto, AlertsJobStatus } from "@/contracts/api";
import { formatPrice } from "@/core/format";
import { roundToTick } from "@/core/market/ticks";
import { clearAlertHistory, createAlert, createAlerts, deleteAlert, onAlertsFired, rearmAlert, useAlerts } from "@/client/alertsFeed";
import { api } from "@/client/api";
import { fetchQuotes } from "@/client/marketData";
import { AlertSettingsPanel } from "./AlertSettings";
import { clearLegacyAlerts, getState, updateActiveCell, useTerminal } from "./store";
import { SymbolLogo } from "./Watchlist";
import { Button, Disclosure, EmptyState, IconButton, InfoTip, Pill, Segmented } from "./kit";
import { Icons } from "./icons";

// Alerts (issue #35) are kept and checked on the server (services/alertsJob.ts):
// price levels, % moves, today's sealed buy-stop ideas and your open trades'
// stops and targets, during market hours, from the Market Data Hub's quotes —
// with the terminal closed too. This is their client: create, list, delete,
// re-arm and the history, through src/client/alertsFeed.ts. An alert that
// fires while the terminal is open shows a toast, plays a short tone and —
// where the browser allows it — a system notification. Telegram and web push
// (AlertSettings.tsx) reach you when it's closed. On iPad, system
// notifications need the terminal added to the Home Screen (iPadOS 16.4+).

const POLL_MS = 30_000;
/** Above this many at once, the rest are summed up in one toast. */
const MAX_TOASTS = 3;

// ------------------------------------------------------------------ notification helpers

let audio: AudioContext | null = null;

/** Call from a tap/click so iOS lets us play sound later. */
export function unlockAlertSound() {
  try {
    audio ??= new (window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext)();
    if (audio.state === "suspended") void audio.resume();
  } catch {
    audio = null;
  }
}

function chime() {
  if (!audio) return;
  const now = audio.currentTime;
  for (const [i, freq] of [880, 1320].entries()) {
    const osc = audio.createOscillator();
    const gain = audio.createGain();
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(0.0001, now + i * 0.16);
    gain.gain.exponentialRampToValueAtTime(0.18, now + i * 0.16 + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + i * 0.16 + 0.15);
    osc.connect(gain).connect(audio.destination);
    osc.start(now + i * 0.16);
    osc.stop(now + i * 0.16 + 0.16);
  }
}

/** Ask for notification permission (must run inside a click). Safe where Notification doesn't exist. */
export function requestAlertPermission() {
  unlockAlertSound();
  try {
    if (typeof Notification !== "undefined" && Notification.permission === "default") void Notification.requestPermission();
  } catch {
    // unsupported (e.g. iPad Safari outside a Home Screen app)
  }
}

// Toast queue (module-level so the watchers can push without React plumbing).
interface Toast {
  id: string;
  /** Charted on click (unless `href`). */
  symbol: string;
  title: string;
  detail: string;
  /** Accent: a price crossing up or down, a screener setup, or a data-quality problem or note. */
  tone: "above" | "below" | "setup" | "problem" | "note";
  /** Open this page on click instead of charting `symbol` (e.g. /health). */
  href?: string;
}
let toasts: Toast[] = [];
const toastListeners = new Set<() => void>();
const pushToast = (toast: Toast) => {
  toasts = [toast, ...toasts].slice(0, 4);
  toastListeners.forEach((listener) => listener());
};
const dismissToast = (id: string) => {
  toasts = toasts.filter((toast) => toast.id !== id);
  toastListeners.forEach((listener) => listener());
};

/** Toast + tone + (where allowed) a system notification. `tag` collapses repeats of one notification. */
export function notifyUser(message: Omit<Toast, "id"> & { notification: string; tag: string }) {
  const { notification, tag, ...toast } = message;
  pushToast({ id: `${tag}-${Date.now()}`, ...toast });
  chime();
  try {
    if (typeof Notification !== "undefined" && Notification.permission === "granted") {
      new Notification(notification, { body: toast.detail, tag });
    }
  } catch {
    // notifications unavailable
  }
}

// ------------------------------------------------------------------ watcher + toasts (mount once)

function toastFor(event: AlertEventDto) {
  notifyUser({
    symbol: event.symbol,
    href: event.kind === "brief" ? "/brief" : undefined,
    title: event.title,
    detail: event.detail,
    tone: event.tone,
    notification: event.title,
    tag: event.id,
  });
}

/** Send alerts the browser kept before they moved to the server (once), then forget them. */
async function moveLegacyAlerts() {
  const legacy = getState().alerts.filter((alert) => !alert.triggeredAt);
  if (!legacy.length) {
    if (getState().alerts.length) clearLegacyAlerts();
    return;
  }
  const requests: AlertCreateRequest[] = legacy.slice(0, 50).map((alert) => ({ kind: "price", symbol: alert.symbol, level: alert.price, direction: alert.direction, label: alert.label }));
  try {
    await createAlerts(requests);
    clearLegacyAlerts();
  } catch {
    // signed out or offline: try again on the next load
  }
}

/** Keep the server's copy of the watchlist (for the morning brief's results) in step, a few seconds after a change. */
function useWatchlistSync() {
  const lists = useTerminal((state) => state.lists);
  const key = useMemo(() => [...new Set(lists.flatMap((list) => list.symbols))].sort().join(","), [lists]);
  useEffect(() => {
    const timer = setTimeout(() => void api.updateAlertSettings({ watchlist: key ? key.split(",") : [] }).catch(() => undefined), 3_000);
    return () => clearTimeout(timer);
  }, [key]);
}

/** Shows server alerts as they fire. Mount once in the workspace. */
export function AlertWatcher() {
  useWatchlistSync();
  useEffect(() => {
    void moveLegacyAlerts();
    return onAlertsFired((events) => {
      for (const event of events.slice(0, MAX_TOASTS)) toastFor(event);
      const rest = events.slice(MAX_TOASTS);
      if (rest.length) {
        notifyUser({
          symbol: rest[0].symbol,
          title: `+${rest.length} more alert${rest.length === 1 ? "" : "s"}`,
          detail: rest.map((event) => event.title).join("; "),
          tone: "note",
          notification: `+${rest.length} more alerts`,
          tag: "alerts-more",
        });
      }
    });
  }, []);

  return <AlertToasts />;
}

function AlertToasts() {
  const list = useSyncExternalStore(
    (listener) => {
      toastListeners.add(listener);
      return () => {
        toastListeners.delete(listener);
      };
    },
    () => toasts,
    () => toasts,
  );
  if (!list.length) return null;
  return (
    <div className="tx-alert-toasts" role="status" aria-live="assertive">
      {list.map((toast) => (
        <div key={toast.id} className={`tx-alert-toast is-${toast.tone}`}>
          <Icons.bell size={16} />
          <button
            type="button"
            className="tx-alert-toast-body"
            onClick={() => {
              dismissToast(toast.id);
              if (toast.href) window.location.assign(toast.href);
              else updateActiveCell({ symbol: toast.symbol });
            }}
          >
            <strong>{toast.title}</strong>

          </button>
          <InfoTip label="Notification details">{toast.detail}</InfoTip>
          <IconButton label="Dismiss" icon={<Icons.x size={14} />} onClick={() => dismissToast(toast.id)} />
        </div>
      ))}
    </div>
  );
}

// ------------------------------------------------------------------ plan → alerts

/** One tap: server alerts for a plan's breakout (if it's a buy-stop), stop and target. Resolves to how many were added (0: already set). */
export async function addPlanAlerts(symbol: string, plan: { entry: number; stop: number; target: number | null }, close: number, setupName: string): Promise<number> {
  requestAlertPermission();
  const alerts: AlertCreateRequest[] = [];
  if (plan.entry > close * 1.0005) alerts.push({ kind: "price", symbol, level: roundToTick(plan.entry, "up"), direction: "above", label: `Breakout — ${setupName} buy-stop`, tag: "entry" });
  const stop = roundToTick(plan.stop, "down");
  alerts.push({ kind: "price", symbol, level: stop, direction: stop >= close ? "above" : "below", label: `Stop — ${setupName}`, tag: "stop" });
  if (plan.target !== null) {
    const target = roundToTick(plan.target);
    alerts.push({ kind: "price", symbol, level: target, direction: target >= close ? "above" : "below", label: `Target — ${setupName}`, tag: "target" });
  }
  try {
    return await createAlerts(alerts);
  } catch {
    return 0;
  }
}

// ------------------------------------------------------------------ side panel

const when = (at: number) => new Date(at).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const MOVE_WORDS = { up: "up", down: "down", either: "either way" } as const;

export function AlertsPanel() {
  const rules = useAlerts((state) => state.rules);
  const events = useAlerts((state) => state.events);
  const job = useAlerts((state) => state.job);
  const loaded = useAlerts((state) => state.loaded);
  const loadError = useAlerts((state) => state.error);
  const activeSymbol = useTerminal((state) => state.cells[state.activeCell].symbol);
  const [kind, setKind] = useState<"price" | "move">("price");
  const [value, setValue] = useState("");
  const [moveDirection, setMoveDirection] = useState<"up" | "down" | "either">("either");
  const [formError, setFormError] = useState<string | null>(null);
  const [showSettings, setShowSettings] = useState(false);
  const [lastPrice, setLastPrice] = useState<Record<string, number>>({});
  const armed = useMemo(() => rules.filter((rule) => rule.kind === "move" || rule.triggeredAt === null), [rules]);
  const fired = useMemo(() => rules.filter((rule) => rule.kind === "price" && rule.triggeredAt !== null), [rules]);
  const symbolsKey = useMemo(() => [...new Set([...rules.map((rule) => rule.symbol), activeSymbol])].sort().join(","), [rules, activeSymbol]);

  // Current prices for "how far away" and for setting a new alert's direction.
  useEffect(() => {
    let cancelled = false;
    const load = () =>
      fetchQuotes(symbolsKey.split(",")).then((quotes) => {
        if (!cancelled) setLastPrice(Object.fromEntries(quotes.map((quote) => [quote.symbol, quote.ltp])));
      });
    void load();
    const timer = setInterval(load, POLL_MS);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [symbolsKey]);

  const current = lastPrice[activeSymbol];
  const submit = async () => {
    const level = Number(value.replace(/[^\d.]/g, ""));
    if (!(level > 0) || (kind === "price" && !current)) return;
    requestAlertPermission();
    const request: AlertCreateRequest =
      kind === "price"
        ? { kind, symbol: activeSymbol, level: roundToTick(level), direction: level >= current ? "above" : "below", label: `${activeSymbol} ${level >= current ? "above" : "below"} ${formatPrice(level)}` }
        : { kind, symbol: activeSymbol, level, direction: moveDirection, label: `${activeSymbol} ${MOVE_WORDS[moveDirection]} ${level}% on the day` };
    try {
      await createAlert(request);
      setValue("");
      setFormError(null);
    } catch (error) {
      setFormError((error as Error).message);
    }
  };

  return (
    <>
      <form
        className="tx-side-sub tx-alert-form"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <div className="tx-alert-new">
          <span>
            <strong>{activeSymbol}</strong>
            {current ? <span className="tx-dim"> · now {formatPrice(current)}</span> : null}
          </span>
          <Segmented label="Alert type" options={[{ value: "price", label: "Price" }, { value: "move", label: "% move" }]} value={kind} onChange={setKind} size="sm" />
          {kind === "move" && <Segmented label="Move direction" options={[{ value: "up", label: "Up" }, { value: "down", label: "Down" }, { value: "either", label: "Either" }]} value={moveDirection} onChange={setMoveDirection} size="sm" />}
          <span className="tx-alert-input">
            <input
              className="tx-input"
              inputMode="decimal"
              placeholder={kind === "price" ? "Price" : "% from the previous close"}
              aria-label={kind === "price" ? "Alert price" : "Alert move in %"}
              value={value}
              onChange={(event) => setValue(event.target.value)}
            />
            <Button type="submit" variant="primary" size="sm" disabled={!value || (kind === "price" && !current)}>
              <Icons.bell size={14} /> Add
            </Button>
          </span>
        </div>
        {formError && <span className="tx-alert-error">{formError}</span>}
        <InfoTip label="How alerts work">{kind === "price" ? "Above price: cross up; below: cross down. Fires once until re-armed." : "Fires once per session at the daily move threshold."} Checked on the server during market hours, with the terminal closed too.</InfoTip>
        <JobLine job={job} />
        <span className="tx-alert-links">
          <button type="button" className="tx-scr-clear" aria-label="Delivery: Telegram, push, plan alerts" aria-expanded={showSettings} onClick={() => setShowSettings(!showSettings)}>
            <Icons.gear size={13} /> Delivery
          </button>
          <Link href="/brief" className="tx-scr-clear">
            Today&rsquo;s brief
          </Link>
        </span>
      </form>
      {showSettings && <AlertSettingsPanel />}
      <div className="tx-wl-list" aria-label="Alerts">
        {!loaded && <EmptyState kind={loadError ? "error" : "loading"} title={loadError ? "Could not load alerts" : "Loading your alerts"} action={loadError ? <InfoTip label="Alert load error">{loadError}</InfoTip> : undefined} />}
        {loaded && !rules.length && !events.length && (
          <EmptyState title="No price alerts yet" />
        )}
        {armed.length > 0 && <div className="tx-cal-date">Armed · {armed.length}</div>}
        {armed.map((rule) => (
          <RuleRow key={rule.id} rule={rule} last={lastPrice[rule.symbol]} />
        ))}
        {fired.length > 0 && <div className="tx-cal-date is-past">Fired, not re-armed · {fired.length}</div>}
        {fired.map((rule) => (
          <RuleRow key={rule.id} rule={rule} last={lastPrice[rule.symbol]} />
        ))}
        {events.length > 0 && (
          <div className="tx-cal-date is-past">
            History · {events.length}
            <button type="button" className="tx-scr-clear" onClick={() => void clearAlertHistory()}>
              Clear
            </button>
          </div>
        )}
        <div className="tx-alert-history" aria-label="Alert history">
          {events.map((event) => (
            <EventRow key={event.id} event={event} />
          ))}
        </div>
      </div>
    </>
  );
}

function JobLine({ job }: { job: AlertsJobStatus | null }) {
  if (!job) return null;
  const text = !job.running
    ? `Server alerts are off: ${job.reason ?? "not started"}`
    : job.checking
      ? `Checking every ${Math.round(job.everyMs / 1000)} s${job.lastCheckAt ? ` · last ${new Date(job.lastCheckAt).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", second: "2-digit" })}` : ""}`
      : `Waiting: ${job.reason ?? "outside market hours"}`;
  return <span className={`tx-alert-job ${job.running ? (job.checking ? "is-on" : "") : "is-off"}`}><Pill tone={!job.running ? "warn" : job.checking ? "pos" : "neutral"}>{!job.running ? "Alerts off" : job.checking ? `Checking every ${Math.round(job.everyMs / 1000)} s` : "Market closed"}</Pill> <InfoTip label="Alert server status">{text}</InfoTip></span>;
}

function RuleRow({ rule, last }: { rule: AlertRuleDto; last?: number }) {
  const fired = rule.kind === "price" && rule.triggeredAt !== null;
  const distance = rule.kind === "price" && last ? ((rule.level - last) / last) * 100 : null;
  const scaleLow = last ? Math.min(last, rule.level) * 0.99 : 0;
  const scaleHigh = last ? Math.max(last, rule.level) * 1.01 : 1;
  const scaleAt = (price: number) => 100 * (price - scaleLow) / (scaleHigh - scaleLow || 1);
  const up = rule.direction === "above" || rule.direction === "up";
  const arrow = rule.direction === "either" ? "±" : up ? "↑" : "↓";
  return (
    <div className={`tx-alert-row ${fired ? "is-fired" : ""}`} role="button" tabIndex={0} onKeyDown={(event) => { if (event.target === event.currentTarget && (event.key === "Enter" || event.key === " ")) { event.preventDefault(); updateActiveCell({ symbol: rule.symbol }); } }} onClick={() => updateActiveCell({ symbol: rule.symbol })}>
      <SymbolLogo symbol={rule.symbol} />
      <span className="tx-alert-main">
        <strong>
          {rule.symbol} <span className={rule.direction === "either" ? "" : up ? "is-up" : "is-down"}>{arrow}</span> {rule.kind === "move" ? `${rule.level}%` : formatPrice(rule.level)}
        </strong>
        <span className="tx-alert-label" title={rule.label}>{rule.label}</span>
        {distance !== null && <div className="side-alert-scale" role="img" aria-label={`${rule.symbol}: last ${formatPrice(last!)}, alert ${formatPrice(rule.level)}, ${distance.toFixed(1)}% away`}>
          <span className="side-alert-track"><i title={`Last ${formatPrice(last!)}`} className="side-alert-now" style={{ left: `${scaleAt(last!)}%` }} /><i title={`Alert ${formatPrice(rule.level)}`} className={up ? "is-up" : "is-down"} style={{ left: `${scaleAt(rule.level)}%` }} /></span>
          <span>{distance >= 0 ? "+" : ""}{distance.toFixed(1)}%</span>
        </div>}
        {rule.triggeredAt && <Pill>{when(rule.triggeredAt)}</Pill>}
      </span>
      {fired ? (
        <button
          type="button"
          className="tx-mk-star"
          title="Re-arm"
          aria-label={`Re-arm the alert on ${rule.symbol}`}
          onClick={(event) => {
            event.stopPropagation();
            void rearmAlert(rule.id, last);
          }}
        >
          <Icons.reset size={14} />
        </button>
      ) : null}
      <button
        type="button"
        className="tx-mk-star"
        title="Delete alert"
        aria-label={`Delete the alert on ${rule.symbol}`}
        onClick={(event) => {
          event.stopPropagation();
          void deleteAlert(rule.id);
        }}
      >
        <Icons.x size={14} />
      </button>
    </div>
  );
}

const DELIVERY_WORDS: Record<string, string> = { telegram: "Telegram", push: "Push" };

function EventRow({ event }: { event: AlertEventDto }) {
  const router = useRouter();
  const channels = Object.entries(event.delivery ?? {}).filter(([, status]) => status !== "off");
  const open = () => (event.kind === "brief" ? router.push("/brief") : updateActiveCell({ symbol: event.symbol }));
  return (
    <div className={`tx-alert-row tx-alert-event is-${event.tone}`} role="button" tabIndex={0} onKeyDown={(event) => { if (event.target === event.currentTarget && (event.key === "Enter" || event.key === " ")) { event.preventDefault(); open(); } }} onClick={open}>
      <span className="tx-alert-main">
        <strong>{event.title}</strong>
        <span className="tx-alert-label">
          {when(event.firedAt)}
        </span>
        <Disclosure summary="Details">{event.detail}</Disclosure>
        {channels.length > 0 && (
          <span className="tx-alert-label">
            {channels.map(([channel, status]) => `${DELIVERY_WORDS[channel] ?? channel}: ${status}`).join(" · ")}
          </span>
        )}
      </span>
    </div>
  );
}
