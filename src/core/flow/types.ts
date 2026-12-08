// The Flow board's shapes (issues: see docs/flow-board.md): what src/core/flow
// computes, /api/flow/* sends and the Flow tab shows. Types and the published
// parameters only — no logic.
//
// The board ranks the F&O stocks every minute by how far they have moved in
// ONE direction from the open, measured in their own average daily move, and
// draws a 5-minute order block, liquidity levels and an entry/stop/target
// ladder for the strongest. Whether the top names are called "picks" or a
// "watch list" is decided by a pre-registered study (the research gate), never
// by the UI.
//
// Units: prices in ₹; moves and costs as fractions (0.012 = 1.2%); times are
// epoch milliseconds (bar times = the bar's start, IST session); day keys are
// UTC-midnight milliseconds of the IST trading date, as everywhere in Tradex.
// A value the data can't support is null, never 0.

import type { Bar } from "../types";

/** Bullish (moving up from the open) or bearish (moving down). */
export type FlowSide = "bull" | "bear";

/** How the trades would be taken: sets the round-trip cost and the sizing preset. No options. */
export type FlowInstrument = "cash" | "futures";

// ── Inputs ─────────────────────────────────────────────────────────────────

/** One stock's snapshot from the hub's universe quote poll (GET /v1/quotes?set=fo), once a minute. */
export interface FlowQuote {
  /** NSE cash symbol without prefix or suffix, e.g. "RELIANCE". */
  symbol: string;
  /** When the hub took the quote. */
  t: number;
  /** Today's open, high, low and last traded price. */
  open: number;
  high: number;
  low: number;
  last: number;
  prevClose: number;
  /** Cumulative volume today (shares). */
  volume: number;
}

/** Facts about a stock fixed before 09:15, from daily history and reference data. */
export interface FlowReference {
  symbol: string;
  sector: string;
  /** Mean of (high − low) ÷ previous close over the last `sessions` completed sessions (target 50), split/bonus adjusted. */
  avgMove: number;
  sessions: number;
  prevHigh: number;
  prevLow: number;
  prevClose: number;
  /** Simple moving averages of daily closes; null with too little history. */
  ma20: number | null;
  ma50: number | null;
  ma200: number | null;
  lotSize: number | null;
  /** Median daily traded value over 20 sessions, ₹ crore. */
  turnoverCr: number | null;
  /** Event-risk facts known before the open (results, ban, ex-date, ASM/GSM). */
  events: FlowEvent[];
}

export type FlowEventKind = "results_today" | "results_next" | "fo_ban" | "ex_date" | "asm" | "news_gap";

export interface FlowEvent {
  kind: FlowEventKind;
  /** Plain words for the row, e.g. "results tomorrow". */
  note: string;
}

/** One stock's 5-minute bars for the structure engine: today so far, plus earlier sessions for ATR and same-time volume. */
export interface FlowBars {
  symbol: string;
  /** Oldest first; `time` = bar start. Today's bars are the ones on or after `sessionStart`. */
  bars: Bar[];
  sessionStart: number;
}

// ── Strength (issue: strength, percentiles and pick checks) ────────────────

export interface FlowStrength {
  symbol: string;
  /** Which way it is moving one-sidedly; null when the move is not one-sided (strength 0). */
  side: FlowSide | null;
  /** |last − open| ÷ open ÷ avgMove when one-sided, else 0. Never negative; `side` gives the direction. */
  strength: number;
  /** (last − open) ÷ open. */
  movePct: number;
  /** (high − open) ÷ open and (open − low) ÷ open. */
  upPct: number;
  downPct: number;
  /** 0–100 among the non-zero stocks on the same side; null when strength is 0. */
  percentile: number | null;
  /** 1 = strongest on its side. */
  rank: number | null;
  /** How many non-zero stocks on that side. */
  of: number | null;
}

