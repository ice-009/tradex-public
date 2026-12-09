// A deterministic stand-in for the Market Data Hub (github.com/ice-009/market-data-hub),
// for the end-to-end tests. It serves the /v1 endpoints Tradex calls
// (src/server/providers/hub/client.ts) from generated fixture data:
//
//  - Every symbol gets the same candles on every run: a seeded random walk
//    (seed = the ticker) over weekdays ending on a FIXED last session,
//    2026-11-13. Requests are answered as if made at FROZEN_NOW (the Saturday
//    after): Tradex asks for "the last 5 years" from the real clock, and the
//    stub moves that window back by however long it is since FROZEN_NOW, so
//    every run, today or in three years, gets the same bars.
//  - Quotes are the last daily bar, marked stale (the hub's stored price, as on
//    a weekend): Tradex shows them but builds no intraday bar from them.
//  - The stream sends a status event and heartbeats, never a tick.
//  - A test may set a live price for a symbol (POST /__e2e/quotes with
//    {"symbol","ltp"}; DELETE clears them all): /v1/quotes then answers that
//    price as live, so a server-side alert (issue #35) can be made to fire.
//  - Daily and weekly answers carry `sources` (market-data-hub#22). A request
//    reaching well before the 5 years (a chart scrolled left, a long backtest)
//    also gets "archive" bars back to NSE's first session (3 Nov 1994): a
//    separate walk backwards from each stock's first bar, so the 5 years stay
//    exactly as they were. INFY's archive is served under two names
//    (INFOSYSTCH until 28 Jun 2011), as the hub joins renamed tickers.
//  - DIVISLAB's last session is a breakout on volume (issue #121): +6% to a
//    new 52-week high on 4.5× volume, so the jump-check chip and the
//    "Breakout on volume" screen have something to show.
//  - The trading calendar (/v1/calendar) is every weekday back to 1994, and
//    /v1/adjustments/batch knows one split/bonus: RELIANCE 1:1 on 1 Sep 2025
//    (factor 0.5), so the Time Machine (#31) can be seen re-expressing prices as
//    they traded before it. The candles stay as they are (already "adjusted").
//  - Daily option summaries (/v1/options/summary and /v1/options/day,
//    market-data-hub#30) for every F&O stock and NIFTY / BANKNIFTY on every
//    session: a seeded mean-reverting iv30 (stocks ~20–45%, indices ~10–20%),
//    the near/next expiry priced off the day's close with Black-76's ATM
//    approximation (straddle ≈ 0.8·σ√T·F), put skew, max pain and OI walls near
//    the money, and ivPercentile over the 365 days up to each day, as the hub
//    computes it. TCS answers 503 not_ready, so the panel's message can be seen.
//  - Results dates (/v1/results-calendar) for INFY only, and only when asked
//    for that one stock (`symbol=`), as the chart's results move (#37) asks:
//    twelve quarters to 15 Oct 2026 (one meeting listed twice, as the hub
//    does when a meeting moves) and one coming on 4 Dec 2026, between the
//    stub's near (26 Nov) and next (31 Dec) stock expiries. INFY's expiries
//    that span a results date carry a 5.5% results move in their ATM IV, so
//    the term structure prices it. The market-wide calendar stays empty, so
//    the screener's results screens (and the chart baselines) don't change.
//
//  - The value screen's data (market-data-hub#65/#66 shapes): statements for a
//    dozen large companies (/v1/fundamentals/latest, /v1/fundamentals),
//    generated from each one's last close so the ratios are plausible, the
//    liquidity list of those companies (/v1/market/liquidity), a few indices'
//    P/E history (/v1/indices/valuations: the Market tab's and two theme
//    indices) and no corporate actions. Cash flows carry `buybacks` (the
//    hub's Repurchase Of Capital Stock row). One of them, ASTRAL, is shaped
//    into a pullback onto its 200-day average for the Dip finder (#113).
//
// Usage: node e2e/stub-hub.mjs  (STUB_HUB_PORT, default 8797; STUB_HUB_KEY, default "mdh_e2e")

import { createServer } from "node:http";

const PORT = Number(process.env.STUB_HUB_PORT || 8797);
const KEY = process.env.STUB_HUB_KEY || "mdh_e2e";

const DAY = 86_400_000;
/** The last trade day in the fixture (a Friday), as the hub keys daily bars: UTC midnight of the IST date. */
const LAST_SESSION = Date.UTC(2026, 10, 13);
const FIRST_SESSION = Date.UTC(2021, 10, 15);
/** The moment the fixture is "now": Saturday 2026-11-14, 12:00 IST (the e2e tests freeze the browser clock here too). */
const FROZEN_NOW = Date.UTC(2026, 10, 14, 6, 30);
/** A `from` (epoch ms) computed from the real clock, as it would have been at FROZEN_NOW. */
const asOfFrozen = (from) => from - Math.max(0, Date.now() - FROZEN_NOW);
/** 09:15 IST in UTC. */
const OPEN_UTC_MS = (3 * 60 + 45) * 60_000;
const SESSION_MINUTES = 375;

/** The F&O list the stub serves (≥ 50, so Tradex uses it instead of its snapshot). */
const FNO = [
  "ADANIENT", "ADANIPORTS", "APOLLOHOSP", "ASIANPAINT", "AXISBANK", "BAJAJ-AUTO", "BAJAJFINSV", "BAJFINANCE", "BEL", "BHARTIARTL",
  "BPCL", "BRITANNIA", "CIPLA", "COALINDIA", "DIVISLAB", "DLF", "DRREDDY", "EICHERMOT", "GAIL", "GRASIM",
  "HAL", "HCLTECH", "HDFCBANK", "HDFCLIFE", "HEROMOTOCO", "HINDALCO", "HINDUNILVR", "ICICIBANK", "INDUSINDBK", "INFY",
  "IOC", "ITC", "JSWSTEEL", "KOTAKBANK", "LT", "LUPIN", "M&M", "MARUTI", "NESTLEIND", "NTPC",
  "ONGC", "PIDILITIND", "POWERGRID", "RELIANCE", "SBILIFE", "SBIN", "SHREECEM", "SIEMENS", "SUNPHARMA", "TATACONSUM",
  "TATAPOWER", "TATASTEEL", "TCS", "TECHM", "TITAN", "TRENT", "ULTRACEMCO", "UPL", "VEDL", "WIPRO",
];
const INDICES = new Set(["NIFTY", "BANKNIFTY", "FINNIFTY", "MIDCPNIFTY", "NIFTYNXT50", "NIFTYIT", "INDIAVIX"]);
const FUTURE = /^([A-Z0-9&_-]+)\d{2}[A-Z]{3}FUT$/;
const NEAR_EXPIRY = "2026-11-24";
const NEXT_EXPIRY = "2026-12-29";

