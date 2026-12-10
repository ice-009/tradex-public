import type { BlockState, FlowBoard, FlowGateVerdict, FlowLadder, FlowMode, FlowOutcome, FlowReason, FlowRow, FlowSide, IntradaySetup, OiBuildup, SessionPhase } from "@/core/flow/types";
import { FLOW_DEFAULTS } from "@/core/flow/types";
import { FORWARD_MIN_FILLS, type EvidenceSegment } from "@/core/flow/evidence";
import { DAY_MS, isWeekday, istParts, SESSION_OPEN_MIN } from "@/core/market/session";
import type { CheckItem, Tone } from "./kit/logic";

// The Flow tab's pure helpers (issue #130): formatting, the context tags a row
// shows, the status cell, the filters and saved views. No React, no fetching,
// shared by the live and replay views.

// ------------------------------------------------------------------ formatting

const MINUS = "−";

/** 0.0123 → "1.23%"; `signed` adds a "+"; a real minus sign; never "−0". */
export function pct(value: number | null | undefined, digits = 2, signed = false): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "–";
  const text = Math.abs(value * 100).toFixed(digits);
  if (Number(text) === 0) return `${(0).toFixed(digits)}%`;
  return `${value < 0 ? MINUS : signed ? "+" : ""}${text}%`;
}

/** A plain number, fixed digits, real minus sign; "–" for none. */
export function num(value: number | null | undefined, digits = 2): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "–";
  const text = Math.abs(value).toFixed(digits);
  return Number(text) === 0 ? (0).toFixed(digits) : `${value < 0 ? MINUS : ""}${text}`;
}

/** A multiple: 1.84 → "1.84×". */
export const times = (value: number | null | undefined, digits = 2) => (value === null || value === undefined || !Number.isFinite(value) ? "–" : `${num(value, digits)}×`);

