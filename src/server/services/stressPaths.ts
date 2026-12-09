import "server-only";

import type { StressPathsResponse } from "@/contracts/api";
import { spliceBenchmark } from "@/core/market/longHistory";
import { CRASHES, isoToDay, relativePath, type ScenarioPaths } from "@/core/risk/stress";
import { longSectorSources, spliceSector } from "@/core/sector/series";
import { asOf, orElse } from "@/server/providers/asOf";
import { LongBars, BENCHMARK_STAND_IN } from "@/server/providers/longBars";
import { longBatch } from "@/server/providers/longStore";
import { BENCHMARK } from "@/server/services/screener";

// The crash windows' daily paths for the stress test (issue #41;
// src/core/risk/stress.ts): per scenario, NIFTY (the hub's equal-weight NIFTY 50
// basket before NSE's index file, 2012), each stock that traded then, and the
// sector series of the stocks' industries — all relative to the close the
// scenario starts from. Read from the hub's long history (adjusted for splits
// and bonuses). Past windows never change, so an answer is kept per set of
// stocks; the first read takes a few seconds and is polled ("syncing").

/** Most stocks in one request (open trades + the plan's ideas). */
export const MAX_STRESS_SYMBOLS = 40;
/** Days before a scenario's first day read for its base close. */
const LEAD_DAYS = 15;
const DAY_MS = 86_400_000;
const MAX_KEPT = 8;

interface Job {
  progress: { done: number; total: number };
  promise: Promise<StressPathsResponse>;
  result: StressPathsResponse | null;
}

const globalForStress = globalThis as unknown as { stressJobs?: Map<string, Job> };
const jobs: Map<string, Job> = (globalForStress.stressJobs ??= new Map());

async function read(symbols: string[], progress: Job["progress"]): Promise<StressPathsResponse> {
  const today = await asOf();
  const industries = orElse(today.industries, new Map<string, string>());
  const catalog = orElse(today.sectors, { available: false, indices: [], sectors: [] });
  const plans = longSectorSources(catalog);
  const industryOf: Record<string, string> = {};
  for (const symbol of symbols) {
    const industry = industries.get(symbol);
    if (industry) industryOf[symbol] = industry;
  }
  const wantedPlans = plans.filter((plan) => Object.values(industryOf).includes(plan.industry));
  const sectorSymbols = wantedPlans.flatMap((plan) => [plan.index, plan.basket]).filter((symbol): symbol is string => Boolean(symbol));
  const wanted = [...new Set([...symbols, BENCHMARK, BENCHMARK_STAND_IN, ...sectorSymbols])];

  const scenarios: ScenarioPaths[] = [];
  const notes = new Set<string>();
  progress.total = CRASHES.length;
  for (const crash of CRASHES) {
    const from = isoToDay(crash.from);
    const to = isoToDay(crash.to);
    const set = await new LongBars({ batch: longBatch }).load(wanted, from - LEAD_DAYS * DAY_MS, to);
    const bars = (symbol: string) => set.bars.get(symbol);
    const benchmark = spliceBenchmark(bars(BENCHMARK) ?? [], bars(BENCHMARK_STAND_IN) ?? []);
    if (benchmark.standInUntil !== null && benchmark.standInUntil >= from) notes.add("NIFTY before February 2012 is the hub's equal-weight NIFTY 50 basket of today's members (NSE's index file starts in 2012).");
    const market = relativePath(benchmark.bars, from, to) ?? [];
    const stocks: ScenarioPaths["stocks"] = {};
    for (const symbol of symbols) {
      const path = relativePath(bars(symbol) ?? [], from, to);
      if (path) stocks[symbol] = path;
    }
    const sectors: ScenarioPaths["sectors"] = {};
    for (const plan of wantedPlans) {
      const series = spliceSector(plan, bars);
      const path = series ? relativePath(series.bars, from, to) : null;
      if (series && path) {
        sectors[plan.industry] = { label: series.label, bars: path };
        if (series.syntheticUntil !== null && series.syntheticUntil >= from) notes.add("A sector series before 2012 is the hub's equal-weight basket of today's members: survivorship-biased, so it likely falls less than the sector really did.");
      }
    }
    scenarios.push({ id: crash.id, market, stocks, sectors });
    progress.done += 1;
  }
  return { status: "ready", scenarios, industries: industryOf, notes: [...notes] };
}

/** The crash paths of `symbols`; "syncing" while the hub is being read (poll again). */
export async function stressPaths(symbols: readonly string[]): Promise<StressPathsResponse> {
  const list = [...new Set(symbols)].sort().slice(0, MAX_STRESS_SYMBOLS);
  if (!list.length) return { status: "ready", scenarios: [], industries: {}, notes: [] };
  const key = list.join(",");
  let job = jobs.get(key);
  if (!job || job.result?.status === "error") {
    const progress = { done: 0, total: CRASHES.length };
    const created: Job = {
      progress,
      result: null,
      promise: read(list, progress).catch((error: Error): StressPathsResponse => ({ status: "error", error: error.message })),
    };
    void created.promise.then((result) => {
      created.result = result;
    });
    jobs.set(key, created);
    while (jobs.size > MAX_KEPT) jobs.delete(jobs.keys().next().value!);
    job = created;
  }
  const done = job.result ?? (await Promise.race([job.promise, new Promise<null>((resolve) => setTimeout(() => resolve(null), 1_500))]));
  return done ?? { status: "syncing", progress: { ...job.progress } };
}
