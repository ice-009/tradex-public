import "server-only";

import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import type { ValueScreenResponse } from "@/contracts/api";
import { DAY_MS } from "@/core/market/session";
import { laterFactor } from "@/core/reference/pointInTime";
import { dayLabel, isoDay } from "@/core/reference/timeMachine";
import { FACTOR_INDICES, VALUATION_INDICES } from "@/core/value/indices";
import { THEME_INDICES } from "@/core/value/themes";
import type { Close, CompanyStatements, IndexValuationSeries, LiquidityRow, StatementPeriod, ValueInput } from "@/core/value/inputs";
import { MIN_TURNOVER_CR, buildValueScreen } from "@/core/value/screen";
import type { ValueScreen } from "@/core/value/types";
import { HubError, hubClient, type HubClient } from "@/server/providers/hub";
import type { HubFundamentalsCompany, HubStatementPeriod } from "@/server/providers/hub/client";
import { LongBars } from "@/server/providers/longBars";
import { priceFactors } from "@/server/providers/referenceHistory";
import { log } from "@/server/log";
import type { PastDay } from "@/server/services/timeMachine";

// GET /api/value (issue #105): the value screen, built from the Market Data
// Hub's data by the pure engine in src/core/value. docs/value-screen.md is the
// contract.
//
// A build, once per session day (and per Time Machine day):
//   1. /v1/market/liquidity (every symbol; the engine keeps ≥ ₹1 cr a day) —
//      its `asOf` is the session the screen is for.
//   2. /v1/fundamentals/latest?asOf: statements public by that day.
//   3. Daily bars of the liquid companies with statements and NIFTY 500 over
//      5 years (the price factors use 3.3; P/E vs history needs past fiscal
//      year-ends), 40 symbols a request (~30 requests). They are read as
//      traded (`adjust=none`: NSE's stored bhavcopies, so nothing is queued
//      for the broker) and adjusted here with the hub's split/bonus/demerger
//      factors — the research run's method.
//   4. Corporate actions of the ~20 months before (demergers and mergers:
//      the `restructured` flag), index P/E history (10 years) and the factor
//      indices' closes.
//   5. The engine (~0.2 s for ~1,100 companies).
// The first build of a day takes a while (step 3), so it runs in the
// background: the route answers `syncing` with progress until it's ready.
// Finished screens are kept in memory (a few days) and on disk
// (.cache/value/, one file per session day), so a restart doesn't rebuild.
// A live screen is checked again every 2 hours: when the hub has a newer
// session (the evening's bhavcopy), it is rebuilt while the old one is served.

/** Bump when the engine's output changes, so screens cached on disk are rebuilt. */
export const VALUE_ENGINE_VERSION = 3;
const BAR_YEARS_DAYS = 5 * 366;
const FACTOR_DAYS = 10 * 366 + 30;
/** The window the `restructured` flag looks back over (~20 months). */
const RESTRUCTURED_DAYS = 610;
const RESTRUCTURING = /DEMERG|AMALG|MERG|ARRANGEMENT/i;
const NIFTY500 = "NIFTY500";
const LIVE_RECHECK_MS = 2 * 60 * 60 * 1000;
const RETRY_FAILED_MS = 60 * 1000;
/** How long a request waits for a build before answering `syncing` (a screen cached on disk is ready in that time). */
const WAIT_MS = 1_500;
const MAX_BUILDS = 4;

export const NO_FUNDAMENTALS_ENDPOINTS =
  "This Market Data Hub has no fundamentals yet (market-data-hub#65): update the hub, then run `hub data fundamentals import <dir>` (or `hub data fundamentals fetch`) on it.";
export const NO_FUNDAMENTALS_STORED = "The Market Data Hub holds no company statements yet: run `hub data fundamentals import <dir>` or `hub data fundamentals fetch` on it.";

class Unavailable extends Error {}

interface Build {
  key: string;
  startedAt: number;
  stage: string;
  done: number;
  total: number;
  screen: ValueScreen | null;
  unavailable: string | null;
  error: string | null;
  finishedAt: number | null;
  promise: Promise<void>;
}

const globalForValue = globalThis as unknown as { valueBuilds?: Map<string, Build> };
const builds = (globalForValue.valueBuilds ??= new Map());

const cacheDir = () => process.env.VALUE_CACHE_DIR || path.join(process.cwd(), ".cache", "value");
const dayKey = (iso: string) => Date.parse(`${iso.slice(0, 10)}T00:00:00Z`);

