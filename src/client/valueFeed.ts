import { useCallback, useEffect, useSyncExternalStore } from "react";
import type { ValueCompanyResponse, ValueScreenResponse } from "@/contracts/api";
import { api } from "@/client/api";
import { useAsOfKey } from "@/client/timeMachine";

// The value screen (issue #105) from /api/value, one answer per day shown
// ("" = live; the Time Machine's day is added by api.ts). The server builds it
// once a day: the first build reads ~1,400 stocks' bars from the hub and
// answers "syncing" with its progress meanwhile, so that is polled every 2 s.
// A ready screen is re-read after half an hour; an error after a minute (the
// answer already shown stays up if a refresh fails). Only polled while the
// Value panel is open (the hook's caller).

const REFRESH_MS = 30 * 60 * 1000;
const SYNCING_POLL_MS = 2_000;
const ERROR_RETRY_MS = 60_000;
const MAX_KEPT = 4;

interface Entry {
  data: ValueScreenResponse | null;
  at: number;
  loading: boolean;
}

const entries = new Map<string, Entry>();
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((listener) => listener());

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

async function load(day: string) {
  const entry = entries.get(day) ?? { data: null, at: 0, loading: false };
  if (entry.loading) return;
  entries.set(day, { ...entry, loading: true });
  notify();
  let data: ValueScreenResponse;
  try {
    data = await api.value();
  } catch (error) {
    data = { status: "error", error: (error as Error).message };
  }
  const keep = data.status !== "ready" && entry.data?.status === "ready";
  entries.set(day, { data: keep ? entry.data : data, at: Date.now(), loading: false });
  while (entries.size > MAX_KEPT) entries.delete(entries.keys().next().value!);
  notify();
}

const delayFor = (status: ValueScreenResponse["status"] | undefined) =>
  status === "syncing" ? SYNCING_POLL_MS : status === "error" ? ERROR_RETRY_MS : REFRESH_MS;

export interface ValueFeed {
  data: ValueScreenResponse | null;
  loading: boolean;
  /** Ask again now (the error state's Retry). */
  retry: () => void;
}

const EMPTY: Entry = { data: null, at: 0, loading: true };

/** The value screen for the day the terminal shows; polls while mounted. */
export function useValueScreen(): ValueFeed {
  const day = useAsOfKey();
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    let cancelled = false;
    // On mount, ask only if the kept answer is missing or stale; after that each timer asks again.
    const tick = async (due: boolean) => {
      if (due) await load(day);
      if (cancelled) return;
      timer = setTimeout(() => void tick(true), delayFor(entries.get(day)?.data?.status));
    };
    const entry = entries.get(day);
    void tick(!entry?.data || Date.now() - entry.at >= delayFor(entry.data.status));
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [day]);
  const entry = useSyncExternalStore(
    subscribe,
    () => entries.get(day) ?? EMPTY,
    () => EMPTY,
  );
  const retry = useCallback(() => void load(day), [day]);
  return { data: entry.data, loading: entry.loading, retry };
}

// ------------------------------------------------------------------ one company's history

// The stock drawer's statement history (GET /api/value/company), one answer per
// day shown and symbol, kept for the session (statements change at most once a
// quarter). An error is kept too, until Retry, so flicking through stocks never
// hammers a failing endpoint.

const MAX_COMPANIES = 40;
const companies = new Map<string, { data: ValueCompanyResponse | null; loading: boolean }>();
const companyListeners = new Set<() => void>();
const notifyCompanies = () => companyListeners.forEach((listener) => listener());

function subscribeCompanies(listener: () => void) {
  companyListeners.add(listener);
  return () => {
    companyListeners.delete(listener);
  };
}

async function loadCompany(key: string, symbol: string) {
  if (companies.get(key)?.loading) return;
  companies.set(key, { data: companies.get(key)?.data ?? null, loading: true });
  notifyCompanies();
  let data: ValueCompanyResponse;
  try {
    data = await api.valueCompany(symbol);
  } catch (error) {
    data = { status: "error", error: (error as Error).message };
  }
  companies.delete(key);
  companies.set(key, { data, loading: false });
  while (companies.size > MAX_COMPANIES) companies.delete(companies.keys().next().value!);
  notifyCompanies();
}

const NO_COMPANY = { data: null, loading: true } as const;

export interface ValueCompanyFeed {
  data: ValueCompanyResponse | null;
  loading: boolean;
  retry: () => void;
}

/** A company's statement history for the day the terminal shows (null symbol: nothing). */
export function useValueCompany(symbol: string | null): ValueCompanyFeed {
  const day = useAsOfKey();
  const key = symbol ? `${day}|${symbol}` : "";
  useEffect(() => {
    if (symbol && !companies.get(key)?.data) void loadCompany(key, symbol);
  }, [key, symbol]);
  const entry = useSyncExternalStore(
    subscribeCompanies,
    () => (key ? (companies.get(key) ?? NO_COMPANY) : NO_COMPANY),
    () => NO_COMPANY,
  );
  const retry = useCallback(() => {
    if (symbol) void loadCompany(key, symbol);
  }, [key, symbol]);
  return { data: entry.data, loading: entry.loading, retry };
}
