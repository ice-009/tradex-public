import { useEffect, useSyncExternalStore } from "react";
import type { StressPathsResponse } from "@/contracts/api";
import { api } from "@/client/api";

// The crash paths for the stress test (issue #41), from /api/plan/stress. Past
// windows never change, so an answer is kept per set of stocks for the session;
// a set still being read from the hub is polled until it is ready.

const SYNCING_POLL_MS = 2_000;
const ERROR_RETRY_MS = 60_000;
const MAX_KEPT = 8;

const entries = new Map<string, { data: StressPathsResponse | null; loading: boolean }>();
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((listener) => listener());

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

async function load(key: string, symbols: string[]) {
  const entry = entries.get(key);
  if (entry?.loading) return;
  entries.set(key, { data: entry?.data ?? null, loading: true });
  let data: StressPathsResponse;
  try {
    data = await api.stressPaths(symbols);
  } catch (error) {
    data = { status: "error", error: (error as Error).message };
  }
  entries.set(key, { data, loading: false });
  while (entries.size > MAX_KEPT) entries.delete(entries.keys().next().value!);
  notify();
}

/** The crash paths of `symbols` (null before the first answer or with no symbols). */
export function useStressPaths(symbols: readonly string[], enabled = true): StressPathsResponse | null {
  const key = enabled ? [...new Set(symbols)].sort().join(",") : "";
  useEffect(() => {
    if (!key) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let cancelled = false;
    const tick = async () => {
      const status = entries.get(key)?.data?.status;
      if (status === "ready") return;
      await load(key, key.split(","));
      if (cancelled) return;
      const next = entries.get(key)?.data?.status;
      if (next !== "ready") timer = setTimeout(tick, next === "syncing" ? SYNCING_POLL_MS : ERROR_RETRY_MS);
    };
    void tick();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [key]);
  return useSyncExternalStore(
    subscribe,
    () => (key ? (entries.get(key)?.data ?? null) : null),
    () => null,
  );
}