// ------------------------------------------------------------------ the hub's shapes → the engine's

function period(raw: HubStatementPeriod): StatementPeriod {
  return { end: dayKey(raw.end), availableFrom: dayKey(raw.availableFrom), ...(raw.estimated === undefined ? {} : { estimated: raw.estimated }), values: raw.values ?? {} };
}

export function toCompany(raw: HubFundamentalsCompany): CompanyStatements {
  return {
    symbol: raw.symbol,
    name: raw.name ?? raw.symbol,
    sector: raw.sector ?? "",
    industry: raw.industry ?? "",
    fetchedAt: raw.fetchedAt ? dayKey(raw.fetchedAt) : null,
    quote: raw.quote,
    annual: (raw.annual ?? []).map(period),
    quarterly: (raw.quarterly ?? []).map(period),
  };
}

/** Bars as traded → bars adjusted to today: prices × every later split/bonus/demerger factor, volume ÷ it (delivery % kept). */
export function adjustedCloses(bars: ReadonlyArray<{ t: number; c: number; h?: number; l?: number; v?: number; dp?: number | null }>, factors: ReadonlyArray<{ day: number; factor: number }>): Close[] {
  return bars.map((bar) => {
    const factor = laterFactor(factors, bar.t);
    return {
      t: bar.t,
      c: bar.c * factor,
      ...(typeof bar.h === "number" ? { h: bar.h * factor } : {}),
      ...(typeof bar.l === "number" ? { l: bar.l * factor } : {}),
      ...(typeof bar.v === "number" ? { v: bar.v / factor } : {}),
      ...(typeof bar.dp === "number" ? { dp: bar.dp } : {}),
    };
  });
}

const unavailableOn404 = (error: unknown): never => {
  if (error instanceof HubError && error.status === 404) throw new Unavailable(NO_FUNDAMENTALS_ENDPOINTS);
  if (error instanceof HubError && error.code === "not_ready") throw new Unavailable(NO_FUNDAMENTALS_STORED);
  throw error;
};

/** Optional data: null (and a log line) when the hub can't give it. */
async function optional<T>(what: string, read: () => Promise<T>): Promise<T | null> {
  try {
    return await read();
  } catch (error) {
    log.warn(`Value screen: ${what} unavailable`, { error: (error as Error).message });
    return null;
  }
}

// ------------------------------------------------------------------ disk cache

async function readCached(session: string): Promise<ValueScreen | null> {
  try {
    const file = JSON.parse(await readFile(path.join(cacheDir(), `${session}.json`), "utf8")) as { version: number; screen: ValueScreen };
    return file.version === VALUE_ENGINE_VERSION ? file.screen : null;
  } catch {
    return null;
  }
}

async function writeCached(session: string, screen: ValueScreen): Promise<void> {
  try {
    await mkdir(cacheDir(), { recursive: true });
    const target = path.join(cacheDir(), `${session}.json`);
    await writeFile(`${target}.tmp`, JSON.stringify({ version: VALUE_ENGINE_VERSION, screen }));
    await rename(`${target}.tmp`, target);
  } catch (error) {
    log.warn("Value screen: couldn't write its cache", { error: (error as Error).message });
  }
}

// ------------------------------------------------------------------ one build

