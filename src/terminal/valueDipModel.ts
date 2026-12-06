import type { SupportLevel, ValueDip, ValueFlag, ValueRow } from "@/core/value/types";
import { num, pct, price } from "./valueModel";

// The Dip finder's words and derived views (issue #113): which dips the Dips
// tab shows and in which group, the support "ladder" (price against its
// supports on one horizontal scale), and the support lines handed to the
// chart. Pure (no React), tested in valueDipModel.test.ts.
//
// Why fundamentals lead: on price alone, buying dips didn't beat random picks
// on NSE from 2010 to 2026, and falling knives lost money
// (docs/research/dips.md). So only companies that pass the quality bar show,
// and the broken and knife groups are there to warn, not to buy.

export type DipState = ValueDip["state"];

export const DIP_STATES: Record<DipState, { label: string; short: string; explain: string; tone: "good" | "watch" | "bad" }> = {
  turning: {
    label: "Turning up at support",
    short: "Turning up",
    explain: "At or just off a support, and the last session turned up on volume: up 2% or more, on at least 1.5× normal volume, closing in the top 30% of its range.",
    tone: "good",
  },
  at_support: { label: "At support", short: "At support", explain: "Within 3% above a support level. No turn-up yet: wait for one, or buy in parts.", tone: "good" },
  pullback: {
    label: "Pullbacks still above support",
    short: "Pullback",
    explain: "10–35% under the 52-week high with the long trend still rising, but not yet near a support. Watch, don't chase.",
    tone: "watch",
  },
  broken: { label: "Broken support: wait", short: "Broken", explain: "Closed more than 3% under its nearest support. Wait for it to be reclaimed, or for the next one to hold.", tone: "bad" },
  knife: { label: "Falling knives: avoid", short: "Falling knife", explain: "30% or more under the high with a falling 200-day average. These lost money in the research.", tone: "bad" },
};

/** The Dips tab's groups, best first; the last two start collapsed (shown for awareness). */
export const DIP_GROUP_ORDER: DipState[] = ["turning", "at_support", "pullback", "broken", "knife"];
export const DIP_AWARENESS: ReadonlySet<DipState> = new Set(["broken", "knife"]);

export const SUPPORT_KINDS: Record<SupportLevel["kind"], { label: string; explain: string }> = {
  ma200: { label: "200-day", explain: "The 200-session moving average" },
  ma50: { label: "50-day", explain: "The 50-session moving average" },
  swing_low: { label: "Swing low", explain: "A cluster of earlier lows within about 2% of each other" },
  breakout: { label: "Old breakout", explain: "The old high the stock broke out of: former resistance, now support" },
};

/** "200-day", "Swing low ×3", "Old breakout ×2": the kind, and how often it held when that is more than once. */
export function supportLabel(level: SupportLevel): string {
  const base = SUPPORT_KINDS[level.kind]?.label ?? level.kind;
  return level.touches > 1 ? `${base} ×${level.touches}` : base;
}

/** "2.1% above" / "1.4% below" / "at" for a support's distance (last close ÷ level − 1). */
export function distanceWords(distance: number): string {
  if (Math.abs(distance) < 0.0005) return "at it";
  return `${pct(Math.abs(distance), 1)} ${distance > 0 ? "above" : "below"}`;
}

/** The engine lists supports nearest first; this guards against an unsorted list. */
export function nearestSupport(dip: ValueDip | null | undefined): SupportLevel | null {
  if (!dip?.supports?.length) return null;
  return dip.supports.reduce((best, level) => (Math.abs(level.distance) < Math.abs(best.distance) ? level : best));
}

// ------------------------------------------------------------------ the quality bar

/** Red flags that keep a dip off the tab even for awareness: a dip in a weak business is not a dip. Falling knife is allowed (it has its own group). */
const WEAK_BUSINESS: readonly ValueFlag[] = ["loss", "levered", "weak_fscore", "cash_conv", "restructured", "one_off_profit", "unexplained_drop"];
/** The quality score (0–1 percentile within its group) a pullback must reach. */
export const DIP_MIN_QUALITY = 0.5;

/**
 * The quality bar for dips the engine didn't put on its "dip" list (pullbacks,
 * broken supports, knives): no weak-business red flag and a quality score in
 * the top half of its group.
 */
export function meetsDipQuality(row: ValueRow): boolean {
  const quality = row.scores.quality;
  return quality !== null && quality >= DIP_MIN_QUALITY && !row.flags.some((flag) => WEAK_BUSINESS.includes(flag));
}

export interface DipGroup {
  state: DipState;
  rows: ValueRow[];
  /** Rows in this state left out (turning / at support: not on the engine's list; the rest: under the quality bar). Explore shows them, marked. */
  left: number;
}

/**
 * The Dips tab's groups. "Turning up" and "At support" are the engine's dip
 * list (its fundamentals bar, its cap); the others are every row in that state
 * that meets the quality bar above (or is on the list). Within a group, the
 * composite score leads, then the nearest support.
 */