/** A price in ₹ with Indian grouping. */
export function price(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "–";
  return value.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

/** IST clock time of an epoch ms: "11:42". */
export function istTime(time: number | null | undefined): string {
  if (time === null || time === undefined || !Number.isFinite(time)) return "–";
  const { minutes } = istParts(time);
  return `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** A day key (UTC midnight of the IST date) → "8 Dec 2026". */
export function dayText(day: number): string {
  const date = new Date(day);
  return `${date.getUTCDate()} ${MONTHS[date.getUTCMonth()]} ${date.getUTCFullYear()}`;
}

export const SIDE_LABEL: Record<FlowSide, string> = { bull: "Bullish", bear: "Bearish" };

export const PHASES: Record<SessionPhase, { label: string; title: string }> = {
  pre: { label: "Pre-open", title: "Before 09:15: the board starts at 09:20" },
  opening_range: { label: "Opening range", title: "09:15–09:30: the opening range is forming; no picks before 09:30" },
  prime: { label: "Prime", title: "09:30–11:30 IST" },
  midday: { label: "Midday", title: "11:30–14:30 IST" },
  last_hour: { label: "Last hour", title: "14:30–15:30: no new entries after 15:15" },
  closed: { label: "Closed", title: "The session is over" },
};

// ------------------------------------------------------------------ tags

export type FlowTagId = "nifty" | "sector" | "trend" | "vwap" | "oi" | "volume";

export interface FlowTagInfo {
  id: FlowTagId;
  /** Chip text. */
  label: string;
  /** What the chip means, for the tooltip. */
  title: string;
}

/** The tags a row can be filtered by, in chip order. */
export const TAG_FILTERS: Array<{ id: FlowTagId; label: string; title: string }> = [
  { id: "nifty", label: "NIFTY agrees", title: "NIFTY's own one-sided move points the same way" },
  { id: "sector", label: "Sector agrees", title: "The sector's average strength has the same sign and ranks in the top/bottom 3" },
  { id: "trend", label: "Daily trend", title: "Above (bullish) or below (bearish) every known daily average: 20, 50 and 200 days" },
  { id: "vwap", label: "VWAP side", title: "Above VWAP on the bullish board, below it on the bearish board" },
  { id: "oi", label: "OI build-up", title: "Futures open interest agrees: long build-up or short covering (bullish), short build-up or long unwinding (bearish)" },
  { id: "volume", label: "Rel vol ≥ 1.5", title: "Volume so far at least 1.5× the usual by this time of day" },
];

const OI_LABEL: Record<OiBuildup, { short: string; long: string }> = {
  long_buildup: { short: "LB", long: "long build-up" },
  short_covering: { short: "SC", long: "short covering" },
  short_buildup: { short: "SB", long: "short build-up" },
  long_unwinding: { short: "LU", long: "long unwinding" },
};
const OI_BULL = new Set<OiBuildup>(["long_buildup", "short_covering"]);

/** Relative volume at or above this counts as heavy (the "volume" tag and filter). */
export const HEAVY_VOLUME = 1.5;

/** The context tags that agree with the row's side (a tag that doesn't agree, or isn't known, is left out). */
export function rowTags(row: FlowRow): FlowTagInfo[] {
  const { tags, side } = row;
  const bull = side === "bull";
  const out: FlowTagInfo[] = [];
  if (tags.niftyAgrees) out.push({ id: "nifty", label: "NIFTY", title: "NIFTY's one-sided move agrees" });
  if (tags.sectorAgrees) out.push({ id: "sector", label: "SECT", title: `${row.sector} is one of the ${bull ? "strongest" : "weakest"} sectors today` });
  const trend = [tags.dailyTrend.above20, tags.dailyTrend.above50, tags.dailyTrend.above200].filter((value): value is boolean => value !== null);
  if (trend.length && trend.every((above) => above === bull)) out.push({ id: "trend", label: "TREND", title: `${bull ? "Above" : "Below"} its ${trend.length === 3 ? "20, 50 and 200" : "known"}-day averages` });
  if (tags.vwapSide === (bull ? "above" : "below"))
    out.push({ id: "vwap", label: "VWAP", title: `${bull ? "Above" : "Below"} VWAP${tags.vwapDistAtr === null ? "" : ` by ${num(tags.vwapDistAtr, 1)} ATR`}` });
  if (tags.oi && OI_BULL.has(tags.oi) === bull) out.push({ id: "oi", label: `OI ${OI_LABEL[tags.oi].short}`, title: `Futures: ${OI_LABEL[tags.oi].long}` });
  if (tags.relVolume !== null && tags.relVolume >= HEAVY_VOLUME) out.push({ id: "volume", label: "VOL", title: `Volume ${times(tags.relVolume, 1)} the usual by this time` });
  return out;
}

// ------------------------------------------------------------------ status, block, distance

export interface StatusCell {
  kind: "pick" | "watch";
  label: string;
  /** Every reason (or the pick's meaning), one per line: the cell's tooltip. */
  title: string;
}

/**
 * The status cell: "PICK #1" for a pick (in watch mode "TOP #1": the board
 * calls nothing a pick until the research gate passes), else the first reason,
 * with every reason in the tooltip.
 */
export function statusCell(row: FlowRow, mode: FlowMode): StatusCell {
  const { status } = row;
  if (status.kind === "pick") {
    const at = istTime(status.pickedAt);
    return mode === "picks"
      ? { kind: "pick", label: `PICK #${status.rank}`, title: `Pick #${status.rank} on the ${SIDE_LABEL[row.side].toLowerCase()} side since ${at}` }
      : { kind: "pick", label: `TOP #${status.rank}`, title: `Passes every check (#${status.rank} on its side since ${at}). Not a pick: the research gate hasn't passed, so this is a watch list.` };
  }
  const reasons = status.reasons;
  return { kind: "watch", label: reasons[0]?.text ?? "watch", title: reasons.length ? reasons.map((reason) => `• ${reason.text}`).join("\n") : "On the board, not a pick" };
}