async function run(build: Build, hub: HubClient, past: PastDay | null): Promise<ValueScreen> {
  const asked = past ? isoDay(past.day) : undefined;
  build.stage = "Reading the market's liquidity list";
  const liquidity = await hub.marketLiquidity(asked, 0).catch(unavailableOn404);
  const session = liquidity.asOf;
  const cached = await readCached(session);
  if (cached) return cached;

  build.stage = "Reading company statements";
  const fundamentals = await hub.fundamentalsLatest(session).catch(unavailableOn404);
  if (!fundamentals.companies.length) throw new Unavailable(past ? `No company statements were public by ${dayLabel(dayKey(session))} at the Market Data Hub.` : NO_FUNDAMENTALS_STORED);
  const companies = fundamentals.companies.map(toCompany);
  const rows: LiquidityRow[] = liquidity.rows;
  const liquid = new Set(rows.filter((row) => row.turnoverCr >= MIN_TURNOVER_CR).map((row) => row.symbol));
  const symbols = companies.map((company) => company.symbol).filter((symbol) => liquid.has(symbol));

  const day = dayKey(session);
  build.stage = "Reading daily bars";
  build.total = symbols.length + 1;
  const reader = new LongBars({
    batch: (part, from, to) => hub.candlesBatch(part, "1d", from, to, { adjust: "none" }),
    progress: (done, total) => Object.assign(build, { done, total }),
  });
  const set = await reader.load([...symbols, NIFTY500], day - BAR_YEARS_DAYS * DAY_MS, day);

  build.stage = "Reading split, bonus and demerger factors";
  const factors = await priceFactors(symbols);
  const unadjusted = symbols.filter((symbol) => set.bars.has(symbol) && !factors.has(symbol));
  const closes = new Map<string, Close[]>();
  for (const symbol of symbols) {
    const bars = set.bars.get(symbol);
    if (bars) closes.set(symbol, adjustedCloses(bars, factors.get(symbol) ?? []));
  }

  build.stage = "Reading corporate actions and index history";
  const actions = await optional("corporate actions", () => hub.corporateActions(day - RESTRUCTURED_DAYS * DAY_MS, day));
  const restructured = actions ? new Set(actions.actions.filter((action) => RESTRUCTURING.test(action.purpose) || action.kinds?.some((kind) => /demerger|merger|amalgamation/.test(kind))).map((action) => action.symbol)) : null;
  const names = [...new Set([...VALUATION_INDICES, ...FACTOR_INDICES, ...THEME_INDICES])];
  const valuations = await optional("index valuations", () => hub.indexValuations(names, isoDay(day - FACTOR_DAYS * DAY_MS), session));
  const indexValuations: IndexValuationSeries[] = [...new Set([...VALUATION_INDICES, ...THEME_INDICES])].flatMap((name) => {
    const series = valuations?.series[name];
    return series ? [{ name, days: series.days.map(dayKey), pe: series.pe, pb: series.pb, dy: series.dy }] : [];
  });
  const factorCloses = await factorIndexCloses(hub, valuations?.series ?? {}, day);

  const notes: string[] = [];
  if (past) notes.push(`Time Machine: statements public by ${dayLabel(day)} (the filing day, or period end + 45 days for a quarter and + 60 for a fiscal year when the source gives none) and prices up to its close, adjusted for later splits and bonuses; market caps use today's share count.`);
  else notes.push(`Prices to the close of ${dayLabel(day)}; statements as the Market Data Hub holds them (Yahoo Finance). Dividend yields are trailing, from the hub's last fetch.`);
  const missingBars = symbols.filter((symbol) => !set.bars.has(symbol));
  if (missingBars.length) notes.push(`The Market Data Hub had no daily bars for ${missingBars.length} liquid compan${missingBars.length === 1 ? "y" : "ies"} with statements (${missingBars.slice(0, 5).join(", ")}${missingBars.length > 5 ? "…" : ""}): not scored.`);
  if (unadjusted.length) notes.push(`Split/bonus factors couldn't be read for ${unadjusted.length} stock${unadjusted.length === 1 ? "" : "s"}: their prices are as traded, so a split shows as a fall.`);
  if (!valuations) notes.push("Index P/E history isn't available from this Market Data Hub: the Market tab's valuations are empty.");
  const unserved = FACTOR_INDICES.filter((name) => !factorCloses.some((entry) => entry.name === name));
  if (unserved.length) notes.push(`The Market Data Hub serves no price history for ${unserved.join(", ")}: left out of the factor table.`);
  if (!companies.some((company) => company.annual.some((p) => typeof p.values.buybacks === "number"))) notes.push("Shareholder yield is dividends only: the Market Data Hub serves no buyback figures.");
  notes.push("Approximations: TTM is the last 4 quarters only when they span a year (else the last fiscal year); 'restructured' comes from NSE's corporate-action purposes (demerger, merger, amalgamation, arrangement); themes are groups of industries and hand-kept symbols, priced by the NSE index named, not its constituents. Nothing is dropped after reading the news, as the research run did: one-off profits and unexplained falls are flagged and kept off the lists instead.");

  build.stage = "Scoring";
  const input: ValueInput = { asOf: day, liquidity: rows, companies, closes, benchmark: set.bars.get(NIFTY500) ?? [], restructured, indexValuations, factorCloses, notes };
  const started = performance.now();
  const screen = buildValueScreen(input);
  log.info("Value screen built", { session, companies: companies.length, bars: closes.size, rows: screen.rows.length, engineMs: Math.round(performance.now() - started), totalMs: Date.now() - build.startedAt });
  // A screen missing many stocks' bars isn't kept on disk: the next build may find them.
  if (missingBars.length <= symbols.length * 0.05) await writeCached(session, screen);
  return screen;
}