/** Why a board row is not a pick. Every non-pick row carries at least one. */
export type FlowReasonCode =
  | "before_start" // before 09:20, or before the opening range is complete for picks (09:30)
  | "gate" | "stale" | "session_ended"
  | "thin_history" // avgMove from fewer than 20 sessions
  | "event" // results today/next session, F&O ban, ex-date, ASM/GSM
  | "news_gap" // opening gap > newsGapMoves × avgMove
  | "no_zone" // no live order block on the board's side yet
  | "low_rr" // R:R to T1 below minRr after costs
  | "sector_cap" // sectorCap picks already taken from this sector on this side
  | "outside_top"; // passed every check but ranked below picksPerSide

export interface FlowReason {
  code: FlowReasonCode;
  /** As shown on the row, e.g. "event · results tomorrow", "R:R 1.1", "sector cap". */
  text: string;
}

export type FlowStatus = { kind: "pick"; rank: number; pickedAt: number } | { kind: "watch"; reasons: FlowReason[] };

// ── 5-minute structure (issue: order blocks, liquidity, sweeps, ladder) ─────

export type LiquidityKind =
  | "swing_high"
  | "swing_low"
  | "equal_highs"
  | "equal_lows"
  | "prev_high"
  | "prev_low"
  | "prev_close"
  | "open"
  | "or_high" // opening range 09:15–09:30
  | "or_low"
  | "day_high"
  | "day_low"
  | "gap" // unfilled opening gap edge
  | "fvg" // unfilled intraday fair value gap edge
  | "daily_block"; // nearest unmitigated daily order block edge

export interface LiquidityLevel {
  kind: LiquidityKind;
  price: number;
  /** Swing points that make it (2+ for equal highs/lows; 1 otherwise). */
  touches: number;
  /** When it formed (bar start), or the session start for prior-day levels. */
  since: number;
  /** Short chart label, e.g. "EQH", "PDH", "ORL". */
  label: string;
}

export type BlockState = "fresh" | "tested" | "broken";

export interface OrderBlockZone {
  /** `${symbol}:${side}:${formedAt}` — stable for the day. */
  id: string;
  side: FlowSide;
  top: number;
  bottom: number;
  /** Start of the order-block candle. */
  candleTime: number;
  /** Start of the bar whose close made the break. */
  formedAt: number;
  /** The structure level the break closed beyond. */
  broke: { kind: LiquidityKind; price: number };
  /** What proved the move: a fair value gap in the leg, or a candle body ≥ displacementAtr × ATR. */
  displacement: "fvg" | "body";
  /** Leg volume ÷ median volume of the same bars of day over 20 sessions; null without that history. */
  legVolumeRatio: number | null;
  state: BlockState;
  testedAt: number | null;
  brokenAt: number | null;
}

export interface SweepEvent {
  level: LiquidityLevel;
  /** The side the sweep favours: a sweep of lows that closes back inside favours "bull". */
  side: FlowSide;
  /** Start of the sweeping bar. */
  t: number;
  reclaimed: boolean;
  reclaimedAt: number | null;
}

export interface FlowTarget {
  price: number;
  kind: LiquidityKind;
  label: string;
}

/** Entry, stop and targets for the board's side (bullish shown; bearish mirrors). */
export interface FlowLadder {
  side: FlowSide;
  /** Entry: the block's near edge (top for bull, bottom for bear). */
  z: number;
  /** Stop: far edge ∓ stopAtr × ATR. */
  s1: number;
  /** The next liquidity levels beyond Z in the trade's direction, nearest first, at most 3. */
  targets: FlowTarget[];
  /** (T − Z) ÷ (Z − S1) net of `costPct` (cost expressed in R); null without that target. */
  rr1: number | null;
  rr2: number | null;
  /** Round-trip cost used, from the instrument. */
  costPct: number;
}

export interface IntradaySetup {
  symbol: string;
  /** Start of the last completed 5-minute bar used. */
  asOf: number;
  /** Wilder ATR(14) on 5-minute bars, seeded from earlier sessions. */
  atr: number;
  /** Session VWAP with ±1 standard deviation bands; null before the first bar. */
  vwap: { value: number; upper: number; lower: number } | null;
  /** 09:15–09:30 high and low; null until 09:30. */
  openingRange: { high: number; low: number } | null;
  /** Every block formed today, any state, oldest first. */
  blocks: OrderBlockZone[];
  /** Nearest fresh-or-tested block on `side` (the board's side), or null. */
  active: OrderBlockZone | null;
  liquidity: LiquidityLevel[];
  sweeps: SweepEvent[];
  ladder: FlowLadder | null;
}