export type BlockCell = BlockState | "none" | "no_bars";

export const BLOCK_LABEL: Record<BlockCell, { label: string; title: string }> = {
  fresh: { label: "fresh", title: "A fresh 5-minute order block on this side: price hasn't come back to it yet" },
  tested: { label: "tested", title: "Price traded into the block and closed back outside it on the right side" },
  broken: { label: "broken", title: "The latest block on this side broke (a 5-minute close beyond its far edge)" },
  none: { label: "none", title: "No order block on this side yet (no displaced break of structure)" },
  no_bars: { label: "—", title: "No 5-minute bars yet: the stock isn't on the live socket lease" },
};

/** The board-side block's state: the active block, else the latest broken one, else none. */
export function blockCell(row: FlowRow): BlockCell {
  if (!row.setup) return "no_bars";
  if (row.setup.active) return row.setup.active.state;
  const latest = [...row.setup.blocks].reverse().find((block) => block.side === row.side);
  return latest?.state === "broken" ? "broken" : "none";
}

/** Within `atZoneAtr` ATR of Z: the "at zone" mark. */
export const AT_ZONE_ATR = 0.25;
export const atZone = (row: FlowRow) => row.distToZAtr !== null && Math.abs(row.distToZAtr) <= AT_ZONE_ATR;

/** R:R to T1, or null. */
export const rrOf = (row: FlowRow) => row.setup?.ladder?.rr1 ?? null;

/** Rows held back by an event risk or a news gap. */
export const hasEvent = (row: FlowRow) => row.status.kind === "watch" && row.status.reasons.some((reason: FlowReason) => reason.code === "event" || reason.code === "news_gap");

// ------------------------------------------------------------------ filters and views

export interface FlowFilters {
  /** "" = every sector. */
  sector: string;
  /** 0 = any R:R; otherwise rows need a T1 with at least this R:R. */
  minRr: number;
  /** Every one of these tags must agree. */
  tags: FlowTagId[];
  /** Hide rows held back by results, a ban, an ex-date, ASM/GSM or a news gap. */
  hideEvents: boolean;
}

export interface FlowView {
  name: string;
  filters: FlowFilters;
}

export const DEFAULT_FLOW_FILTERS: FlowFilters = { sector: "", minRr: 0, tags: [], hideEvents: false };

export const RR_STEPS = [0, 1, 1.5, 2, 3];

/** Views every user has; saved views come after them. */
export const BUILTIN_VIEWS: FlowView[] = [
  { name: "Everything", filters: DEFAULT_FLOW_FILTERS },
  { name: "Clean setups", filters: { sector: "", minRr: 1.5, tags: [], hideEvents: true } },
  { name: "With the market", filters: { sector: "", minRr: 0, tags: ["nifty", "sector"], hideEvents: true } },
];

export function filterRows(rows: FlowRow[], filters: FlowFilters): FlowRow[] {
  return rows.filter((row) => {
    if (filters.sector && row.sector !== filters.sector) return false;
    if (filters.minRr > 0 && !((rrOf(row) ?? -Infinity) >= filters.minRr)) return false;
    if (filters.hideEvents && hasEvent(row)) return false;
    if (filters.tags.length) {
      const have = new Set(rowTags(row).map((tag) => tag.id));
      if (!filters.tags.every((tag) => have.has(tag))) return false;
    }
    return true;
  });
}

export const filtersActive = (filters: FlowFilters) => Boolean(filters.sector || filters.minRr > 0 || filters.tags.length || filters.hideEvents);

export function sameFilters(a: FlowFilters, b: FlowFilters): boolean {
  return a.sector === b.sector && a.minRr === b.minRr && a.hideEvents === b.hideEvents && a.tags.length === b.tags.length && a.tags.every((tag) => b.tags.includes(tag));
}

