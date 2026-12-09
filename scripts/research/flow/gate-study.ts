// The Flow research-gate study (docs/research/flow-gate.md, Addendum A). Two steps:
//
//   1. replay: rebuild every session's boards from the hub database with the pure engine
//      (src/core/flow/replay.ts), score each pick (scoreFlowPick) and write one JSON line per
//      session — coverage, events known, and the picks with their outcome and filter inputs.
//      Day by day: only one session's bars (plus ~35 days of history) are in memory at a time.
//
//        npx jiti scripts/research/flow/gate-study.ts replay --from 2025-12-11 --to 2026-12-09 \
//          --out <dir> [--workers 6] [--ban <dir of fo_secban_DDMMYYYY.csv>] [--universe <fno.json>]
//
//   2. analyze: the registered statistics for every variant and sample, and the v1 verdict.
//
//        npx jiti scripts/research/flow/gate-study.ts analyze --in <dir> --out docs/research/flow-gate-results.json
//
// Read-only: the hub database is opened through an immutable URI (never written), nothing calls
// the broker. HUB_DB overrides the database path.
import { spawn } from "node:child_process";
import { readFileSync, readdirSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { replayFlowDay, replaySessionStart } from "../../../src/core/flow/replay";
import { scoreFlowPick } from "../../../src/core/flow/score";
import { avgMoveFromDaily } from "../../../src/core/flow/strength";
import { clusteredMean, deflatedSharpes, type ClusteredMean } from "../../../src/core/flow/gateStats";
import { gateVerdict, hypotheses, isSufficient, V1_SUFFICIENCY, type GateSufficiency } from "../../../src/core/flow/retest";
import { FLOW_ENGINE_VERSION, type FlowEvent, type FlowReference, type FlowPickRecord } from "../../../src/core/flow/types";
import { median } from "../../../src/core/value/stats";
import type { Bar, DailyBar } from "../../../src/core/types";

const DAY = 86_400_000;
const FIVE = 300_000;
const DB_PATH = process.env.HUB_DB ?? "/Users/ice-009/Desktop/market-data-hub/data/hub.db";
const iso = (day: number) => new Date(day).toISOString().slice(0, 10);
const SCRIPT = process.argv.find((a) => a.endsWith("gate-study.ts"));
const arg = (name: string, fallback?: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : fallback;
};

function openHub() {
  return new DatabaseSync(`file://${DB_PATH}?immutable=1`, { readOnly: true });
}

// ── Step 1: replay ───────────────────────────────────────────────────────────

export interface StudyPick {
  id: string;
  symbol: string;
  side: "bull" | "bear";
  at: string; // HH:MM IST
  rank: number;
  strength: number;
  z: number;
  s1: number;
  t1: number | null;
  atr: number | null;
  blockHeight: number | null;
  niftyAgrees: boolean | null;
  relVolume: number | null;
  /** False when scoreFlowPick could not score it (incomplete path). */
  scored: boolean;
  filled: boolean;
  result: string | null;
  r10: number | null;
  r15: number | null;
  twinR: number | null;
  /** A member missing from the board could have been stronger than this pick (daily-bar bound). */
  outrankable: boolean;
}

export interface StudySession {
  date: string;
  day: number;
  members: number;
  covered: number;
  missing: string[];
  banKnown: boolean;
  prOk: boolean;
  strict: boolean;
  niftyBars: number;
  boards: number;
  picks: StudyPick[];
}

function loadBan(dir: string | undefined) {
  const ban = new Map<number, Set<string>>();
  if (!dir || !existsSync(dir)) return ban;
  for (const file of readdirSync(dir)) {
    const m = /^fo_secban_(\d{2})(\d{2})(\d{4})\.csv$/.exec(file);
    if (!m) continue;
    const text = readFileSync(path.join(dir, file), "utf8");
    const header = /Trade Date (\d{2})-([A-Z]{3})-(\d{4})/i.exec(text);
    const day = Date.UTC(+m[3], +m[2] - 1, +m[1]);
    if (header && Date.parse(`${header[1]} ${header[2]} ${header[3]} UTC`) !== day) throw new Error(`ban file ${file} is for another trade date`);
    const symbols = text.split(/\r?\n/).slice(1).map((line) => line.split(",")[1]?.trim()).filter((s): s is string => !!s);
    ban.set(day, new Set(symbols));
  }
  return ban;
}

function loadSectors(universeFile: string | undefined) {
  const sectors = new Map<string, string>();
  const csv = path.join(process.cwd(), "data", "universe", "nifty500.csv");
  if (existsSync(csv)) {
    for (const line of readFileSync(csv, "utf8").split(/\r?\n/).slice(1)) {
      const cols = line.split(",");
      if (cols.length >= 3 && cols[2]?.trim()) sectors.set(cols[2].trim().toUpperCase(), cols[1].trim());
    }
  }
  if (universeFile && existsSync(universeFile)) {
    const u = JSON.parse(readFileSync(universeFile, "utf8")) as { members: Array<{ symbol: string; industry: string }> };
    for (const m of u.members) if (m.industry) sectors.set(m.symbol, m.industry);
  }
  return sectors;
}

type Row = Record<string, number | string | null>;

async function replay() {
  const from = Date.parse(arg("from")! + "T00:00:00Z");
  const to = Date.parse(arg("to")! + "T00:00:00Z");
  const out = arg("out")!;
  const workers = Number(arg("workers", "1"));
  mkdirSync(out, { recursive: true });
  const db = openHub();
  const sessions = (db.prepare("select distinct day from fo_futures where day between ? and ? order by day").all(from, to) as Row[])
    .map((r) => Number(r.day))
    // Regular sessions open at 09:15 (the Sunday budget session of 1 Feb 2026 did; the evening
    // Muhurat session of 8 Nov 2026 did not and is excluded).
    .filter((d) => db.prepare("select 1 from candles where symbol = 'RELIANCE' and tf = '5m' and t = ?").get(replaySessionStart(d)) !== undefined);
  if (!sessions.length) {
    console.error("No regular sessions in this window.");
    db.close();
    return;
  }
  if (!process.env.FLOW_STUDY_WORKER) {
    // The data revision read: when, and how many stored 5-minute bars the database held.
    const bars5m = Number((db.prepare("select sum(count) as n from series where tf = '5m'").get() as Row).n);
    writeFileSync(path.join(out, "meta.json"), JSON.stringify({ runAt: new Date().toISOString(), bars5m, sessions: sessions.length }) + "\n");
  }
  db.close();
  if (workers > 1 && !process.env.FLOW_STUDY_WORKER) {
    const chunk = Math.ceil(sessions.length / workers);
    const jobs = [];
    for (let w = 0; w < workers; w++) {
      const part = sessions.slice(w * chunk, (w + 1) * chunk);
      if (!part.length) continue;
      const args = ["replay", "--from", iso(part[0]), "--to", iso(part.at(-1)!), "--out", out, "--ban", arg("ban", "")!, "--universe", arg("universe", "")!];
      jobs.push(new Promise<void>((resolve, reject) => {
        const child = spawn(path.join(process.cwd(), "node_modules", ".bin", "jiti"), [SCRIPT!, ...args], { env: { ...process.env, FLOW_STUDY_WORKER: "1" }, stdio: "inherit" });
        child.on("exit", (code) => (code === 0 ? resolve() : reject(new Error(`worker ${w} exited ${code}`))));
      }));
    }
    await Promise.all(jobs);
    return;
  }
  const lines = replayRange(sessions, arg("ban"), arg("universe"));
  writeFileSync(path.join(out, `sessions-${iso(sessions[0])}.jsonl`), lines.map((l) => JSON.stringify(l)).join("\n") + "\n");
}

function replayRange(sessions: number[], banDir: string | undefined, universeFile: string | undefined): StudySession[] {
  const db = openHub();
  const ban = loadBan(banDir);
  // Days without a ban file: the hub's own stored lists (fo_ban, kept since Nov 2026). Files win.
  for (const r of db.prepare("select trade_date, symbols from fo_ban where trade_date between ? and ?").all(sessions[0], sessions.at(-1)!) as Row[]) {
    if (!ban.has(Number(r.trade_date))) ban.set(Number(r.trade_date), new Set(JSON.parse(String(r.symbols)) as string[]));
  }
  const sectors = loadSectors(universeFile);
  const allDays = (db.prepare("select distinct day from fo_futures where day >= ? order by day").all(sessions[0] - 10 * DAY) as Row[]).map((r) => Number(r.day));
  const holidays = new Set((db.prepare("select day from calendar_days where kind = 'holiday'").all() as Row[]).map((r) => Number(r.day)));
  const nextSession = (day: number) => {
    const known = allDays.find((d) => d > day);
    if (known !== undefined) return known;
    for (let d = day + DAY; ; d += DAY) { const w = new Date(d).getUTCDay(); if (w !== 0 && w !== 6 && !holidays.has(d)) return d; }
  };
  const prOk = new Set((db.prepare("select day from nse_days where dataset = 'pr' and status = 'ok' and day between ? and ?").all(sessions[0], sessions.at(-1)!) as Row[]).map((r) => Number(r.day)));
  // Ban lists, results and corporate actions name a stock as it was called that day; the hub's
  // F&O and candle tables use today's ticker. Map today's ticker to its earlier names.
  const aliases = new Map<string, string[]>();
  for (const r of db.prepare("select old_symbol, new_symbol from symbol_changes where day >= ?").all(sessions[0] - 400 * DAY) as Row[]) {
    aliases.set(String(r.new_symbol), [...(aliases.get(String(r.new_symbol)) ?? []), String(r.old_symbol)]);
  }
  const names = (symbol: string) => [symbol, ...(aliases.get(symbol) ?? [])];
  const qMembers = db.prepare("select symbol from fo_futures where day = ? order by symbol");
  const qDaily = db.prepare("select t, o, h, l, c, v from candles where symbol = ? and tf = '1d' and t >= ? and t < ? order by t");
  const q5 = db.prepare("select t, o, h, l, c, v from candles where symbol = ? and tf = ? and t >= ? and t < ? order by t");
  const qActions = db.prepare("select symbol from corporate_actions where ex_day = ?");
  const qResults = db.prepare("select symbol, date from results_events where date between ? and ?");
  const toBar = (r: Row): Bar => ({ time: Number(r.t), open: Number(r.o), high: Number(r.h), low: Number(r.l), close: Number(r.c), volume: Number(r.v) });
  const daily = new Map<string, DailyBar[]>();
  const dailyOf = (symbol: string) => {
    let bars = daily.get(symbol);
    if (!bars) {
      bars = (qDaily.all(symbol, sessions[0] - 420 * DAY, sessions.at(-1)! + DAY) as Row[]).map((r) => ({ t: Number(r.t), o: Number(r.o), h: Number(r.h), l: Number(r.l), c: Number(r.c), v: Number(r.v) }));
      daily.set(symbol, bars);
    }
    return bars;
  };
  // Rolling 5-minute store: each symbol's bars from `day − 35 days` (the live server's window).
  const rolling = new Map<string, { loadedTo: number; bars: Bar[] }>();
  const barsFor = (symbol: string, day: number) => {
    const start = replaySessionStart(day);
    const sessionEnd = start + 375 * 60_000;
    let entry = rolling.get(symbol);
    if (!entry) { entry = { loadedTo: day - 35 * DAY, bars: [] }; rolling.set(symbol, entry); }
    if (entry.loadedTo < sessionEnd) {
      const rows = q5.all(symbol, "5m", Math.max(entry.loadedTo, day - 35 * DAY), sessionEnd) as Row[];
      // Keep regular-session bars only (the live store has no post-close bars in its 5m history).
      for (const r of rows) { const b = toBar(r); const m = ((b.time + 19_800_000) % DAY) / 60_000; if (m >= 555 && m < 930) entry.bars.push(b); }
      entry.loadedTo = sessionEnd;
    }
    const cut = entry.bars.findIndex((b) => b.time >= day - 35 * DAY);
    if (cut > 0) entry.bars.splice(0, cut);
    return entry.bars;
  };
  const out: StudySession[] = [];
  for (const day of sessions) {
    const t0 = Date.now();
    const start = replaySessionStart(day);
    const members = (qMembers.all(day) as Row[]).map((r) => String(r.symbol));
    const exDates = new Set((qActions.all(day) as Row[]).map((r) => String(r.symbol)));
    const next = nextSession(day);
    const results = qResults.all(day, next) as Row[];
    const banned = ban.get(day);
    const references: Record<string, FlowReference> = {};
    const bars: Record<string, Bar[]> = {};
    const missing: string[] = [];
    const sessionBars = new Map<string, Bar[]>();
    for (const symbol of members) {
      const history = barsFor(symbol, day);
      const session = history.filter((b) => b.time >= start);
      const complete = session.length === 75 && session[0].time === start && session.every((b, i) => b.time === start + i * FIVE);
      const d = dailyOf(symbol).filter((b) => b.t < day);
      const prev = d.at(-1);
      if (!complete || !prev) { missing.push(symbol); continue; }
      sessionBars.set(symbol, session);
      bars[symbol] = history.slice();
      const avg = avgMoveFromDaily(d);
      const ma = (n: number) => (d.length >= n ? d.slice(-n).reduce((s, b) => s + b.c, 0) / n : null);
      const events: FlowEvent[] = [];
      if (names(symbol).some((n) => banned?.has(n))) events.push({ kind: "fo_ban", note: "F&O ban" });
      if (names(symbol).some((n) => exDates.has(n))) events.push({ kind: "ex_date", note: "Corporate action today" });
      for (const r of results) if (names(symbol).includes(String(r.symbol))) {
        const date = Number(r.date);
        events.push({ kind: date === day ? "results_today" : "results_next", note: "Results " + iso(date) });
      }
      references[symbol] = {
        symbol, sector: sectors.get(symbol) || "Unknown", avgMove: avg.avgMove ?? 0, sessions: avg.sessions,
        prevHigh: prev.h, prevLow: prev.l, prevClose: prev.c, ma20: ma(20), ma50: ma(50), ma200: ma(200), lotSize: null,
        turnoverCr: d.length >= 20 ? median(d.slice(-20).map((b) => (b.v * b.c) / 1e7)) : null, events,
      };
    }
    // NIFTY from its stored 15-minute bars (no 5-minute history), avgMove from its daily bars.
    const niftyBars = (q5.all("NIFTY", "15m", start, start + 375 * 60_000) as Row[]).map(toBar);
    const niftyAvg = avgMoveFromDaily(dailyOf("NIFTY").filter((b) => b.t < day)).avgMove;
    const context = new Map<string, { atr: number | null; blockHeight: number | null }>();
    const { picks, boundaries } = replayFlowDay({
      day, instrument: "cash", gate: null, bars, references,
      nifty: niftyBars.length ? { bars: niftyBars, barMs: 900_000, avgMove: niftyAvg } : null,
      onBoard: (board) => {
        for (const pick of board.picksToday) {
          if (context.has(pick.id)) continue;
          const row = board[pick.side].find((r) => r.symbol === pick.symbol);
          const active = row?.setup?.active;
          context.set(pick.id, { atr: row?.setup?.atr ?? null, blockHeight: active ? active.top - active.bottom : null });
        }
      },
    });
    // Daily-bar bound on a missing member's one-sided strength at any minute of the session.
    const bounds = missing.map((symbol) => {
      const d = dailyOf(symbol);
      const today = d.find((b) => b.t === day);
      const avg = avgMoveFromDaily(d.filter((b) => b.t < day)).avgMove;
      if (!today || !(today.o > 0)) return 0; // did not trade: it could not be on the board
      if (!(avg && avg > 0)) return 0; // no usable avgMove: the engine gives it strength 0
      return Math.max(today.h - today.o, today.o - today.l) / today.o / avg;
    });
    const maxBound = bounds.length ? Math.max(...bounds) : 0;
    const studyPicks = picks.map((pick) => scorePick(pick, sessionBars.get(pick.symbol)!, context.get(pick.id), maxBound));
    const session: StudySession = {
      date: iso(day), day, members: members.length, covered: members.length - missing.length, missing,
      banKnown: ban.has(day), prOk: prOk.has(day), strict: missing.length === 0 && ban.has(day) && prOk.has(day),
      niftyBars: niftyBars.length, boards: boundaries.length, picks: studyPicks,
    };
    out.push(session);
    console.error(`${iso(day)} members ${members.length} covered ${session.covered} picks ${picks.length} (${((Date.now() - t0) / 1000).toFixed(1)}s)`);
  }
  db.close();
  return out;
}

function scorePick(pick: FlowPickRecord, session: Bar[], context: { atr: number | null; blockHeight: number | null } | undefined, maxBound: number): StudyPick {
  const outcome = scoreFlowPick(pick, session);
  const dir = pick.side === "bull" ? 1 : -1;
  const risk = dir * (pick.z - pick.s1);
  const rAt = (cost: number) => (outcome?.exitPrice == null ? null : ((outcome.exitPrice - pick.z) * dir - pick.z * cost) / (risk + pick.z * cost));
  if (outcome?.r != null && Math.abs(rAt(0.001)! - outcome.r) > 1e-9) throw new Error(`cost recomputation disagrees for ${pick.id}`);
  const minute = ((pick.pickedAt + 19_800_000) % DAY) / 60_000;
  return {
    id: pick.id, symbol: pick.symbol, side: pick.side,
    at: `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`,
    rank: pick.rank, strength: pick.strength, z: pick.z, s1: pick.s1, t1: pick.t1,
    atr: context?.atr ?? null, blockHeight: context?.blockHeight ?? null,
    niftyAgrees: pick.tags.niftyAgrees, relVolume: pick.tags.relVolume,
    scored: outcome !== null, filled: outcome?.filled ?? false, result: outcome?.result ?? null,
    r10: outcome?.r ?? null, r15: rAt(0.0015), twinR: outcome?.twinR ?? null,
    outrankable: maxBound > pick.strength,
  };
}

// ── Step 2: analyze ──────────────────────────────────────────────────────────

const VARIANTS: Record<string, { rule: string; keep: (p: StudyPick) => boolean }> = {
  V0: { rule: "Engine v1 as is", keep: () => true },
  V1: { rule: "V0 + block height ≤ 1.5 × ATR", keep: (p) => p.blockHeight !== null && p.atr !== null && p.atr > 0 && p.blockHeight <= 1.5 * p.atr },
  V2: { rule: "V0 + NIFTY agrees", keep: (p) => p.niftyAgrees === true },
  V3: { rule: "V0 + relative volume ≥ 1.5", keep: (p) => p.relVolume !== null && p.relVolume >= 1.5 },
};
const SAMPLES: Record<string, { rule: string; keep: (s: StudySession) => boolean }> = {
  primary: { rule: "every F&O member covered, ban and results known", keep: (s) => s.strict },
  secondary: { rule: "available universe, ban and results known", keep: (s) => s.banKnown && s.prOk },
};
const TRIALS = Object.keys(VARIANTS).length * Object.keys(SAMPLES).length;

const round = (x: number | null, d = 4) => (x === null || !Number.isFinite(x) ? null : Math.round(x * 10 ** d) / 10 ** d);
const cm = (c: ClusteredMean) => ({ n: c.n, days: c.clusters, mean: round(c.mean), t: round(c.t, 2) });

function summarize(sessions: StudySession[], keep: (p: StudyPick) => boolean) {
  const picks = sessions.flatMap((s) => s.picks.filter(keep).map((p) => ({ ...p, day: s.day })));
  const scored = picks.filter((p) => p.scored);
  const filled = scored.filter((p) => p.filled && p.r10 !== null);
  const by = (rows: typeof filled, key: "r10" | "r15") => clusteredMean(rows.map((p) => ({ cluster: p.day, x: p[key]! })));
  const paired = filled.filter((p) => p.twinR !== null);
  const days = sessions.map((s) => s.day).sort((a, b) => a - b);
  const cutoff = days[Math.ceil(days.length / 2) - 1];
  const daily = new Map<number, number>(days.map((d) => [d, 0]));
  for (const p of filled) daily.set(p.day, daily.get(p.day)! + p.r10!);
  const stats = {
    sessions: sessions.length,
    picks: picks.length,
    unscorable: picks.length - scored.length,
    filled: filled.length,
    fillRate: round(scored.length ? filled.length / scored.length : null, 3),
    noFill: scored.length - filled.length,
    hitT1: filled.filter((p) => p.result === "t1").length,
    stopped: filled.filter((p) => p.result === "stop").length,
    timeExit: filled.filter((p) => p.result === "time").length,
    net10: cm(by(filled, "r10")),
    net15: cm(by(filled, "r15")),
    twin: { paired: paired.length, unpaired: filled.length - paired.length, meanTwinR: round(paired.length ? paired.reduce((s, p) => s + p.twinR!, 0) / paired.length : null),
      advantage: cm(clusteredMean(paired.map((p) => ({ cluster: p.day, x: p.r10! - p.twinR! })))) },
    halves: {
      first: { through: days.length ? iso(cutoff) : null, ...cm(by(filled.filter((p) => p.day <= cutoff), "r10")) },
      second: cm(by(filled.filter((p) => p.day > cutoff), "r10")),
    },
    longs: cm(by(filled.filter((p) => p.side === "bull"), "r10")),
    shorts: cm(by(filled.filter((p) => p.side === "bear"), "r10")),
    outrankable: picks.filter((p) => p.outrankable).length,
  };
  return { stats, dailyReturns: days.map((d) => daily.get(d)!) };
}

export function readSessions(dir: string): StudySession[] {
  return readdirSync(dir).filter((f) => f.endsWith(".jsonl")).sort()
    .flatMap((f) => readFileSync(path.join(dir, f), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as StudySession))
    .sort((a, b) => a.day - b.day);
}

/**
 * The registered statistics for every variant and sample, and the verdict under `rule` (V1 for
 * the v1 study; the quarterly floor for a re-test). Exported for scripts/research/flow/retest.ts.
 */
export function analyzeSessions(sessions: StudySession[], meta: { runAt: string; bars5m: number; sessions: number } | null, rule: GateSufficiency = V1_SUFFICIENCY) {
  const results: Record<string, Record<string, ReturnType<typeof summarize>>> = {};
  for (const [sample, s] of Object.entries(SAMPLES)) {
    results[sample] = {};
    for (const [variant, v] of Object.entries(VARIANTS)) results[sample][variant] = summarize(sessions.filter(s.keep), v.keep);
  }
  const keys = Object.entries(results).flatMap(([sample, byVariant]) => Object.keys(byVariant).map((variant) => [sample, variant] as const));
  const dsr = deflatedSharpes(keys.map(([sample, variant]) => results[sample][variant].dailyReturns), TRIALS);
  const table = keys.map(([sample, variant], i) => {
    const rest = results[sample][variant].stats;
    const d = dsr[i];
    return { sample, variant, ...rest, dailySharpe: d && { sr: round(d.sr), sr0: round(d.sr0), skew: round(d.skew, 3), kurt: round(d.kurt, 3), days: d.observations, dsr: round(d.dsr, 4) } };
  });
  const primary = table.find((r) => r.sample === "primary" && r.variant === "V0")!;
  const sufficient = isSufficient(primary, rule);
  const hypothesesBy = Object.fromEntries(table.map((row) => [`${row.sample}/${row.variant}`, hypotheses(row)]));
  const primaryH = hypotheses(primary);
  const verdict = gateVerdict(primary, rule);
  const coverage = sessions.map((s) => ({ date: s.date, members: s.members, covered: s.covered, missing: s.missing.length, banKnown: s.banKnown, prOk: s.prOk, strict: s.strict, niftyBars: s.niftyBars, picks: s.picks.length }));
  const missingDays = new Map<string, number>();
  for (const s of sessions) for (const m of s.missing) missingDays.set(m, (missingDays.get(m) ?? 0) + 1);
  return {
    engineVersion: FLOW_ENGINE_VERSION,
    protocol: "docs/research/flow-gate.md (Addendum A)",
    data: meta && { runAt: meta.runAt, bars5m: meta.bars5m, sessions: meta.sessions },
    window: { from: sessions[0]?.date, to: sessions.at(-1)?.date, sessions: sessions.length },
    trials: TRIALS,
    variants: Object.fromEntries(Object.entries(VARIANTS).map(([k, v]) => [k, v.rule])),
    samples: Object.fromEntries(Object.entries(SAMPLES).map(([k, v]) => [k, { rule: v.rule, sessions: sessions.filter(v.keep).length }])),
    verdict, sufficient, primaryHypotheses: primaryH,
    table,
    hypotheses: hypothesesBy,
    missingMembers: Object.fromEntries([...missingDays].sort((a, b) => b[1] - a[1])),
    coverage,
  };
}

function analyze() {
  const dir = arg("in")!;
  const outFile = arg("out")!;
  const meta = existsSync(path.join(dir, "meta.json")) ? JSON.parse(readFileSync(path.join(dir, "meta.json"), "utf8")) : null;
  const result = analyzeSessions(readSessions(dir), meta);
  writeFileSync(outFile, JSON.stringify(result, null, 1) + "\n");
  console.log(JSON.stringify({ verdict: result.verdict, sufficient: result.sufficient, primaryH: result.primaryHypotheses, window: result.window, samples: result.samples }, null, 1));
}

const command = SCRIPT ? process.argv[process.argv.indexOf(SCRIPT) + 1] : undefined;
if (command === "replay") replay().catch((e) => { console.error(e); process.exit(1); });
else if (command === "analyze") analyze();
else if (SCRIPT) {
  console.error("usage: gate-study.ts replay|analyze …");
  process.exit(1);
}