// ── Context tags ────────────────────────────────────────────────────────────

export type OiBuildup = "long_buildup" | "short_covering" | "short_buildup" | "long_unwinding";

export interface FlowTags {
  /** Last price above each daily average; null when the average is unknown. */
  dailyTrend: { above20: boolean | null; above50: boolean | null; above200: boolean | null };
  /** NIFTY's own one-sided move points the same way. */
  niftyAgrees: boolean | null;
  /** The sector's average strength has the same sign and ranks in the top/bottom `sectorTopN`. */
  sectorAgrees: boolean | null;
  /** Volume so far ÷ the usual volume by this time of day (20 sessions). */
  relVolume: number | null;
  /** From the near-month future: price change × OI change today (previous day's when live OI is unavailable). */
  oi: OiBuildup | null;
  vwapSide: "above" | "below" | null;
  /** |last − VWAP| ÷ ATR. */
  vwapDistAtr: number | null;
}

// ── The board ───────────────────────────────────────────────────────────────

export interface FlowRow {
  symbol: string;
  sector: string;
  side: FlowSide;
  strength: FlowStrength;
  /** Null when the stock has no 5-minute bars yet (not on the live socket lease). */
  setup: IntradaySetup | null;
  tags: FlowTags;
  status: FlowStatus;
  /** Day path: last price at each completed 5-minute bar, oldest first. */
  spark: number[];
  /** (last − Z) ÷ last and ÷ ATR, signed so positive = price still above a bullish Z / below a bearish Z. */
  distToZPct: number | null;
  distToZAtr: number | null;
}

export type SessionPhase = "pre" | "opening_range" | "prime" | "midday" | "last_hour" | "closed";

export interface FlowBreadth {
  up: number;
  down: number;
  oneSidedUp: number;
  oneSidedDown: number;
  total: number;
}

export interface FlowMarket {
  nifty: FlowStrength | null;
  bank: FlowStrength | null;
  vix: number | null;
  breadth: FlowBreadth;
  phase: SessionPhase;
}

export interface SectorFlow {
  sector: string;
  /** Mean signed strength (bull +, bear −) of the sector's F&O stocks. */
  strength: number;
  up: number;
  down: number;
  count: number;
}

/** One dot in the Market X-ray. */
export interface FlowDot {
  symbol: string;
  sector: string;
  /** Signed: bull +, bear −, 0 when not one-sided. */
  strength: number;
  relVolume: number | null;
  turnoverCr: number | null;
  pick: boolean;
}

/** "picks" only when the research gate passed for this engine version; otherwise the board is a watch list. */
export type FlowMode = "picks" | "watch";

export interface FlowBoard {
  /** The minute the board describes. */
  asOf: number;
  day: number;
  engineVersion: number;
  mode: FlowMode;
  instrument: FlowInstrument;
  market: FlowMarket;
  /** Up to `boardSize` rows per side, strongest first. */
  bull: FlowRow[];
  bear: FlowRow[];
  sectors: SectorFlow[];
  dots: FlowDot[];
  /** Every pick made today, in the order made, including ones that later dropped off the board. */
  picksToday: FlowPickRecord[];
  freshness: { quotesAt: number | null; stale: boolean; missingMinutes: number };
}

// ── The record (issue: server flow job, FlowPick record, 15:35 scoring) ────

export type FlowResult = "t1" | "stop" | "time" | "no_fill";

export interface FlowOutcome {
  filled: boolean;
  filledAt: number | null;
  result: FlowResult;
  exitPrice: number | null;
  exitAt: number | null;
  /** Result in R after costs; null when not filled. */
  r: number | null;
  /** The random-entry twin's result in R (same stock and day, random bar after 10:00, same stop/target distances). */
  twinR: number | null;
}