/** The view (built-in first, then saved) whose filters are the current ones, or null. */
export function currentView(filters: FlowFilters, saved: FlowView[]): FlowView | null {
  return [...BUILTIN_VIEWS, ...saved].find((view) => sameFilters(view.filters, filters)) ?? null;
}

/** Add or replace a saved view by name (case-insensitive), keeping at most `max`; built-in names are refused. */
export function upsertView(saved: FlowView[], view: FlowView, max = 12): FlowView[] {
  const name = view.name.trim();
  if (!name || BUILTIN_VIEWS.some((builtin) => builtin.name.toLowerCase() === name.toLowerCase())) return saved;
  const rest = saved.filter((entry) => entry.name.toLowerCase() !== name.toLowerCase());
  return [...rest, { name, filters: { ...view.filters, tags: [...view.filters.tags] } }].slice(-max);
}

/** Saved filters read back from storage: anything unexpected falls back to the defaults. */
export function sanitizeFilters(value: unknown): FlowFilters {
  const input = (value ?? {}) as Partial<FlowFilters>;
  const ids = new Set(TAG_FILTERS.map((tag) => tag.id));
  return {
    sector: typeof input.sector === "string" ? input.sector : "",
    minRr: typeof input.minRr === "number" && Number.isFinite(input.minRr) && input.minRr >= 0 ? input.minRr : 0,
    tags: Array.isArray(input.tags) ? input.tags.filter((tag): tag is FlowTagId => ids.has(tag)) : [],
    hideEvents: input.hideEvents === true,
  };
}

export function sanitizeViews(value: unknown): FlowView[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((entry): entry is FlowView => Boolean(entry) && typeof entry.name === "string" && entry.name.trim() !== "")
    .map((entry) => ({ name: entry.name.trim(), filters: sanitizeFilters(entry.filters) }));
}

// ------------------------------------------------------------------ board-wide figures

/** Sectors on the board, alphabetical. */
export function boardSectors(board: FlowBoard): string[] {
  return [...new Set([...board.sectors.map((sector) => sector.sector), ...board.bull.map((row) => row.sector), ...board.bear.map((row) => row.sector)])].sort();
}

export type Freshness = "live" | "gaps" | "stale";

/** Freshness of the quotes behind the board: stale beats missing minutes. */
export function freshnessOf(board: FlowBoard): { level: Freshness; label: string; title: string } {
  const { quotesAt, stale, missingMinutes } = board.freshness;
  const at = quotesAt === null ? "no quotes yet" : `quotes at ${istTime(quotesAt)}`;
  if (stale || quotesAt === null) return { level: "stale", label: quotesAt === null ? "no quotes" : `stale · ${istTime(quotesAt)}`, title: `The hub's quotes are stale (${at}): the board isn't moving` };
  if (missingMinutes > 0)
    return { level: "gaps", label: `${missingMinutes} min missing`, title: `${missingMinutes} minute${missingMinutes === 1 ? "" : "s"} of quotes missing today (${at})` };
  return { level: "live", label: `live · ${istTime(quotesAt)}`, title: `Fresh: ${at}, rebuilt every minute` };
}

/** Where a 0..1 position sits on the session clock (09:15–15:30) for a time; clamped. */
export function sessionPosition(time: number): number {
  const { minutes } = istParts(time);
  return Math.min(1, Math.max(0, (minutes - (9 * 60 + 15)) / (6 * 60 + 15)));
}

// ------------------------------------------------------------------ the kit rebuild (#145)

const isoDay = (day: number) => new Date(day).toISOString().slice(0, 10);

/**
 * The latest session that has started, as YYYY-MM-DD: today from 09:15 on a
 * weekday, else the weekday before (exchange holidays aren't known here: the
 * replay says so if that day has no bars). "Replay last session" opens it.
 */
