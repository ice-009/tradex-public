import { useSyncExternalStore } from "react";
import type { AlertCreateRequest, AlertEventDto, AlertRuleDto, AlertsJobStatus, AlertsResponse } from "@/contracts/api";
import { api } from "@/client/api";

// Server-side alerts in the browser (issue #35). The server checks the alerts
// (services/alertsJob.ts) whether or not a browser is open; this feed only
// mirrors them: your rules, what fired (newest 100) and the job's status,
// polled every 15 s while anything shows them, and refreshed at once after a
// change. New events — ones not seen in an earlier answer — go to the
// `onFired` listeners (the terminal's toasts). Events already there on the
// first answer are history, never toasted, so a reload doesn't replay them.

const EVERY_MS = 15_000;

export interface AlertsState {
  loaded: boolean;
  rules: AlertRuleDto[];
  events: AlertEventDto[];
  job: AlertsJobStatus | null;
  /** Alerts (not briefs) that fired in the last 24 hours, as of the last answer. */
  firedLastDay: number;
  error: string | null;
}

let state: AlertsState = { loaded: false, rules: [], events: [], job: null, firedLastDay: 0, error: null };
const DAY_MS = 86_400_000;
const listeners = new Set<() => void>();
const firedListeners = new Set<(events: AlertEventDto[]) => void>();
let seen: Set<string> | null = null;
let timer: ReturnType<typeof setInterval> | null = null;
let inflight: Promise<void> | null = null;

function set(next: Partial<AlertsState>) {
  state = { ...state, ...next };
  listeners.forEach((listener) => listener());
}

function apply(answer: AlertsResponse) {
  const fresh = seen ? answer.events.filter((event) => !seen!.has(event.id)) : [];
  seen = new Set(answer.events.map((event) => event.id));
  const now = Date.now();
  const firedLastDay = answer.events.filter((event) => event.kind !== "brief" && now - event.firedAt < DAY_MS).length;
  set({ loaded: true, rules: answer.rules, events: answer.events, job: answer.job, firedLastDay, error: null });
  // Oldest first, so toasts stack in the order they fired.
  if (fresh.length) firedListeners.forEach((listener) => listener([...fresh].reverse()));
}

/** Ask the server now (joins a request already on its way). */
export function refreshAlerts(): Promise<void> {
  inflight ??= api
    .alerts()
    .then(apply)
    .catch((error: Error) => set({ error: error.message }))
    .finally(() => {
      inflight = null;
    });
  return inflight;
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  if (!timer) {
    void refreshAlerts();
    timer = setInterval(() => void refreshAlerts(), EVERY_MS);
  }
  return () => {
    listeners.delete(listener);
    if (!listeners.size && !firedListeners.size && timer) {
      clearInterval(timer);
      timer = null;
    }
  };
}

/** A slice of the alerts state (re-renders when it changes). */
export function useAlerts<T>(select: (state: AlertsState) => T): T {
  return useSyncExternalStore(
    subscribe,
    () => select(state),
    () => select(state),
  );
}

/** Called with alerts that fired since the last answer. Keeps the feed polling while subscribed. */
export function onAlertsFired(listener: (events: AlertEventDto[]) => void): () => void {
  firedListeners.add(listener);
  const unsubscribe = subscribe(() => {});
  return () => {
    firedListeners.delete(listener);
    unsubscribe();
  };
}

/** Create an alert on the server. Resolves to the rule, or throws with the server's reason. */
export async function createAlert(body: AlertCreateRequest): Promise<AlertRuleDto> {
  const rule = await api.createAlert(body);
  await refreshAlerts();
  return rule;
}

/** Create several (armed duplicates are skipped). Resolves to how many were made. */
export async function createAlerts(alerts: AlertCreateRequest[]): Promise<number> {
  if (!alerts.length) return 0;
  const { rules } = await api.createAlerts({ alerts });
  await refreshAlerts();
  return rules.length;
}

export async function deleteAlert(id: string): Promise<void> {
  set({ rules: state.rules.filter((rule) => rule.id !== id) });
  await api.deleteAlert(id).finally(() => void refreshAlerts());
}

export async function rearmAlert(id: string, currentPrice?: number): Promise<void> {
  await api.rearmAlert(id, currentPrice);
  await refreshAlerts();
}

export async function clearAlertHistory(): Promise<void> {
  await api.clearAlertHistory();
  await refreshAlerts();
}