export interface FlowPickRecord {
  id: string;
  day: number;
  symbol: string;
  side: FlowSide;
  pickedAt: number;
  rank: number;
  strength: number;
  percentile: number;
  z: number;
  s1: number;
  t1: number | null;
  t2: number | null;
  t3: number | null;
  blockId: string;
  tags: FlowTags;
  engineVersion: number;
  instrument: FlowInstrument;
  /** Null until scored after the close. */
  outcome: FlowOutcome | null;
}

export interface FlowStats {
  picks: number;
  filled: number;
  hitT1: number;
  stopped: number;
  timedOut: number;
  /** Mean R per filled pick, net of costs, and the same for the random twins. */
  avgR: number | null;
  avgTwinR: number | null;
  /** t-statistic of mean R, standard errors clustered by day. */
  t: number | null;
  bySide: Record<FlowSide, { picks: number; avgR: number | null }>;
  byMonth: Array<{ month: string; picks: number; avgR: number | null }>;
}

/** The research gate's verdict for an engine version (committed report → JSON). */
export interface FlowGateVerdict {
  engineVersion: number;
  verdict: "pass" | "fail" | "inconclusive";
  /** Plain-language summary for the evidence card. */
  summary: string;
  decidedOn: string; // ISO date
  report: string; // repo path of the study report
  hypotheses: Array<{ id: string; question: string; avgR: number | null; t: number | null; twinDiff: number | null; pass: boolean }>;
}

// ── Parameters (every published threshold lives here) ───────────────────────

export interface FlowParams {
  /** Sessions in avgMove. */
  avgMoveSessions: number;
  /** Fewer sessions behind avgMove than this = `thin_history`. */
  minSessions: number;
  /** One-sided when the far side of the open is more than this multiple of the near side. */
  oneSidedRatio: number;
  /** Board rows per side. */
  boardSize: number;
  picksPerSide: number;
  sectorCap: number;
  /** Opening gap beyond this many avgMoves = news gap. */
  newsGapMoves: number;
  /** Minimum R:R to T1 after costs for a pick. */
  minRr: number;
  /** 5-minute swing: a high above this many bars on each side. */
  swingBars: number;
  /** Displacement candle body ≥ this × ATR. */
  displacementAtr: number;
  /** Equal highs/lows tolerance, × ATR. */
  equalTolAtr: number;
  /** Stop beyond the block's far edge, × ATR. */
  stopAtr: number;
  /** A sweep must trade beyond the level by at least this fraction of price. */
  sweepMinPct: number;
  atrPeriod: number;
  /** Sectors counted as leading/lagging for `sectorAgrees`. */
  sectorTopN: number;
  /** "At zone" alert distance, × ATR. */
  atZoneAtr: number;
  /** Round-trip cost by instrument. */
  costs: Record<FlowInstrument, number>;
}

export const FLOW_DEFAULTS: FlowParams = {
  avgMoveSessions: 50,
  minSessions: 20,
  oneSidedRatio: 2,
  boardSize: 20,
  picksPerSide: 3,
  sectorCap: 2,
  newsGapMoves: 2.5,
  minRr: 1.5,
  swingBars: 2,
  displacementAtr: 1.5,
  equalTolAtr: 0.1,
  stopAtr: 0.1,
  sweepMinPct: 0.0005,
  atrPeriod: 14,
  sectorTopN: 3,
  atZoneAtr: 0.25,
  costs: { cash: 0.001, futures: 0.0008 },
};

/** Bump when a rule or default above changes: picks and gate verdicts are tied to a version. */
export const FLOW_ENGINE_VERSION = 1;

/** Session clock (IST, minutes after midnight). */
export const FLOW_SESSION = {
  open: 9 * 60 + 15,
  firstBoard: 9 * 60 + 20,
  openingRangeEnd: 9 * 60 + 30,
  middayStart: 11 * 60 + 30,
  lastHourStart: 14 * 60 + 30,
  lastEntry: 15 * 60 + 15,
  close: 15 * 60 + 30,
  recap: 15 * 60 + 35,
} as const;