export function lastSessionDay(now: number = Date.now()): string {
  const { day, minutes } = istParts(now);
  let at = isWeekday(day) && minutes >= SESSION_OPEN_MIN ? day : day - DAY_MS;
  while (!isWeekday(at)) at -= DAY_MS;
  return isoDay(at);
}

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** "Mon 16 Nov, 09:15" for the next open (the closed board's nextOpen), or the plain "09:15" without one. */
export function nextOpenText(nextOpen: number | null, now: number = Date.now()): string {
  if (nextOpen === null || !Number.isFinite(nextOpen)) return "09:15";
  const { day } = istParts(nextOpen);
  const when = istTime(nextOpen);
  if (day === istParts(now).day) return when;
  const date = new Date(day);
  return `${WEEKDAYS[date.getUTCDay()]} ${date.getUTCDate()} ${MONTHS[date.getUTCMonth()]}, ${when}`;
}

/** The row's last price, from its distance to Z (exact), else its last 5-minute close; null without either. */
export function lastPrice(row: FlowRow): number | null {
  const ladder = row.setup?.ladder;
  if (ladder && row.distToZPct !== null) {
    const sign = row.side === "bull" ? 1 : -1;
    const denominator = 1 - row.distToZPct * sign;
    if (denominator > 0) return ladder.z / denominator;
  }
  const close = row.spark[row.spark.length - 1];
  return Number.isFinite(close) ? close : null;
}

/** The strongest |strength| on either board: one scale for every strength bar, so bull and bear rows compare. */
export function strengthMax(board: FlowBoard): number {
  return Math.max(0.5, ...[...board.bull, ...board.bear].map((row) => Math.abs(row.strength.strength)));
}

/** Signed strength: bull rows right of the centre line, bear rows left. */
export const signedStrength = (row: FlowRow) => (row.side === "bull" ? 1 : -1) * Math.abs(row.strength.strength);

/** The setup sheet's checks, as pass / hold icons (the reasons a row is held back, rule by rule). */
export function setupChecks(row: FlowRow, setup: IntradaySetup | null): CheckItem[] {
  const reasons = row.status.kind === "watch" ? row.status.reasons : [];
  const held = (label: string, ...codes: FlowReason["code"][]): CheckItem => {
    const reason = reasons.find((r) => codes.includes(r.code));
    return reason ? { label, state: "hold", detail: reason.text } : { label, state: "pass" };
  };
  const ladder = setup?.ladder ?? null;
  const rr = ladder?.rr1 ?? null;
  const minRr = FLOW_DEFAULTS.minRr;
  return [
    held("Opening range", "before_start"),
    held("Daily history", "thin_history"),
    held("Event risk", "event"),
    held("Opening gap", "news_gap"),
    setup?.active ? { label: "Active zone", state: "pass", detail: setup.active.state } : { label: "Active zone", state: "hold", detail: "No fresh or tested zone" },
    rr === null
      ? { label: `Net R:R ≥ ${minRr}`, state: "unknown", detail: "No target yet" }
      : { label: `Net R:R ≥ ${minRr}`, state: rr >= minRr ? "pass" : "hold", detail: `${num(rr)} to T1` },
    held("Rank and sector cap", "sector_cap", "outside_top"),
  ];
}

export interface LadderMark {
  key: string;
  /** Z, S1, T1… */
  name: string;
  /** The target's liquidity label (PDH, OR high…), or "Entry" / "Stop". */
  detail: string;
  price: number;
  kind: "entry" | "stop" | "target";
  /** Net R:R of a target. */
  rr: number | null;
  /** 0 (top) … 1 (bottom) on the scale. */
  y: number;
  /** Where its label sits: y nudged apart so labels never overlap. */
  labelY: number;
}

/** Spread sorted positions (0..1) so neighbours are at least `gap` apart, staying inside 0..1 where they can. */
export function spreadLabels(ys: readonly number[], gap: number): number[] {
  const out = [...ys];
  for (let i = 1; i < out.length; i++) out[i] = Math.max(out[i], out[i - 1] + gap);
  if (out.length && out[out.length - 1] > 1) {
    out[out.length - 1] = 1;
    for (let i = out.length - 2; i >= 0; i--) out[i] = Math.min(out[i], out[i + 1] - gap);
  }
  return out.map((y) => Math.round(Math.max(0, y) * 1000) / 1000);
}

/**
 * The vertical price ladder (#145): Z, S1 and T1–T3 on one price scale with the
 * last price, highest price at the top. `gap` is the smallest label spacing.
 */
export function ladderLayout(ladder: FlowLadder, last: number | null, gap = 0.1): { marks: LadderMark[]; lastY: number | null } {
  const loss = Math.abs(ladder.z - ladder.s1) + ladder.z * ladder.costPct;
  const raw = [
    { key: "z", name: "Z", detail: "Entry", price: ladder.z, kind: "entry" as const, rr: null },
    { key: "s1", name: "S1", detail: "Stop", price: ladder.s1, kind: "stop" as const, rr: null },
    ...ladder.targets.map((t, i) => ({
      key: "t" + (i + 1),
      name: "T" + (i + 1),
      detail: t.label,
      price: t.price,
      kind: "target" as const,
      rr: loss > 0 ? (Math.abs(t.price - ladder.z) - ladder.z * ladder.costPct) / loss : null,
    })),
  ];
  const prices = [...raw.map((m) => m.price), ...(last !== null && Number.isFinite(last) ? [last] : [])];
  const hi = Math.max(...prices);
  const lo = Math.min(...prices);
  const pad = (hi - lo) * 0.08 || hi * 0.002 || 1;
  const y = (price: number) => (hi + pad - price) / (hi - lo + 2 * pad);
  const sorted = raw.map((m) => ({ ...m, y: y(m.price) })).sort((a, b) => a.y - b.y);
  const labels = spreadLabels(
    sorted.map((m) => m.y),
    gap,
  );
  return {
    marks: sorted.map((m, i) => ({ ...m, y: Math.round(m.y * 1000) / 1000, labelY: labels[i] })),
    lastY: last !== null && Number.isFinite(last) ? Math.round(y(last) * 1000) / 1000 : null,
  };
}

/** A pick's scored result as a pill. */
export function outcomePill(outcome: FlowOutcome | null): { label: string; tone: Tone } {
  if (!outcome) return { label: "Awaiting 15:35 score", tone: "neutral" };
  const r = outcome.r === null ? "" : ` · ${outcome.r >= 0 ? "+" : ""}${num(outcome.r)}R`;
  switch (outcome.result) {
    case "t1":
      return { label: "T1 hit" + r, tone: "pos" };
    case "stop":
      return { label: "Stopped" + r, tone: "neg" };
    case "time":
      return { label: "Closed 15:15" + r, tone: toneOfR(outcome.r) };
    default:
      return { label: "No fill", tone: "neutral" };
  }
}

const toneOfR = (r: number | null): Tone => (r === null || r === 0 ? "neutral" : r > 0 ? "pos" : "neg");

/** The forward record's verdict in two or three words (forwardMeaning() is the full sentence, behind an ⓘ). */
export function forwardVerdict(overall: EvidenceSegment): { label: string; tone: Tone } {
  if (!overall.filled) return { label: "Nothing to judge yet", tone: "neutral" };
  if (overall.filled < FORWARD_MIN_FILLS) return { label: "Too few to judge", tone: "warn" };
  const t = overall.t ?? 0;
  if (t >= 2 && (overall.avgR ?? 0) > 0 && (overall.advantage ?? 0) > 0) return { label: "Positive so far", tone: "pos" };
  if (t <= -2) return { label: "Losing beyond luck", tone: "neg" };
  return { label: "No edge shows", tone: "neutral" };
}

export const GATE_TONE: Record<FlowGateVerdict["verdict"], Tone> = { pass: "pos", fail: "neg", inconclusive: "warn" };