// ------------------------------------------------------------------ fixture data

function hash(text) {
  let h = 2166136261;
  for (const char of text) h = Math.imul(h ^ char.charCodeAt(0), 16777619);
  return h >>> 0;
}

/** mulberry32: a small seeded PRNG. */
function random(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const round = (value) => Math.round(value * 20) / 20; // ₹0.05 ticks

const SESSIONS = (() => {
  const days = [];
  for (let t = FIRST_SESSION; t <= LAST_SESSION; t += DAY) {
    const weekday = new Date(t).getUTCDay();
    if (weekday !== 0 && weekday !== 6) days.push(t);
  }
  return days;
})();

const dailyCache = new Map();
/** The stock whose last session is a jump-check breakout (see daily()). */
const BREAKOUT_STOCK = "DIVISLAB";

/** Five years of daily bars: a random walk with slow-changing drift, so screens find trends, pullbacks and breakouts. */
function daily(symbol) {
  const underlying = FUTURE.exec(symbol)?.[1] ?? symbol;
  const key = `${underlying}:${symbol === underlying ? "" : "fut"}`;
  const cached = dailyCache.get(key);
  if (cached) return cached;
  const rand = random(hash(underlying));
  const index = INDICES.has(underlying);
  let price = index ? 12_000 + rand() * 20_000 : 80 + rand() * 3_000;
  const vol = index ? 0.009 : 0.012 + rand() * 0.012;
  let drift = 0;
  const baseVolume = index ? 0 : Math.round(200_000 + rand() * 5_000_000);
  const bars = SESSIONS.map((t, i) => {
    if (i % 40 === 0) drift = (rand() - 0.45) * 0.004;
    const open = price * (1 + (rand() - 0.5) * vol * 0.6);
    const close = open * (1 + drift + (rand() - 0.5) * 2 * vol);
    const high = Math.max(open, close) * (1 + rand() * vol * 0.7);
    const low = Math.min(open, close) * (1 - rand() * vol * 0.7);
    price = close;
    const v = index ? 0 : Math.round(baseVolume * (0.5 + rand() * 1.5) * (Math.abs(close - open) / open > vol ? 1.8 : 1));
    return { t, o: round(open), h: round(high), l: round(low), c: round(close), v, dp: index ? null : Math.round(25 + rand() * 50) };
  });
  // DIVISLAB's last session is shaped into a breakout (#121): +6% to a new 52-week closing high,
  // above its 200-day average, on 4.5× its 20-session median volume, closing near the day's high,
  // so the jump-check chip and the "Breakout on volume" screen can be seen. (Its walk already ends
  // at its high, above the 200-day.)
  if (underlying === BREAKOUT_STOCK) {
    const prev = bars[bars.length - 2];
    const volumes = bars.slice(-21, -1).map((bar) => bar.v).sort((a, b) => a - b);
    const median = (volumes[9] + volumes[10]) / 2;
    const open = prev.c * 1.01;
    const close = prev.c * 1.06;
    bars[bars.length - 1] = { ...bars[bars.length - 1], o: round(open), h: round(close * 1.004), l: round(open * 0.995), c: round(close), v: Math.round(median * 4.5) };
  }
  if (underlying === DIP_DEMO) shapeDip(bars);
  // A future trades at a small premium to its stock.
  const series = symbol === underlying ? bars : bars.map((bar) => ({ ...bar, o: round(bar.o * 1.004), h: round(bar.h * 1.004), l: round(bar.l * 1.004), c: round(bar.c * 1.004), dp: null }));
  dailyCache.set(key, series);
  return series;
}

/**
 * The Dip finder's demo stock (issue #113): its last 260 sessions are 60 flat
 * ones, a 67% climb over 100, then a 100-session slide onto its rising
 * 200-day average (closing 1.2% above it, ~12% under the high), with tight
 * ranges so no swing lows compete. Its value-screen row has `dip.state`
 * "at_support" on the 200-day average.
 */
const DIP_DEMO = "ASTRAL";
function shapeDip(bars) {
  const n = bars.length;
  const start = n - 260;
  const base = bars[start - 1].c;
  const peak = base * 1.67;
  const head = [...bars.slice(0, start).map((bar) => bar.c), ...Array.from({ length: 60 }, () => base), ...Array.from({ length: 100 }, (_, k) => base + ((peak - base) * (k + 1)) / 100)];
  let target = peak * 0.88;
  let closes = [];
  for (let pass = 0; pass < 30; pass += 1) {
    closes = [...head, ...Array.from({ length: 100 }, (_, k) => peak + ((target - peak) * (k + 1)) / 100)];
    target = (closes.slice(-200).reduce((sum, c) => sum + c, 0) / 200) * 1.012;
  }
  for (let i = start; i < n; i += 1) {
    const c = closes[i];
    bars[i] = { ...bars[i], o: round(closes[i - 1]), h: round(Math.max(c, closes[i - 1]) * 1.004), l: round(Math.min(c, closes[i - 1]) * 0.996), c: round(c) };
  }
}

/** NSE's first session: the archive part reaches back to it. */
const ARCHIVE_START = Date.UTC(1994, 10, 3);
/** A request from before this gets archive bars too (default loads, "the last 5 years", stay as they were). */
const ARCHIVE_ASKED = FIRST_SESSION - 30 * DAY;
/** Tickers the archive serves under an older name before a rename (old name, first day of the new one). */
const RENAMES = { INFY: ["INFOSYSTCH", Date.UTC(2011, 5, 29)] };
const archiveCache = new Map();

/** Daily bars before FIRST_SESSION back to 1994: a walk backwards from the first bar (indices from 2012, like NSE's index file). */
function archive(symbol) {
  const cached = archiveCache.get(symbol);
  if (cached) return cached;
  const first = daily(symbol)[0];
  if (!first || FUTURE.test(symbol)) return [];
  const rand = random(hash(`${symbol}:archive`));
  const index = INDICES.has(symbol);
  const start = index ? Date.UTC(2012, 0, 2) : ARCHIVE_START;
  const vol = index ? 0.009 : 0.015;
  const bars = [];
  let next = first.o;
  for (let t = FIRST_SESSION - DAY; t >= start; t -= DAY) {
    const weekday = new Date(t).getUTCDay();
    if (weekday === 0 || weekday === 6) continue;
    const close = next * (1 + (rand() - 0.5) * vol * 0.3);
    const open = close / (1 + (rand() - 0.502) * 2 * vol);
    bars.push({ t, o: round(open), h: round(Math.max(open, close) * (1 + rand() * vol * 0.7)), l: round(Math.min(open, close) * (1 - rand() * vol * 0.7)), c: round(close), v: index ? 0 : Math.round(100_000 + rand() * 2_000_000), dp: index ? null : Math.round(25 + rand() * 50) });
    next = Math.max(1, open);
  }
  bars.reverse();
  archiveCache.set(symbol, bars);
  return bars;
}

/** Where each stretch of `candles` came from, as the hub says it. */
function sourcesOf(symbol, candles) {
  if (!candles.length) return [];
  const before = candles.filter((bar) => bar.t < FIRST_SESSION);
  const after = candles.filter((bar) => bar.t >= FIRST_SESSION);
  const rename = RENAMES[symbol];
  const names = !rename || !before.length || before[0].t >= rename[1] ? [symbol] : before.at(-1).t < rename[1] ? [rename[0]] : [rename[0], symbol];
  const spans = [];
  if (before.length) spans.push(INDICES.has(symbol) ? { source: "index_file", from: before[0].t, to: before.at(-1).t } : { source: "archive", from: before[0].t, to: before.at(-1).t, names });
  if (after.length) spans.push({ source: "broker", from: after[0].t, to: after.at(-1).t });
  return spans;
}

/** Daily or weekly bars from `from`, with the archive in front when asked for. */
function longCandles(symbol, tf, from) {
  const all = candlesFor(symbol, tf);
  if (!all || (tf !== "1d" && tf !== "1w") || from >= ARCHIVE_ASKED) return all;
  const older = archive(symbol);
  return tf === "1d" ? [...older, ...all] : [...weeklyOf(older), ...all];
}

/** Intraday bars for the last sessions, built from each day's bar (path: open → one extreme → the other → close). */
function intraday(symbol, minutes, sessions) {
  const days = daily(symbol).slice(-sessions);
  const out = [];
  for (const day of days) {
    const rand = random(hash(`${symbol}:${day.t}:${minutes}`));
    const count = Math.ceil(SESSION_MINUTES / minutes);
    const highFirst = rand() < 0.5;
    const turn1 = Math.floor(count * (0.2 + rand() * 0.3));
    const turn2 = Math.floor(turn1 + (count - turn1) * (0.3 + rand() * 0.4));
    const path = [day.o, highFirst ? day.h : day.l, highFirst ? day.l : day.h, day.c];
    const at = (step) => {
      const [from, to, a, b] = step <= turn1 ? [path[0], path[1], 0, turn1] : step <= turn2 ? [path[1], path[2], turn1, turn2] : [path[2], path[3], turn2, count];
      return from + ((to - from) * (step - a)) / Math.max(1, b - a);
    };
    for (let k = 0; k < count; k += 1) {
      const open = at(k);
      const close = at(k + 1);
      const wiggle = (day.h - day.l) * 0.05 * rand();
      out.push({
        t: day.t + OPEN_UTC_MS + k * minutes * 60_000,
        o: round(open),
        h: round(Math.min(day.h, Math.max(open, close) + wiggle)),
        l: round(Math.max(day.l, Math.min(open, close) - wiggle)),
        c: round(close),
        v: Math.round(day.v / count),
      });
    }
  }
  return out;
}

function weekly(symbol) {
  return weeklyOf(daily(symbol));
}

function weeklyOf(bars) {
  const weeks = new Map();
  for (const bar of bars) {
    const weekday = (new Date(bar.t).getUTCDay() + 6) % 7; // Monday = 0
    const monday = bar.t - weekday * DAY;
    const week = weeks.get(monday);
    if (!week) weeks.set(monday, { t: monday, o: bar.o, h: bar.h, l: bar.l, c: bar.c, v: bar.v });
    else Object.assign(week, { h: Math.max(week.h, bar.h), l: Math.min(week.l, bar.l), c: bar.c, v: week.v + bar.v });
  }
  return [...weeks.values()];
}

const INTRADAY = { "1h": [60, 120], "15m": [15, 60], "5m": [5, 20], "1m": [1, 5] };

function candlesFor(symbol, tf) {
  if (tf === "1d") return daily(symbol);
  if (tf === "1w") return weekly(symbol);
  const spec = INTRADAY[tf];
  return spec ? intraday(symbol, spec[0], spec[1]) : null;
}

const known = (symbol) => /^[A-Z0-9][A-Z0-9&_-]{0,19}$/.test(symbol);

/** Live prices set by a test (POST /__e2e/quotes), e.g. to make a server alert fire. */
const LIVE = new Map();

function quote(symbol) {
  const bars = daily(symbol);
  if (LIVE.has(symbol)) {
    const last = bars.at(-1);
    const ltp = LIVE.get(symbol);
    const ch = round(ltp - last.c);
    const now = Date.now();
    return { symbol, ltp, ch, chp: Math.round((ch / last.c) * 10_000) / 100, open: last.c, high: Math.max(last.c, ltp), low: Math.min(last.c, ltp), prevClose: last.c, volume: 1000, ltt: now, ts: now, source: "live", stale: false };
  }
  const last = bars.at(-1);
  const prev = bars.at(-2);
  const ch = round(last.c - prev.c);
  // 15:30 IST on the last session.
  const ltt = last.t + OPEN_UTC_MS + SESSION_MINUTES * 60_000;
  return { symbol, ltp: last.c, ch, chp: Math.round((ch / prev.c) * 10_000) / 100, open: last.o, high: last.h, low: last.l, prevClose: prev.c, volume: last.v, ltt, ts: ltt, source: "store", stale: true };
}

const iso = (t) => new Date(t).toISOString().slice(0, 10);

function oiDay() {
  const day = LAST_SESSION;
  const rows = FNO.map((symbol) => {
    const bars = daily(symbol);
    const last = bars.at(-1);
    const prev = bars.at(-2);
    const rand = random(hash(`${symbol}:oi`));
    const oi = Math.round(1_000_000 + rand() * 50_000_000);
    const chgOi = Math.round(oi * (rand() - 0.5) * 0.1);
    const leg = (expiry, premium) => ({ expiry, close: round(last.c * premium), settle: round(last.c * premium), prevClose: round(prev.c * premium), volume: Math.round(rand() * 20_000), oi, chgOi });
    return { symbol, date: iso(day), day, nseSymbol: symbol, expiries: 3, lot: lotFor(symbol), underlying: last.c, near: leg(NEAR_EXPIRY, 1.004), next: leg(NEXT_EXPIRY, 1.009), oi, chgOi };
  });
  return { date: iso(day), day, rows };
}

/** Small lots (about ₹60,000 of stock), so the plan's default ₹5,000 risk per trade fits some ideas. */
function lotFor(symbol) {
  return Math.max(1, Math.round(60_000 / daily(symbol).at(-1).c));
}

/** Split/bonus factors the stub knows (the Time Machine's price scale, #31). */
const ADJUSTMENTS = { RELIANCE: [{ date: "2025-09-01", day: Date.UTC(2025, 8, 1), symbol: "RELIANCE", factor: 0.5, cumulative: 0.5, source: "corporate_action", action: "BONUS 1:1" }] };

/** Weekdays between two YYYY-MM-DD dates: the stub's sessions (it has no exchange holidays). */
function tradingDays(from, to) {
  const out = [];
  for (let t = Date.parse(`${from}T00:00:00Z`); t <= Date.parse(`${to}T00:00:00Z`); t += DAY) {
    const weekday = new Date(t).getUTCDay();
    if (weekday !== 0 && weekday !== 6) out.push(iso(t));
  }
  return out;
}

// ------------------------------------------------------------------ option summaries (market-data-hub#30)

const OPTION_INDICES = ["NIFTY", "BANKNIFTY"];
const OPTION_UNDERLYINGS = [...OPTION_INDICES, ...FNO];
/** A symbol the stub has no summaries for at all: the hub's "nothing stored yet" answer, for the panel's message. */
const OPTIONS_NOT_READY = "TCS";
const optionCache = new Map();
/** Results dates per stock (see the header), and the move options price for each. */
const RESULTS = {
  INFY: ["2023-10-12", "2024-01-11", "2024-04-18", "2024-07-18", "2024-10-17", "2025-01-16", "2025-04-17", "2025-07-17", "2025-10-16", "2026-01-15", "2026-04-16", "2026-07-16", "2026-10-13", "2026-10-15", "2026-12-04"],
};
const RESULTS_MOVE = 0.055;
/** An expiry's ATM IV with the results it spans priced in: σ² + e² / T. */
function withResults(symbol, t, expiry, iv) {
  const event = (RESULTS[symbol] ?? []).map((date) => Date.parse(`${date}T00:00:00Z`)).find((day) => day > t && day < expiry);
  return event === undefined ? iv : Math.sqrt(iv * iv + (RESULTS_MOVE * RESULTS_MOVE * 365) / ((expiry - t) / DAY));
}
const r4 = (value) => (value === null || !Number.isFinite(value) ? null : Math.round(value * 10_000) / 10_000);
const r2 = (value) => (value === null || !Number.isFinite(value) ? null : Math.round(value * 100) / 100);

/** The last Thursday of a month (NSE's monthly expiry in the stub), as a day key. */
function lastThursday(year, month) {
  let t = Date.UTC(year, month + 1, 0);
  while (new Date(t).getUTCDay() !== 4) t -= DAY;
  return t;
}

/** The first two expiries after `t`: weekly Thursdays for indices, monthlies for stocks. */
function expiriesAfter(t, index) {
  if (index) {
    let next = t + DAY;
    while (new Date(next).getUTCDay() !== 4) next += DAY;
    return [next, next + 7 * DAY];
  }
  const date = new Date(t);
  const out = [];
  for (let k = 0; out.length < 2; k += 1) {
    const expiry = lastThursday(date.getUTCFullYear(), date.getUTCMonth() + k);
    if (expiry > t) out.push(expiry);
  }
  return out;
}

function strikeStep(price, index) {
  if (index) return price > 30_000 ? 100 : 50;
  return price < 250 ? 2.5 : price < 1_000 ? 10 : price < 3_000 ? 20 : 50;
}

function optionLeg(t, expiry, spot, iv, index, rand, rate) {
  const days = Math.round((expiry - t) / DAY);
  const years = days / 365;
  const forward = spot * Math.exp(rate * years);
  const step = strikeStep(spot, index);
  const atmStrike = Math.round(forward / step) * step;
  const straddle = 0.8 * iv * Math.sqrt(years) * forward;
  const skew = (index ? 0.03 : 0.012) + (rand() - 0.5) * 0.01;
  const callOi = Math.round((index ? 8e6 : 2e6) * (0.5 + rand()));
  const putOi = Math.round(callOi * (0.7 + rand() * 0.6));
  const wall = (side) => atmStrike + side * step * (1 + Math.floor(rand() * 4));
  return {
    expiry: iso(expiry),
    expiryDay: expiry,
    days,
    forward: r2(forward),
    atmStrike,
    straddle: r2(straddle),
    expectedMovePct: r4((100 * straddle) / forward),
    atmIv: r4(iv),
    callIv: r4(iv - 0.002),
    putIv: r4(iv + 0.002),
    cpSpread: index ? null : r4((rand() - 0.6) * 0.01),
    iv25Put: r4(iv + skew * 0.7),
    iv25Call: r4(iv - skew * 0.3),
    skew25: r4(skew),
    maxPain: atmStrike + step * Math.round((rand() - 0.5) * 4),
    callWall: wall(1),
    callWallOi: Math.round(callOi * (0.08 + rand() * 0.05)),
    putWall: wall(-1),
    putWallOi: Math.round(putOi * (0.08 + rand() * 0.05)),
    callOi,
    putOi,
    pcrOi: r4(putOi / callOi),
    strikes: index ? 80 : 30,
    liquidStrikes: index ? 60 : 22,
    flags: index ? ["FORWARD_PARITY"] : [],
  };
}

/** Every session's summary for one underlying (oldest first), ivPercentile over the trailing 365 days. */
function optionSeries(symbol) {
  const cached = optionCache.get(symbol);
  if (cached) return cached;
  const index = OPTION_INDICES.includes(symbol);
  const rand = random(hash(`${symbol}:options`));
  const base = index ? 0.12 + rand() * 0.04 : 0.22 + rand() * 0.16;
  let logIv = Math.log(base);
  const bars = daily(symbol);
  const lot = index ? 25 : lotFor(symbol);
  const rows = bars.map((bar, i) => {
    // Mean-reverting log IV with the odd shock: fear spikes and decays.
    logIv += 0.04 * (Math.log(base) - logIv) + (rand() - 0.5) * 0.08 + (rand() < 0.01 ? 0.35 : 0);
    const iv30 = Math.min(1.2, Math.max(0.06, Math.exp(logIv)));
    const [nearExpiry, nextExpiry] = expiriesAfter(bar.t, index);
    const nearDays = (nearExpiry - bar.t) / DAY;
    // Near-term IV moves more than the 30-day point; usually a little below it when calm.
    const nearIv = Math.max(0.05, iv30 * (1 + (iv30 / base - 1) * 0.3 - 0.02 + (rand() - 0.5) * 0.04) * (nearDays < 5 ? 1.05 : 1));
    const nextIv = Math.max(0.05, iv30 * (1 + (rand() - 0.5) * 0.03));
    const near = optionLeg(bar.t, nearExpiry, bar.c, withResults(symbol, bar.t, nearExpiry, nearIv), index, rand, 0.065);
    const next = optionLeg(bar.t, nextExpiry, bar.c, withResults(symbol, bar.t, nextExpiry, nextIv), index, rand, 0.065);
    const callVolume = Math.round((index ? 4e6 : 4e4) * (0.4 + rand()));
    const putVolume = Math.round(callVolume * (0.6 + rand() * 0.7));
    const callOi = Math.round((near.callOi + next.callOi) * 1.15);
    const putOi = Math.round((near.putOi + next.putOi) * 1.15);
    const optionShares = (callVolume + putVolume) * lot;
    const stockVolume = index ? null : bar.v;
    return {
      date: iso(bar.t),
      day: bar.t,
      ticker: symbol,
      kind: index ? "index" : "stock",
      spot: bar.c,
      lot,
      lotEstimated: false,
      expiries: index ? 6 : 3,
      callOi,
      putOi,
      callChgOi: Math.round(callOi * (rand() - 0.5) * 0.08),
      putChgOi: Math.round(putOi * (rand() - 0.5) * 0.08),
      callVolume,
      putVolume,
      pcrOi: r4(putOi / callOi),
      pcrVolume: r4(putVolume / callVolume),
      optionShares,
      stockVolume,
      optionToStock: stockVolume ? r4(optionShares / stockVolume) : null,
      iv30: r4(iv30),
      ivPercentile: null,
      flags: [],
      near,
      next,
      i,
    };
  });
  // The hub's ivPercentile: the share of the 365 days up to and including the day whose iv30 was lower (null with under 60).
  let start = 0;
  for (const [end, row] of rows.entries()) {
    while (rows[start].day <= row.day - 365 * DAY) start += 1;
    const window = rows.slice(start, end + 1);
    row.ivPercentile = window.length < 60 ? null : Math.round((1000 * window.filter((other) => other.iv30 < row.iv30).length) / window.length) / 10;
    delete row.i;
  }
  optionCache.set(symbol, rows);
  return rows;
}

const OPTIONS_SPAN = { knownFrom: iso(SESSIONS[0]), knownFromDay: SESSIONS[0], lastDate: iso(LAST_SESSION), lastDay: LAST_SESSION };
const notReady = (res) => send(res, 503, { error: "No option summaries are stored yet: they come with the evening's F&O bhavcopy, and `hub data nse-history --only options` reads the archive.", code: "not_ready" });
const dateParam = (value) => (value ? Date.parse(`${value}T00:00:00Z`) : NaN);


// ------------------------------------------------------------------ value screen data (market-data-hub#65)

/** The companies with statements: symbol → [sector, industry]. */
const VALUE_COMPANIES = {
  TCS: ["Technology", "Information Technology Services"],
  INFY: ["Technology", "Information Technology Services"],
  HCLTECH: ["Technology", "Information Technology Services"],
  ITC: ["Consumer Defensive", "Tobacco"],
  COALINDIA: ["Energy", "Thermal Coal"],
  ONGC: ["Energy", "Oil & Gas Integrated"],
  HEROMOTOCO: ["Consumer Cyclical", "Auto Manufacturers"],
  TITAN: ["Consumer Cyclical", "Luxury Goods"],
  LUPIN: ["Healthcare", "Drug Manufacturers - Specialty & Generic"],
  SUNPHARMA: ["Healthcare", "Drug Manufacturers - Specialty & Generic"],
  LT: ["Industrials", "Engineering & Construction"],
  SBIN: ["Financial Services", "Banks - Regional"],
  HDFCBANK: ["Financial Services", "Banks - Regional"],
  AXISBANK: ["Financial Services", "Banks - Regional"],
  // The Dip finder's demo (see shapeDip): pulled back onto its rising 200-day average.
  ASTRAL: ["Industrials", "Building Products & Equipment"],
};
/** Market-tab indices, plus two theme indices (the value screen prices its themes by them). */
const VALUATION_NAMES = ["Nifty 50", "Nifty Next 50", "Nifty Bank", "Nifty IT", "Nifty India Digital", "Nifty Healthcare Index"];
const CRORE = 1e7;
const fundamentalsCache = new Map();

/** Fiscal years to March 2026 and quarters to Sep 2026, scaled to the stock's last close: P/E 8–35, ROE 12–30%. */
function fundamentalsOf(symbol) {
  if (fundamentalsCache.has(symbol)) return fundamentalsCache.get(symbol);
  const rand = random(hash(`${symbol}:fundamentals`));
  const [sector, industry] = VALUE_COMPANIES[symbol];
  const bank = sector === "Financial Services";
  const price = daily(symbol).at(-1).c;
  const shares = Math.round(((3e12 + rand() * 6e12) / price) / 1000) * 1000;
  const profit = (price * shares) / (8 + rand() * 27);
  const growth = 0.02 + rand() * 0.15;
  const roe = 0.12 + rand() * 0.18;
  const margin = bank ? 0.2 : 0.08 + rand() * 0.15;
  const fy = (k) => {
    const ni = profit / (1 + growth) ** (k + 0.5);
    const revenue = ni / margin;
    const equity = ni / roe;
    const assets = equity * (bank ? 10 : 1.6);
    const ebit = ni * (bank ? 1.3 : 1.4);
    const ocf = ni * (0.9 + rand() * 0.4);
    const capex = -ni * (0.2 + rand() * 0.2);
    const r = (value) => Math.round(value);
    return {
      revenue: r(revenue), grossProfit: bank ? null : r(revenue * 0.45), ebit: bank ? null : r(ebit), operatingIncome: r(ebit), unusualItems: 0,
      pretaxIncome: r(ni * 1.33), taxProvision: r(ni * 0.33), netIncome: r(ni), interestExpense: r(bank ? ni * 3 : ebit / (5 + rand() * 25)),
      sga: r(revenue * 0.1), depreciation: r(revenue * 0.03), dilutedEps: Math.round((ni / shares) * 100) / 100,
      totalAssets: r(assets), currentAssets: bank ? null : r(assets * 0.4), currentLiabilities: bank ? null : r(assets * 0.2), equity: r(equity),
      totalDebt: r(equity * (bank ? 1.5 : rand() * 0.6)), longTermDebt: r(equity * 0.2), cash: r(equity * 0.1), receivables: bank ? null : r(revenue * 0.12),
      netPpe: r(assets * (bank ? 0.02 : 0.3)), sharesOutstanding: shares,
      operatingCashFlow: r(ocf), capex: r(capex), freeCashFlow: r(ocf + capex), dividendsPaid: r(-ni * (0.2 + rand() * 0.4)), buybacks: bank ? 0 : r(-ni * rand() * 0.1),
    };
  };
  const annual = [0, 1, 2, 3, 4].map((k) => {
    const end = Date.UTC(2026 - k, 2, 31);
    return { end, availableFrom: end + 60 * DAY, estimated: true, values: fy(k) };
  });
  const quarterEnds = [Date.UTC(2026, 8, 30), Date.UTC(2026, 5, 30), Date.UTC(2026, 2, 31), Date.UTC(2025, 11, 31), Date.UTC(2025, 8, 30), Date.UTC(2025, 5, 30), Date.UTC(2025, 2, 31), Date.UTC(2024, 11, 31)];
  const quarterly = quarterEnds.map((end, i) => {
    const values = Object.fromEntries(Object.entries(fy(Math.floor(i / 4) - 0.5)).map(([name, value]) => [name, value === null || name === "sharesOutstanding" || name === "dilutedEps" ? value : Math.round(value / 4)]));
    // The quarter that ends the fiscal year (March) is due with the annual results: 60 days, not 45.
    return { end, availableFrom: end + (new Date(end).getUTCMonth() === 2 ? 60 : 45) * DAY, estimated: true, values };
  });
  const company = {
    symbol, name: `${symbol} Ltd`, sector, industry, currency: "INR", reportedIn: "INR", fetchedAt: iso(LAST_SESSION),
    quote: { marketCap: Math.round(price * shares), trailingDividendYield: Math.round((0.005 + rand() * 0.04) * 10000) / 10000, sharesOutstanding: shares },
    annual, quarterly,
  };
  fundamentalsCache.set(symbol, company);
  return company;
}

/** A company as /v1/fundamentals(/latest) answers on `asOf`: periods public by then, newest first; `estimated` only on the per-symbol endpoint. */
function companyAsOf(symbol, asOf, latest) {
  const company = fundamentalsOf(symbol);
  const periods = (list, max) => list.filter((period) => period.availableFrom <= asOf).slice(0, latest ? max : undefined).map((period) => ({ end: iso(period.end), availableFrom: iso(period.availableFrom), ...(latest ? {} : { estimated: true }), values: period.values }));
  return { ...company, annual: periods(company.annual, 5), quarterly: periods(company.quarterly, 8) };
}

/** The asked day (YYYY-MM-DD, default the last session) as a day key, never after the last session. */
const valueDay = (raw) => Math.min(LAST_SESSION, raw ? Date.parse(`${raw}T00:00:00Z`) : LAST_SESSION);

function liquidity(asOf, minCr) {
  const session = SESSIONS.filter((t) => t <= asOf).at(-1);
  const rows = Object.keys(VALUE_COMPANIES).flatMap((symbol) => {
    const bars = daily(symbol).filter((bar) => bar.t <= session);
    const last = bars.at(-1);
    const traded = bars.slice(-60).map((bar) => (bar.c * bar.v) / CRORE).sort((a, b) => a - b);
    const turnoverCr = Math.round(((traded[(traded.length - 1) >> 1] + traded[traded.length >> 1]) / 2) * 100) / 100;
    return turnoverCr >= minCr ? [{ symbol, series: "EQ", close: last.c, turnoverCr, sessions: bars.length, delivPct: last.dp }] : [];
  });
  return { asOf: iso(session), rows: rows.sort((a, b) => b.turnoverCr - a.turnoverCr || (a.symbol < b.symbol ? -1 : 1)) };
}

/** Daily P/E (a slow seeded walk), P/B and dividend yield of an index on every session. */
function valuationSeries(name, from, to) {
  const rand = random(hash(`${name}:valuation`));
  let pe = 18 + rand() * 6;
  const days = [];
  const out = { days, pe: [], pb: [], dy: [] };
  for (const t of SESSIONS) {
    pe = Math.min(32, Math.max(12, pe * (1 + (rand() - 0.5) * 0.02)));
    if (t < from || t > to) continue;
    days.push(iso(t));
    out.pe.push(Math.round(pe * 100) / 100);
    out.pb.push(Math.round(pe * 0.16 * 100) / 100);
    out.dy.push(Math.round((30 / pe) * 100) / 100);
  }
  return out;
}

// ------------------------------------------------------------------ server

function send(res, status, body, headers = {}) {
  res.writeHead(status, { "Content-Type": "application/json", ...headers });
  res.end(JSON.stringify(body));
}

const notFound = (res, message = "not found") => send(res, 404, { error: message, code: "not_found" });

function symbolsParam(url) {
  return (url.searchParams.get("symbols") ?? "")
    .split(",")
    .map((symbol) => symbol.trim().toUpperCase())
    .filter(Boolean);
}

const STATUS = {
  healthy: true,
  problems: [],
  warnings: [],
  service: "market-data-hub",
  version: "0.0.0-e2e-stub",
  uptimeSec: 1,
  key: { name: "tradex-e2e", scopes: ["history", "live", "fo"] },
  broker: { configured: true, connected: true, ownsConnection: true, lastLoginError: null, budget: { plan: "standard", usedToday: 42, dayCap: 5_000, usedThisMinute: 0, minuteCap: 50, strikes: 0 } },
  data: {
    cashBhav: { lastSession: iso(LAST_SESSION), lastSuccessAt: LAST_SESSION, count: FNO.length },
    foBhav: { lastSession: iso(LAST_SESSION), lastSuccessAt: LAST_SESSION, count: FNO.length },
    lots: { lastSuccessAt: LAST_SESSION, count: FNO.length },
    candles: [{ tf: "1d", series: FNO.length, candles: FNO.length * SESSIONS.length, lastSession: iso(LAST_SESSION) }],
  },
  live: { enabled: true, running: true, feed: { mode: "socket", socket: "connected", socketSymbols: 0, polledSymbols: 0, capacity: 100, lastTickAt: null, reconnects: 0 } },
};

const routes = {
  "/v1/status": (url, res) => send(res, 200, STATUS),

  "/v1/candles": (url, res) => {
    const symbol = (url.searchParams.get("symbol") ?? "").toUpperCase();
    const tf = url.searchParams.get("tf") ?? "1d";
    const from = asOfFrozen(Number(url.searchParams.get("from") ?? 0));
    const toRaw = url.searchParams.get("to");
    const to = toRaw ? asOfFrozen(Number(toRaw)) : Number.MAX_SAFE_INTEGER;
    if (!known(symbol)) return send(res, 400, { error: "bad symbol", code: "bad_request" });
    const all = longCandles(symbol, tf, from);
    if (!all) return send(res, 400, { error: `unknown tf ${tf}`, code: "bad_request" });
    const candles = all.filter((bar) => bar.t >= from && bar.t <= to);
    const dailyTf = tf === "1d" || tf === "1w";
    send(res, 200, { symbol, tf, from, to: all.at(-1).t, complete: true, coverage: { from: all[0].t, to: all.at(-1).t }, liveThrough: null, ...(dailyTf ? { sources: sourcesOf(symbol, candles) } : {}), candles });
  },

  "/v1/candles/batch": (url, res) => {
    const tf = url.searchParams.get("tf") === "1w" ? "1w" : "1d";
    const from = asOfFrozen(Number(url.searchParams.get("from") ?? 0));
    const to = Number(url.searchParams.get("to") ?? Number.MAX_SAFE_INTEGER);
    const series = {};
    const unknown = [];
    for (const symbol of symbolsParam(url)) {
      if (!known(symbol)) {
        unknown.push(symbol);
        continue;
      }
      const all = longCandles(symbol, tf, from);
      const candles = all.filter((bar) => bar.t >= from && bar.t <= to);
      series[symbol] = { complete: true, coverage: { from: all[0].t, to: all.at(-1).t }, sources: sourcesOf(symbol, candles), candles };
    }
    send(res, 200, { tf, from, to: Math.min(to, LAST_SESSION), series, queued: [], unknown });
  },

  "/v1/quotes": (url, res) => {
    const symbols = symbolsParam(url);
    send(res, 200, { quotes: symbols.filter(known).map(quote), missing: symbols.filter((symbol) => !known(symbol)) });
  },

  "/v1/stream": (url, res, req) => {
    res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache", Connection: "keep-alive" });
    res.write(`retry: 3000\nevent: status\ndata: ${JSON.stringify(STATUS.live.feed)}\n\n`);
    res.write(`event: snapshot\ndata: ${JSON.stringify({ quotes: symbolsParam(url).filter(known).map(quote), missing: [] })}\n\n`);
    const heartbeat = setInterval(() => res.write(": ping\n\n"), 15_000);
    req.on("close", () => clearInterval(heartbeat));
  },

  "/v1/universe/fno": (url, res) => send(res, 200, { name: "fno", source: "e2e-stub", asOf: iso(LAST_SESSION), count: FNO.length, members: FNO.map((symbol) => ({ symbol, name: "", industry: "" })) }),

  "/v1/lots": (url, res) => send(res, 200, { source: "e2e-stub", fetchedAt: LAST_SESSION, count: FNO.length, lots: Object.fromEntries(FNO.map((symbol) => [symbol, lotFor(symbol)])) }),

  "/v1/fo/ban": (url, res) => send(res, 200, { tradeDate: iso(LAST_SESSION), symbols: ["VEDL"], fetchedAt: LAST_SESSION, current: true }),

  "/v1/results-calendar": (url, res) => {
    const from = url.searchParams.get("from") ?? iso(LAST_SESSION);
    const to = url.searchParams.get("to") ?? iso(LAST_SESSION + 60 * DAY);
    const symbol = (url.searchParams.get("symbol") ?? "").toUpperCase();
    const events = (symbol ? RESULTS[symbol] ?? [] : [])
      .filter((date) => date >= from && date <= to)
      .map((date) => ({ symbol, date, day: Date.parse(`${date}T00:00:00Z`), company: `${symbol} Limited`, purpose: "Financial Results" }));
    send(res, 200, { from, to, asOf: iso(LAST_SESSION), fetchedAt: LAST_SESSION, events });
  },

  "/v1/fo/oi/day": (url, res) => send(res, 200, oiDay()),

  "/v1/calendar": (url, res) => {
    const from = url.searchParams.get("from") ?? "2026-01-01";
    const to = url.searchParams.get("to") ?? "2026-12-31";
    send(res, 200, { from, to, today: iso(LAST_SESSION + DAY), tradingToday: false, listedYears: [], lists: [], tradingDays: tradingDays(from, to), holidays: [], specialSessions: [] });
  },

  "/v1/adjustments/batch": (url, res) => {
    const series = {};
    for (const symbol of symbolsParam(url)) if (known(symbol) && !INDICES.has(symbol)) series[symbol] = { current: symbol, factors: ADJUSTMENTS[symbol] ?? [] };
    send(res, 200, { derivedAt: LAST_SESSION, series });
  },

  "/v1/fo/members": (url, res) => {
    const from = asOfFrozen(Date.parse(`${url.searchParams.get("from")}T00:00:00Z`));
    const to = Date.parse(`${url.searchParams.get("to")}T00:00:00Z`);
    if (!Number.isFinite(from) || !Number.isFinite(to)) return send(res, 400, { error: "from and to are required", code: "bad_request" });
    const days = SESSIONS.filter((t) => t >= from && t <= to).map((t) => ({ date: iso(t), day: t, symbols: FNO }));
    send(res, 200, { from: iso(from), to: iso(to), days });
  },

  "/v1/options/summary": (url, res) => {
    const symbol = (url.searchParams.get("symbol") ?? "").toUpperCase();
    if (!symbol) return send(res, 400, { error: "symbol is required: an NSE ticker or index such as SBIN or NIFTY.", code: "bad_request" });
    if (symbol === OPTIONS_NOT_READY) return notReady(res);
    const toAsked = dateParam(url.searchParams.get("to"));
    const to = Number.isFinite(toAsked) ? toAsked : LAST_SESSION + DAY;
    const fromAsked = dateParam(url.searchParams.get("from"));
    // "The last year" from the real clock, as it would have been at FROZEN_NOW (see asOfFrozen).
    const from = Number.isFinite(fromAsked) ? (Number.isFinite(toAsked) && toAsked < LAST_SESSION ? fromAsked : asOfFrozen(fromAsked)) : to - 365 * DAY;
    const days = OPTION_UNDERLYINGS.includes(symbol) ? optionSeries(symbol).filter((row) => row.day >= from && row.day <= to) : [];
    send(res, 200, { symbol, from: iso(from), to: iso(to), ...OPTIONS_SPAN, days });
  },

  "/v1/options/day": (url, res) => {
    const asked = dateParam(url.searchParams.get("date"));
    const kind = url.searchParams.get("kind");
    const day = SESSIONS.filter((t) => !Number.isFinite(asked) || t <= asked).at(-1);
    if (day === undefined) return notFound(res, `No option summaries stored on or before ${url.searchParams.get("date")}.`);
    const rows = OPTION_UNDERLYINGS.filter((symbol) => symbol !== OPTIONS_NOT_READY)
      .map((symbol) => ({ symbol, ...optionSeries(symbol).find((row) => row.day === day) }))
      .filter((row) => !kind || row.kind === kind);
    send(res, 200, { date: iso(day), day, count: rows.length, rows });
  },

  "/v1/fundamentals/latest": (url, res) => {
    const asOf = valueDay(url.searchParams.get("asOf"));
    const asked = symbolsParam(url);
    const symbols = asked.length ? asked.filter((symbol) => VALUE_COMPANIES[symbol]) : Object.keys(VALUE_COMPANIES);
    send(res, 200, { asOf: iso(asOf), companies: symbols.map((symbol) => companyAsOf(symbol, asOf, true)) });
  },

  "/v1/fundamentals": (url, res) => {
    const asOf = valueDay(url.searchParams.get("asOf"));
    const asked = symbolsParam(url);
    if (!asked.length) return send(res, 400, { error: "symbols is required (comma-separated NSE tickers); /v1/fundamentals/latest lists every company.", code: "bad_request" });
    send(res, 200, { asOf: iso(asOf), companies: asked.filter((symbol) => VALUE_COMPANIES[symbol]).map((symbol) => companyAsOf(symbol, asOf, false)), missing: asked.filter((symbol) => !VALUE_COMPANIES[symbol]) });
  },

  "/v1/market/liquidity": (url, res) => send(res, 200, liquidity(valueDay(url.searchParams.get("asOf")), Number(url.searchParams.get("minCr") || 0))),

  "/v1/indices/valuations": (url, res) => {
    const names = (url.searchParams.get("names") ?? "").split(",").map((name) => name.trim()).filter(Boolean);
    const from = url.searchParams.get("from") ? Date.parse(`${url.searchParams.get("from")}T00:00:00Z`) : 0;
    const to = valueDay(url.searchParams.get("to"));
    const wanted = names.length ? names.filter((name) => VALUATION_NAMES.includes(name)) : VALUATION_NAMES;
    send(res, 200, { series: Object.fromEntries(wanted.map((name) => [name, valuationSeries(name, from, to)])) });
  },

  "/v1/corporate-actions": (url, res) => send(res, 200, { from: url.searchParams.get("from"), to: url.searchParams.get("to"), asOf: iso(LAST_SESSION), actions: [] }),

  "/v1/fo/contracts": (url, res) => {
    const symbol = (url.searchParams.get("symbol") ?? "").toUpperCase();
    if (!FNO.includes(symbol)) return notFound(res, `${symbol} has no futures`);
    send(res, 200, {
      symbol,
      asOf: iso(LAST_SESSION),
      lot: lotFor(symbol),
      contracts: [
        { ticker: `${symbol}26NOVFUT`, expiry: NEAR_EXPIRY, kind: "near" },
        { ticker: `${symbol}26DECFUT`, expiry: NEXT_EXPIRY, kind: "next" },
      ],
    });
  },
};

function livePrices(req, res) {
  if (req.method === "DELETE") {
    LIVE.clear();
    return send(res, 200, { ok: true });
  }
  if (req.method !== "POST") return notFound(res);
  let body = "";
  req.on("data", (chunk) => (body += chunk));
  req.on("end", () => {
    try {
      const { symbol, ltp } = JSON.parse(body);
      if (!known(String(symbol).toUpperCase()) || !(Number(ltp) > 0)) return send(res, 400, { error: "symbol and ltp", code: "bad_request" });
      LIVE.set(String(symbol).toUpperCase(), Number(ltp));
      send(res, 200, { ok: true });
    } catch {
      send(res, 400, { error: "bad json", code: "bad_request" });
    }
  });
}

const server = createServer((req, res) => {
  const url = new URL(req.url ?? "/", `http://${req.headers.host ?? "localhost"}`);
  if (url.pathname === "/health") return send(res, 200, { ok: true });
  if (req.headers.authorization !== `Bearer ${KEY}`) return send(res, 401, { error: "bad key", code: "unauthorized" });
  if (url.pathname === "/__e2e/quotes") return livePrices(req, res);
  const route = routes[url.pathname];
  if (!route || req.method !== "GET") return notFound(res);
  try {
    route(url, res, req);
  } catch (error) {
    send(res, 500, { error: String(error), code: "internal" });
  }
});

server.listen(PORT, "127.0.0.1", () => console.log(`Stub Market Data Hub on http://127.0.0.1:${PORT}`));
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => server.close(() => process.exit(0)));