export function dipGroups(rows: readonly ValueRow[]): DipGroup[] {
  const groups = new Map<DipState, ValueRow[]>(DIP_GROUP_ORDER.map((state) => [state, []]));
  const left = new Map<DipState, number>(DIP_GROUP_ORDER.map((state) => [state, 0]));
  for (const row of rows) {
    const dip = row.dip ?? null;
    if (!dip || !groups.has(dip.state)) continue;
    if (onDipTab(row)) groups.get(dip.state)!.push(row);
    else left.set(dip.state, left.get(dip.state)! + 1);
  }
  const distance = (row: ValueRow) => Math.abs(nearestSupport(row.dip)?.distance ?? Infinity);
  return DIP_GROUP_ORDER.map((state) => ({
    state,
    left: left.get(state)!,
    rows: groups.get(state)!.sort((a, b) => (b.scores.total ?? -1) - (a.scores.total ?? -1) || distance(a) - distance(b) || a.symbol.localeCompare(b.symbol)),
  }));
}

/** Is this dip on the Dips tab? At a support: only on the engine's dip list. Otherwise: on the list or over the quality bar. */
export function onDipTab(row: ValueRow): boolean {
  const dip = row.dip ?? null;
  if (!dip) return false;
  const listed = row.lists.includes("dip");
  return dip.state === "turning" || dip.state === "at_support" ? listed : listed || meetsDipQuality(row);
}

/** Dips at a support today, best score first (a turn-up breaks a tie): the Overview's card. */
export function dipsAtSupport(rows: readonly ValueRow[]): ValueRow[] {
  const groups = dipGroups(rows);
  const turning = (row: ValueRow) => (row.dip?.state === "turning" ? 0 : 1);
  return [...groups[0].rows, ...groups[1].rows].sort((a, b) => (b.scores.total ?? -1) - (a.scores.total ?? -1) || turning(a) - turning(b) || a.symbol.localeCompare(b.symbol));
}

// ------------------------------------------------------------------ the ladder

export interface LadderMark {
  /** 0 = the left (lowest) end of the scale, 1 = the right (highest). */
  x: number;
  price: number;
}

export interface Ladder {
  lo: number;
  hi: number;
  /** Today's close. */
  last: LadderMark;
  /** The 52-week high (from offHigh); null when unknown. */
  high: LadderMark | null;
  /** The supports, nearest first (as given), each with its place and whether it is the nearest. */
  supports: Array<LadderMark & { level: SupportLevel; nearest: boolean }>;
}

/**
 * A horizontal price scale for the ladder graphic: from a little under the
 * lowest support to the 52-week high, so the price's place between its floor
 * and its high reads at a glance. Positions are linear in price, kept inside
 * [0, 1] with a small margin at each end.
 */
export function ladderScale(last: number, dip: Pick<ValueDip, "supports" | "offHigh">, margin = 0.04): Ladder {
  const high = dip.offHigh < 0 && dip.offHigh > -1 ? last / (1 + dip.offHigh) : null;
  const prices = [last, ...dip.supports.map((s) => s.price), ...(high ? [high] : [])].filter((p) => Number.isFinite(p) && p > 0);
  let lo = Math.min(...prices);
  let hi = Math.max(...prices);
  if (!(hi > lo)) {
    lo = last * 0.95;
    hi = last * 1.05;
  }
  const span = hi - lo;
  const place = (p: number) => margin + (1 - 2 * margin) * Math.min(1, Math.max(0, (p - lo) / span));
  const nearest = nearestSupport(dip as ValueDip);
  return {
    lo,
    hi,
    last: { x: place(last), price: last },
    high: high ? { x: place(high), price: high } : null,
    supports: dip.supports.map((level) => ({ x: place(level.price), price: level.price, level, nearest: level === nearest })),
  };
}

// ------------------------------------------------------------------ small lines

/** "Selling drying up (0.62× usual volume)" — under 1 means the last 10 sessions traded less than the 50 before. */
export function volumeWords(dryUp: number | null | undefined): string | null {
  if (dryUp === null || dryUp === undefined || !Number.isFinite(dryUp)) return null;
  const ratio = `${num(dryUp, 2)}× usual volume`;
  if (dryUp < 0.8) return `Selling drying up (${ratio})`;
  if (dryUp > 1.25) return `Heavy volume (${ratio})`;
  return `Normal volume (${ratio})`;
}

/** "P/E 0.78× its usual 24.1" — the stock's P/E against its own median at recent fiscal year-ends. */
export function peHistoryWords(row: Pick<ValueRow, "peVsHistory" | "peHistory">): string | null {
  if (row.peVsHistory === null || row.peVsHistory === undefined || !Number.isFinite(row.peVsHistory)) return null;
  const usual = row.peHistory !== null && row.peHistory !== undefined && Number.isFinite(row.peHistory) ? ` its usual ${num(row.peHistory)}` : " its usual";
  return `P/E ${num(row.peVsHistory, 2)}×${usual}`;
}

/** "Nearest support: 200-day ₹1,234.5, 2.1% above" (or null without supports). */
export function nearestWords(dip: ValueDip | null | undefined): string | null {
  const level = nearestSupport(dip);
  if (!level) return null;
  return `${supportLabel(level)} ₹${price(level.price)}, ${distanceWords(level.distance)}`;
}

// ------------------------------------------------------------------ chart lines

export interface ChartSupportLine {
  price: number;
  label: string;
  nearest: boolean;
}

/** What the chart draws for a stock's supports: one labelled line each, the nearest emphasised. */
export function chartSupportLines(supports: readonly SupportLevel[]): ChartSupportLine[] {
  const nearest = nearestSupport({ supports } as ValueDip);
  return supports.filter((level) => Number.isFinite(level.price) && level.price > 0).map((level) => ({ price: level.price, label: supportLabel(level), nearest: level === nearest }));
}