/** NSE index names the hub serves as daily candles, and its tickers for them (market-data-hub src/reference/indices.ts). */
const INDEX_TICKERS: Readonly<Record<string, string>> = { "Nifty 500": "NIFTY500", "Nifty 50": "NIFTY", "Nifty Midcap 150": "NIFTYMIDCAP150", "Nifty Smallcap 250": "NIFTYSMLCAP250" };

/**
 * Factor indices' closes: from the valuations answer's `close` column (sent
 * since market-data-hub#66; the factor indices have no candles at the hub),
 * else — an older hub — the hub's index candles for the indices it serves.
 */
async function factorIndexCloses(hub: HubClient, valuations: Record<string, { days: string[]; close?: Array<number | null> }>, day: number): Promise<ValueInput["factorCloses"]> {
  const found = new Map<string, Close[]>();
  for (const name of FACTOR_INDICES) {
    const series = valuations[name];
    if (series?.close?.length) found.set(name, series.days.flatMap((date, i) => (series.close![i] ? [{ t: dayKey(date), c: series.close![i]! }] : [])));
  }
  const tickers = FACTOR_INDICES.filter((name) => !found.has(name) && INDEX_TICKERS[name]);
  if (tickers.length) {
    const answer = await optional("index candles", () => hub.candlesBatch(tickers.map((name) => INDEX_TICKERS[name]), "1d", day - FACTOR_DAYS * DAY_MS, day, { adjust: "none" }));
    for (const name of tickers) {
      const candles = (answer?.series[INDEX_TICKERS[name]]?.candles ?? []).filter((candle) => candle.t <= day);
      if (candles.length) found.set(name, candles.map((candle) => ({ t: candle.t, c: candle.c })));
    }
  }
  return FACTOR_INDICES.flatMap((name) => (found.has(name) ? [{ name, closes: found.get(name)! }] : []));
}

// ------------------------------------------------------------------ builds and the route's answer

function start(key: string, hub: HubClient, past: PastDay | null): Build {
  const build: Build = { key, startedAt: Date.now(), stage: "Starting", done: 0, total: 0, screen: null, unavailable: null, error: null, finishedAt: null, promise: Promise.resolve() };
  build.promise = run(build, hub, past).then(
    (screen) => {
      build.screen = screen;
      build.finishedAt = Date.now();
    },
    (error: Error) => {
      build.finishedAt = Date.now();
      if (error instanceof Unavailable) build.unavailable = error.message;
      else {
        build.error = error.message;
        log.warn("Value screen build failed", { key, error: error.message });
      }
    },
  );
  return build;
}

function answer(build: Build): ValueScreenResponse {
  if (build.screen) return { status: "ready", screen: build.screen };
  if (build.unavailable) return { status: "unavailable", reason: build.unavailable };
  if (build.error) return { status: "error", error: build.error };
  return { status: "syncing", progress: { done: build.done, total: build.total }, stage: build.stage };
}

function remember(build: Build) {
  builds.delete(build.key);
  builds.set(build.key, build);
  while (builds.size > MAX_BUILDS) builds.delete(builds.keys().next().value!);
}

/** The value screen for the live terminal (past = null) or a Time Machine day. */
export async function valueScreen(past: PastDay | null, now = Date.now()): Promise<ValueScreenResponse> {
  const hub = hubClient();
  if (!hub) return { status: "unavailable", reason: "Connect a Market Data Hub (HUB_URL and HUB_KEY in .env): the value screen reads its statements and prices. See github.com/ice-009/market-data-hub." };
  const key = past ? `day:${past.day}` : "live";
  let build = builds.get(key);
  const failed = build && (build.error || build.unavailable) && now - (build.finishedAt ?? 0) > RETRY_FAILED_MS;
  if (!build || failed) {
    build = start(key, hub, past);
    remember(build);
  } else if (!past && build.screen && now - (build.finishedAt ?? 0) > LIVE_RECHECK_MS) {
    // Check for a newer session in the background; the current screen is served meanwhile.
    const current = build;
    const fresh = start(key, hub, past);
    // Counted from now, so one check runs at a time.
    current.finishedAt = now;
    fresh.promise.then(() => {
      if (fresh.screen) remember(fresh);
    });
  }
  if (!build.finishedAt) await Promise.race([build.promise, new Promise((resolve) => setTimeout(resolve, WAIT_MS))]);
  return answer(build);
}

/** Forget every build (tests). */
export function resetValueScreen(): void {
  builds.clear();
}
