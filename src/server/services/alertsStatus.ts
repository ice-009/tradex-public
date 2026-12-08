import "server-only";

import type { AlertsJobStatus } from "@/contracts/api";
import type { FiredAlert } from "@/core/alerts/evaluate";
import { hubConfig } from "@/server/providers/hub";

// The alerts job's state (services/alertsJob.ts), kept apart so the alerts
// service can report it without importing the job.

/** How often the job checks (ALERTS_TICK_MS, default 30 s, at least 1 s). */
export const ALERTS_TICK_MS = Math.max(1_000, Number(process.env.ALERTS_TICK_MS) || 30_000);

export interface AlertsJobState {
  timer: ReturnType<typeof setInterval> | null;
  running: Promise<FiredAlert[]> | null;
  lastCheckAt: number | null;
  /** Why alerts aren't checked right now (null while they are). */
  reason: string | null;
  checking: boolean;
  /** Why the job didn't start. */
  startReason: string | null;
}

const globalForAlerts = globalThis as unknown as { tradexAlertsJob?: AlertsJobState };
export const alertsJobState: AlertsJobState = (globalForAlerts.tradexAlertsJob ??= { timer: null, running: null, lastCheckAt: null, reason: null, checking: false, startReason: null });

export function alertsDisabledReason(): string | null {
  if (process.env.ALERTS?.trim().toLowerCase() === "off") return "Server alerts are switched off (ALERTS=off).";
  if (!hubConfig()) return "No Market Data Hub is configured (HUB_URL / HUB_KEY), so there are no quotes to check.";
  return null;
}

/** For the alerts panel: is the job running, and checking now? */
export function alertsJobStatus(): AlertsJobStatus {
  const job = alertsJobState;
  return {
    running: Boolean(job.timer),
    checking: Boolean(job.timer) && job.checking,
    reason: job.timer ? job.reason : (job.startReason ?? alertsDisabledReason() ?? "Starting…"),
    lastCheckAt: job.lastCheckAt,
    everyMs: ALERTS_TICK_MS,
  };
}
