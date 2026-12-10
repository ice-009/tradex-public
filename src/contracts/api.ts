// The HTTP contract between the backend (src/app/api → src/server) and the
// frontend (src/client → src/terminal). Every JSON body an /api route returns
// is declared here, and both sides import it from here — so changing a
// response is a type error on both ends at once.
//
// Types only: this module has no runtime code and imports only from src/core.

import type { ScenarioPaths } from "@/core/risk/stress";
import type { ValueCompany, ValueScreen } from "@/core/value/types";
import type { FlowBoard, FlowGateVerdict, FlowInstrument, FlowPickRecord, FlowStats, IntradaySetup } from "@/core/flow/types";
import type { CostModel, CostPresetId } from "@/core/backtest/costs";
import type { BacktestResult, EntryMode } from "@/core/backtest/portfolio";
import type { ChartInterval, ChartRange } from "@/core/market/intervals";
import type { BudgetSnapshot } from "@/core/ratelimit/budget";
import type { ResultsEvent } from "@/core/market/results";
import type { HLEvent } from "@/core/scanner/highLow";
import type { TrackReplay } from "@/core/screener/backtest";
import type { LiveScreenRecord, LiveTrade } from "@/core/screener/liveRecord";
import type { EvidenceTable } from "@/core/plan/evidence";
import type { LabReport } from "@/core/lab/engine";
import type { IdeaTrialSummary } from "@/core/lab/trials";
import type { SignalGroup } from "@/core/lab/signals";
import type { SignalVerdict } from "@/core/lab/verdict";
import type { CardSummary, WorksIn } from "@/core/lab/receipt";
import type { RunStamp } from "@/core/repro/stamp";
import type { DataQualityFinding, DataQualityReport } from "@/core/quality/findings";
import type { ExitReason, JournalSummary } from "@/core/plan/journal";
import type { CoachReport } from "@/core/plan/coach";
import type { LedgerRecord, LedgerVerification, SealKind } from "@/core/plan/seal";
import type { BookSummary, GradeSummary, GradedIdea } from "@/core/plan/grade";
import type { SetupDrift } from "@/core/plan/drift";
import type { TradeTrack } from "@/core/plan/tracker";
import type { EntryKind } from "@/core/plan/instructions";
import type { PaperSummary, PaperTradeRow } from "@/core/plan/paper";
import type { FactorKey, StockFacts } from "@/core/screener/score";
import type { MarketOverview, ScreenerRow, TradePlan } from "@/core/screener/screens";
import type { JumpCheck } from "@/core/screener/jumpCheck";
import type { MarketRegime } from "@/core/screener/regime";
import type { IvRank, OptionDay, OptionPoint, OptionView } from "@/core/options/summary";
import type { ExpiryVol } from "@/core/options/expectedMove";
import type { ResultsMoveView } from "@/core/options/resultsMove";
import type { AlertKind, AlertTag, AlertTone, MoveDirection, PriceDirection } from "@/core/alerts/evaluate";
import type { Brief } from "@/core/alerts/brief";

export type { ResultsEvent };

/** Body of every failed request (status ≥ 400). */
export interface ApiError {
  error: string;
  /** On a 500: the request's id, as in the server's log and the X-Request-Id header. */
  requestId?: string;
}

// ------------------------------------------------------------------ the Time Machine (issue #31)
//
// Every data endpoint the terminal reads takes `asOf=YYYY-MM-DD`: the answer is
// as it was at that day's close (the last session on or before it), with no
// bar, quote, reference value or trade from after it. Without it (or with today
// or later) the answer is live.

/** GET /api/time-machine?asOf=YYYY-MM-DD: which session the terminal shows, and what is known about that day. */
export type TimeMachineResponse =
  | { status: "live" }
  | {
      status: "past";
      /** The session shown (day key: UTC midnight of the IST date). */
      day: number;
      /** YYYY-MM-DD of `day` (the URL form). */
      date: string;
      /** "23 Mar 2020". */
      label: string;
      /** The day asked for (YYYY-MM-DD). */
      requested: string;
      /** The day asked for wasn't a session: `day` is the last one before it. */
      snapped: boolean;
      /** Snapping, or holidays not checked; null when there is nothing to say. */
      note: string | null;
      /** What was known that day (F&O list, lot sizes, ban list, results, sector map) and what wasn't. */
      facts: Array<{ name: string; known: boolean; text: string }>;
      /**
       * Replay (#32): up to 90 sessions before and after the day (YYYY-MM-DD, ascending; those after stop before
       * today), from the exchange calendar (`calendar`) or weekdays when the hub couldn't say.
       */
      sessions: { before: string[]; after: string[]; calendar: boolean };
    };

/** The Time Machine day an answer is computed for. */
export interface AsOfInfo {
  /** The session (day key). */
  day: number;
  /** What differs from the live answer, or isn't known for that day. */
  notes: string[];
}

// ------------------------------------------------------------------ GET /api/chart?symbol&interval&range

/** One candle on the wire (date is an ISO string). */
export interface PricePoint {
  date: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

/** What kind of source data came from: real market data (the Market Data Hub, relaying the broker), or generated sample data. */
export type SourceKind = "broker" | "sample";

export interface ChartResponse {
  symbol: string;
  interval: ChartInterval;
  range: ChartRange;
  source: SourceKind;
  /** Id of the data source that answered ("hub" or "sample"). */
  sourceId: string | null;
  /** Why a fallback source was used (null when the first-choice source answered). */
  sourceReason: string | null;
  /** Set when the hub is reachable but couldn't serve this chart: show this instead of a chart (never sample candles that look real). */
  error?: string | null;
  priceSeries: PricePoint[];
  /** "split": stock prices adjusted for splits, bonuses and the like (the hub's); null: sample data. */
  adjust?: "split" | null;
  /** Splits, bonuses, demergers… inside the range (daily and longer charts, from the hub): where a price series was adjusted. */
  corporateActions?: Array<{ time: number; label: string; title: string }>;
  /**
   * Daily, weekly and monthly charts from the hub: older bars may exist (back to NSE's first session, 1994).
   * Ask with &from&to for the bars before the oldest one shown (src/core/market/olderBars.ts).
   */
  hasOlder?: boolean;
  /** Time Machine: bars end at this day's close; prices adjusted only for the splits and bonuses by then (`priceScale` × today's adjusted). */
  /** Time Machine; `aheadThrough`: a replay read ahead to this day (day key) at the day's prices — the browser shows only the bars up to the day it is at. */
  asOf?: AsOfInfo & { priceScale: number | null; aheadThrough?: number };
}

// ------------------------------------------------------------------ GET /api/quotes?symbols=A,B

export interface Quote {
  symbol: string;
  ltp: number;
  ch: number;
  chp: number;
  open: number;
  high: number;
  low: number;
  prevClose: number;
  volume: number;
  /** Id of the data source that answered (e.g. "hub"). */
  source?: string;
  /** Not a live price (the hub's last stored price): never fire alerts or compute a basis from it. */
  delayed?: boolean;
  /** Time Machine: the session this close is from (day key); the quote is never live. */
  asOf?: number;
}

export interface QuotesResponse {
  quotes: Quote[];
  /** Time Machine: the day the closes are as of. */
  asOf?: AsOfInfo;
}

// ------------------------------------------------------------------ GET /api/broker/stream?symbols=A,B (Server-Sent Events)

/** One live price update, the same shape whichever source produced it. Sent as SSE event "tick". */
export interface Tick {
  symbol: string;
  ltp: number;
  ch: number;
  chp: number;
  /** Cumulative volume for the day. */
  volume: number;
  open: number;
  high: number;
  low: number;
  prevClose: number;
  /** Last traded time, epoch ms. */
  ltt: number;
  /** Feed time, epoch ms. */
  ts: number;
  /** Id of the source that produced it. */
  source: string;
  /** Built from polled quotes rather than a live socket (updates every few seconds). */
  polled?: boolean;
}

/** SSE event "status": how the requested symbols are being fed. */
export interface StreamStatus {
  /** live = a socket streams them; polling = quotes are polled and sent as ticks; offline = no source. */
  mode: "live" | "polling" | "offline";
  /** Source id streaming or being polled. */
  source: string | null;
  /** Symbols on the live socket. */
  live: string[];
  /** Symbols fed by polling (no socket, or beyond the socket's symbol limit). */
  polled: string[];
}

// ------------------------------------------------------------------ GET /api/symbols?q=

export interface SymbolInfo {
  /** App symbol, e.g. "RELIANCE" / "NIFTY". */
  symbol: string;
  name: string;
  exchange: "NSE" | "BSE";
  type: "stock" | "index";
}

export interface SymbolsResponse {
  results: SymbolInfo[];
}

// ------------------------------------------------------------------ GET /api/screener?universe

export interface SyncProgressDto {
  phase: string;
  done: number;
  total: number;
  message: string;
  /** Symbols the Market Data Hub is still downloading (Tradex asks again shortly). */
  queued?: number;
}

export interface ScreenerResponse {
  status: "syncing" | "ready" | "error";
  error?: string;
  syncing?: boolean;
  progress?: SyncProgressDto;
  universe?: { id: string; label?: string; count: number; covered: number };
  asOf?: {
    eodDate: number;
    live: boolean;
    computedAt: number;
    /** When the live quotes behind this run were fetched (null outside market hours or without a broker). */
    quotesAt?: number | null;
    /** How often live quotes are refreshed right now (budget-paced). */
    paceMs?: number | null;
    /** Stocks whose live bar came from a stream tick newer than the quotes. */
    fromTicks?: number;
    /** Market hours, but no live prices: screens are running on the last close. */
    stale?: boolean;
  };
  results?: Record<string, ScreenerRow[]>;
  /**
   * The jump check (#121) of every covered stock's latest completed session that has a label
   * (breakout, results jump, bounce, low-volume pop, faded, big drop): symbol → check. The
   * screener rows, the watchlist and the chart legend show it as a chip.
   */
  jumps?: Record<string, JumpCheck>;
  market?: MarketOverview;
  /** Is it a good time for long setups? NIFTY trend + breadth (src/core/screener/regime.ts). */
  regime?: MarketRegime;
  /** NSE's F&O ban list for today, from the hub (best-effort; available=false when the hub hasn't answered). */
  ban?: { available: boolean; tradeDate: number | null; symbols: string[] };
  /** Time Machine: the screens ran on bars up to this day's close, with that day's F&O list, ban list and sector map. */
  timeMachine?: AsOfInfo;
}

// ------------------------------------------------------------------ GET /api/screener/track?universe

export type TrackResponse = { status: "ready"; error?: undefined; universe: string } & TrackReplay;
export type TrackErrorResponse = { status: "error"; error: string; universe?: string };
/** Either a replay or an error; the replay fields are optional so callers can read them uniformly. */
export type TrackResult = TrackResponse | (TrackErrorResponse & Partial<TrackReplay>);

// ------------------------------------------------------------------ GET /api/screener/live-record

/** What the BTST setups did live, recorded at 3:10–3:25 PM and settled at the next open — no hindsight. */
export interface LiveRecordResponse {
  /** Per overnight (BTST) screen. */
  screens: Record<string, LiveScreenRecord>;
  /** Latest settled trades, newest first (up to 30). */
  recent: LiveTrade[];
  /** Trade days the recorder has watched the window. */
  days: number;
  /** The cost model behind the net returns. */
  costs: { preset: CostPresetId; label: string };
}

// ------------------------------------------------------------------ GET /api/lab/trials?idea=

/**
 * Every variant the Signal Lab has tried for an idea, the Sharpe ratio luck alone
 * would give the best of them, and each one's deflated Sharpe ratio and
 * promotion verdict (src/core/lab/trials.ts). Ratios that can't be computed are null.
 */
export type LabTrialsResponse = IdeaTrialSummary;

// ------------------------------------------------------------------ GET /api/lab/cards, GET /api/lab/card?signal=&variant=

/** A Lab signal as the report cards list it (src/core/lab/signals.ts). */
export interface LabSignalInfo {
  id: string;
  name: string;
  group: SignalGroup;
  kind: "numeric" | "binary";
  summary: string;
}

/** A stored report's identity: one per signal variant (its latest run). */
export interface LabCardVariant {
  variantKey: string;
  params: Record<string, number>;
  runAt: number;
  period: LabReport["period"];
  /** The universe the run ranked (its stamp's request). */
  universe: string;
}

/** The report cards index: every signal, with its newest stored report's verdict (null: never run). */
export interface LabCardsResponse {
  cards: Array<{
    signal: LabSignalInfo;
    latest: (LabCardVariant & { verdict: SignalVerdict; variants: number }) | null;
  }>;
}

/**
 * One signal's report card (#23): the stored variants, and the chosen one's
 * latest report with its stamp and a verdict at every horizon (src/core/lab/verdict.ts),
 * judged against the trial record as it stands now.
 */
export interface LabCardResponse {
  signal: LabSignalInfo;
  variants: LabCardVariant[];
  card: {
    variant: LabCardVariant;
    report: LabReport;
    stamp: RunStamp;
    costs: { preset: string; label: string };
    /** The horizon the card leads with (verdict.ts primaryHorizon). */
    primary: number | null;
    /** The verdict at each of the report's horizons, in its order. */
    verdicts: SignalVerdict[];
  } | null;
}

// ------------------------------------------------------------------ GET /api/lab/receipts

/**
 * The report-card half of every receipt (#29, src/core/lab/receipt.ts): each
 * score factor's and each screen's default variant as last run in the Lab
 * (null: never run), and the factors whose card passes — the verdict works
 * (somewhere) and the variant survives the multiple-testing record. The setup
 * score counts only those (ScoreOptions.gate).
 */
export interface ReceiptsResponse {
  factors: Record<FactorKey, CardSummary | null>;
  screens: Record<string, CardSummary | null>;
  passing: Array<{ key: FactorKey; worksIn: WorksIn }>;
  computedAt: number;
}

// ------------------------------------------------------------------ GET /api/plan/evidence

/**
 * Which screens have an edge, per market state (NIFTY above / below its 200-day
 * average), from replaying them over the stored daily history (up to 5 years).
 * Computed in the background: "computing" until the first table is ready.
 */
export type EvidenceResponse =
  | { status: "computing"; error?: undefined; startedAt: number; progress: { done: number; total: number } }
  | {
      status: "ready";
      error?: undefined;
      table: EvidenceTable;
      computedAt: number;
      /** How long the replay took. */
      ms: number;
      /** A newer table (a new session was stored) is being computed; this one is still valid until then. */
      updating: boolean;
      /** Which F&O list decided membership (point-in-time or today's). */
      universeNote: string;
      /** The cost model behind the net R, and what one round trip costs. */
      costs: { preset: CostPresetId; label: string; roundTripPct: number };
      /** The BTST live record per overnight screen (null when it couldn't be read). */
      live: Record<string, LiveScreenRecord> | null;
      /** What the table was computed from and the hash of the table. POST it to /api/plan/evidence/replay to compute it again. */
      stamp: RunStamp;
      /** Time Machine: the five years ending this day, counting only trades that closed by it. */
      asOf?: number;
    }
  | { status: "error"; error: string };

/** POST /api/plan/evidence/replay: the stamped table computed again from scratch, with its own stamp. */
export type EvidenceReplayResponse =
  | { status: "ready"; error?: undefined; table: EvidenceTable; universeNote: string; ms: number; stamp: RunStamp }
  | { status: "error"; error: string };

// ------------------------------------------------------------------ /api/plan/ledger (the sealed daily plan, #33)

/** The server's sealing job (src/server/services/planLedger.ts). */
export interface PlanLedgerJob {
  /** False when sealing is switched off (PLAN_LEDGER=off) or no Market Data Hub is configured; `reason` says which. */
  enabled: boolean;
  reason: string | null;
  /** Holidays come from the hub's trading calendar; false: weekends only. */
  calendar: boolean;
  /** When the next close seal is due (epoch ms). */
  nextCloseAt: number | null;
  /** The latest attempt per day and kind, newest first (a skip says why). */
  recent: Array<{ day: number; kind: SealKind; outcome: "sealed" | "skipped" | "failed"; reason: string | null; at: number }>;
  /** Each seal's hash is published outside the ledger (PLAN_LEDGER_PUBLISH_CMD). */
  publish: boolean;
}

/**
 * GET /api/plan/ledger?from&to (YYYY-MM-DD; default the last 30 days): the sealed records, oldest
 * first, with the record before the first one (`after`), so the slice verifies on its own
 * (verifyLedger(entries, after)). A whole-ledger export: ?from=2000-01-01.
 */
export type PlanLedgerResponse =
  | { status: "ready"; error?: undefined; entries: LedgerRecord[]; after: { seq: number; hash: string } | null; total: number; head: { seq: number; hash: string; day: number; kind: SealKind } | null; today: number; job: PlanLedgerJob }
  | { status: "past"; error: string }
  | { status: "error"; error: string };

/**
 * GET /api/plan/grades (?asOf=YYYY-MM-DD in the Time Machine): every sealed idea graded on the
 * stored daily bars up to `through`, the default book followed, and each setup's live record
 * against its evidence (src/core/plan/grade.ts, drift.ts). "computing" while the evidence table it
 * is judged against is being computed.
 */
export type PlanGradesResponse =
  | {
      status: "ready";
      error?: undefined;
      /** Last session the grades read (day key), and the plan day the demotions are for (observations completed before it count). */
      through: number;
      planDay: number;
      /** Seals read, and the first sealed day (null: an empty ledger). */
      seals: number;
      firstDay: number | null;
      /** The live record (one seal per day), plan ideas only; and the ideas held back from demoted setups. */
      summary: GradeSummary;
      heldBack: GradeSummary;
      /** Close seals against final seals (plan ideas of each kind): the 3:15 PM price against the day's close. */
      byKind: Record<SealKind, GradeSummary>;
      book: BookSummary & { riskPerTrade: number };
      /** The counted ideas of the last 60 days, newest first. */
      recent: GradedIdea[];
      drift: Record<string, SetupDrift>;
      /** What the plan of `planDay` holds back (screen id → why). */
      demoted: Record<string, string>;
      test: { k: number; h: number; clip: number; minDays: number };
      notes: string[];
      /** Time Machine: the day graded (seals made after its close aren't read). */
      asOf?: number;
    }
  | { status: "computing"; error?: undefined }
  | { status: "error"; error: string };

/** GET /api/plan/ledger/verify: the whole chain checked end to end, published hashes against it, and the trading days with no seal. */
export type PlanLedgerVerifyResponse =
  | {
      status: "ready";
      error?: undefined;
      verification: LedgerVerification;
      /** The hashes the server published outside (when PLAN_LEDGER_PUBLISH_CMD is set), checked against the chain. */
      anchors: { checked: number; ok: boolean; problems: string[] };
      /** Trading days since the first seal with no close / final seal (the server was down, or had no live prices). */
      gaps: { close: number[]; final: number[]; calendar: boolean };
      checkedAt: number;
    }
  | { status: "past"; error: string }
  | { status: "error"; error: string };

/** Body of POST /api/backtest/replay and /api/plan/evidence/replay. */
export interface ReplayRequest {
  stamp: RunStamp;
}

// ------------------------------------------------------------------ /api/trades (the trade journal)

/**
 * One trade you took: from the daily plan (long only) or logged from a Flow board setup (#131),
 * which can be short and is closed the same session ("intraday" exit rule).
 */
export interface TradeDto {
  id: string;
  symbol: string;
  /** The plan's screen; "flow" for a Flow setup. */
  screenId: string;
  side: "long" | "short";
  /** "plan" (the daily plan) or "flow" (a Flow board setup). */
  source: TradeSource;
  /** The Flow pick (or board setup) it was logged from; null for plan trades. */
  setupId: string | null;
  /** Cash: `lots` is the share count and `lotSize` 1. Older trades are futures. */
  instrument: "cash" | "futures";
  /** The plan when you took it. */
  plannedEntry: number;
  stop: number;
  target: number | null;
  /** See ExitRule in src/core/plan/instructions.ts ("next-open", "stop-target", "time", "trail-low:10"). */
  exitRule: string;
  holdSessions: number;
  /** Your fill. */
  entryPrice: number;
  /** Epoch ms of the entry, and its IST session (day key). */
  entryAt: number;
  entryDay: number;
  lots: number;
  lotSize: number;
  quantity: number;
  status: "open" | "closed";
  exitPrice: number | null;
  exitAt: number | null;
  exitReason: ExitReason | null;
  /** What the plan would have exited at (for slippage). */
  plannedExit: number | null;
  notes: string | null;
  createdAt: number;
  /** How the plan said to buy, the lots it sized, and whether the entry's time of day was given; null on trades recorded before the coach (#42). */
  entryKind: EntryKind | null;
  planLots: number | null;
  entryTimed: boolean | null;
}

export type TradeSource = "plan" | "flow";

export interface TradesResponse {
  trades: TradeDto[];
  /** Per open trade: session of the hold, R at the last stored close, today's action (the browser re-checks it on live prices). */
  tracks: Record<string, TradeTrack>;
  /** Closed trades only. */
  journal: JournalSummary;
}

/**
 * GET /api/plan/returns?symbols=A,B[&asOf=YYYY-MM-DD]: the last 120 sessions of daily log returns
 * of the stocks and NIFTY, lined up on NIFTY's sessions; the browser builds issue #40's risk model
 * from them (src/core/risk). In the Time Machine the window ends at that day's close.
 */
/** GET /api/value (issue #105): the value screen; ?asOf=YYYY-MM-DD uses only statements public by that day. */
/** GET /api/value/company?symbol= (issue #105): a company's statement history and point-in-time P/E; ?asOf= as /api/value. */
export type ValueCompanyResponse = { status: "ready"; company: ValueCompany } | { status: "unavailable"; reason: string } | { status: "error"; error: string };

export type ValueScreenResponse =
  | { status: "ready"; screen: ValueScreen }
  /** The first build of the day reads ~1,400 stocks' bars from the hub: poll. */
  | { status: "syncing"; progress: { done: number; total: number }; stage: string }
  /** The hub has no fundamentals (an older hub, or `hub data fundamentals` never run). */
  | { status: "unavailable"; reason: string }
  | { status: "error"; error: string };

export type RiskReturnsResponse =
  | {
      status: "ready";
      /** Day keys, oldest first; null in a series = no bar that session (or the one before). */
      sessions: number[];
      benchmark: Array<number | null>;
      returns: Record<string, Array<number | null>>;
      /** Each stock's industry (NSE's index lists: today's classification). */
      industries: Record<string, string>;
      /** Stocks with no daily bars in the window. */
      missing: string[];
      notes: string[];
    }
  | { status: "syncing"; progress: { done: number; total: number } }
  | { status: "error"; error: string };

/** GET /api/plan/stress: the crash windows' daily paths for the stress test (src/core/risk/stress.ts). */
export type StressPathsResponse =
  | {
      status: "ready";
      /** Per scenario (CRASHES' ids): NIFTY's, the stocks' and their sectors' paths relative to the base close. */
      scenarios: ScenarioPaths[];
      /** Each stock's industry (today's classification). */
      industries: Record<string, string>;
      notes: string[];
    }
  | { status: "syncing"; progress: { done: number; total: number } }
  | { status: "error"; error: string };

/** POST /api/trades: "I took it". */
export interface TradeCreateRequest {
  symbol: string;
  screenId: string;
  plannedEntry: number;
  stop: number;
  target: number | null;
  exitRule: string;
  holdSessions: number;
  entryPrice: number;
  /** Epoch ms; default now. */
  entryAt?: number;
  lots: number;
  lotSize: number;
  notes?: string | null;
  /** How the plan said to buy ("close", "buy-stop", "btst"); BTST is implied by the exit rule "next-open". */
  entryKind?: EntryKind | null;
  /** Lots the plan sized for you (0 = none: too big for your risk, or no room). */
  planLots?: number | null;
  /** False when only the date of the entry is known (its time is then 3:25 PM IST); default true. */
  entryTimeKnown?: boolean;
  /** Default "long"; "short" only for a Flow setup. */
  side?: "long" | "short";
  /** Default "plan". A "flow" trade uses screenId "flow", the "intraday" exit rule and a `setupId`. */
  source?: TradeSource;
  setupId?: string | null;
  /** Default "futures". Cash: `lots` = shares, `lotSize` = 1. */
  instrument?: "cash" | "futures";
}

/** PATCH /api/trades/:id: fix a fill, the size, the stop or the notes. */
export type TradeUpdateRequest = Partial<Pick<TradeCreateRequest, "entryPrice" | "entryAt" | "lots" | "stop" | "target" | "notes">>;

/** GET /api/trades/coach: the trade coach (#42) on your journal; live only. */
export type CoachResponse = { status: "ready"; report: CoachReport; computedAt: number; ms: number } | { status: "past"; error: string } | { status: "error"; error: string };

// ------------------------------------------------------------------ paper trading in a replay (#32): /api/paper?asOf=YYYY-MM-DD

/** POST /api/paper?asOf=: paper-take a plan idea on the day shown (its fills come from the replayed bars, not from you). */
export interface PaperTakeRequest {
  symbol: string;
  screenId: string;
  entryKind: EntryKind;
  plannedEntry: number;
  stop: number;
  target: number | null;
  exitRule: string;
  holdSessions: number;
  lots: number;
  lotSize: number;
  /** The evidence's expected net R per trade for the setup (shown beside what the paper trades made). */
  expectedR?: number | null;
}

export interface PaperTradeDto extends PaperTradeRow {
  lots: number;
  lotSize: number;
  createdAt: number;
}

/** GET /api/paper?asOf=: the current paper session, every trade graded as of that day's close. */
export interface PaperResponse {
  session: { id: string; createdAt: number; name: string | null };
  /** The day graded (day key). */
  day: number;
  trades: PaperTradeDto[];
  summary: PaperSummary;
  costs: { preset: CostPresetId; label: string };
  /** Earlier sessions (newest first): trades in each. */
  earlier: Array<{ id: string; createdAt: number; closedAt: number | null; trades: number }>;
  notes: string[];
}

/** POST /api/trades/:id/close */
export interface TradeCloseRequest {
  exitPrice: number;
  /** Epoch ms; default now. */
  exitAt?: number;
  reason: ExitReason;
  notes?: string | null;
}

// ------------------------------------------------------------------ GET /api/backtest?universe

/** What a backtest can run on: the stored daily history of a universe. */
export interface BacktestInfoResponse {
  universe: string;
  label?: string;
  /** Stocks in the universe / with stored history. */
  symbols: number;
  covered: number;
  /** Stored sessions (null when nothing is stored). */
  history: { from: number; to: number; sessions: number; dates: number[] } | null;
  /** First session with enough warm-up (60 sessions) for any signal; most screens need more. */
  warmupDate: number | null;
  /** Reading the universe's daily bars from the Market Data Hub: `active` while it runs or the hub is still downloading `queued` symbols. */
  sync?: { active: boolean; queued: number; message: string; error: string | null };
}

// ------------------------------------------------------------------ POST /api/backtest

export interface BacktestRequest {
  universe: string;
  screenIds: string[];
  /** Period (session day keys); null = all stored history the screens can use. */
  from: number | null;
  to: number | null;
  /** Holding period in sessions for every screen; null = each screen's default. */
  holdBars: number | null;
  capital: number;
  riskPct: number;
  maxPositions: number;
  /** Total open notional ≤ equity × this. */
  maxLeverage: number;
  entry: EntryMode;
  costPreset: CostPresetId;
  /** Overrides the preset's slippage. */
  slippage?: CostModel["slippage"];
  /** "lots": whole futures lots (NSE lot file); "shares": whole shares. */
  sizing: "lots" | "shares";
  /** Out-of-sample share at the end of the period, e.g. 0.3. */
  oosFraction: number;
}

export type BacktestResponse =
  | {
      status: "ready";
      error?: undefined;
      universe: string;
      /** Stocks the scan covered. */
      symbols: number;
      result: BacktestResult;
      /** Cost model actually used (preset + overrides). */
      costs: CostModel;
      runtime: { scanMs: number; simMs: number; scanCached: boolean; cached: boolean };
      /** What the run was computed from (data hash, commit, parameters) and the hash of its result. POST it to /api/backtest/replay to run it again. */
      stamp: RunStamp;
    }
  | { status: "error"; error: string };

// ------------------------------------------------------------------ POST /api/lab/run (the Signal Lab)

/** A Signal Lab run: one signal over a universe and period (src/core/lab). */
export interface LabRequest {
  universe: string;
  /** A signal id from src/core/lab/signals.ts (`momentum-12-1`, `screen:pos-52w-high`, …). */
  signal: string;
  /** The signal's parameters (unknown keys dropped, values clamped to the signal's bounds). */
  params: Record<string, number>;
  /** Formation days (day keys); null = from the first session with a value / to the newest. Before the store's 5 years: read from the hub's archive (opt-in, slower). */
  from: number | null;
  to: number | null;
  /** Forward horizons in sessions (1–63). */
  horizons: number[];
  /** Buckets (2–10; 5 = quintiles). */
  quantiles: number;
  costPreset: CostPresetId;
  /** Rank by minus the signal (its lowest values in the top bucket). Absent = false. */
  reverse?: boolean;
  /** Forward returns to the close (default, absent) or to the open k sessions later ("close-open": the BTST exit). */
  forward?: "close-close" | "close-open";
}

export type LabResponse =
  | {
      status: "ready";
      error?: undefined;
      report: LabReport;
      /** The cost preset behind the net numbers. */
      costs: { preset: CostPresetId; label: string };
      runtime: { loadMs: number; signalMs: number; labMs: number; scanCached: boolean; cached: boolean };
      /** What the run was computed from and the hash of the report. POST it to /api/lab/replay to run it again. */
      stamp: RunStamp;
      /** The run's trials in the multiple-testing record (#24); GET /api/lab/trials?idea= for the deflated Sharpe ratios. */
      trials: LabTrialRecord;
    }
  | { status: "error"; error: string };

/** What a Lab run added to the trial record: one trial per horizon of the idea (the signal). */
export interface LabTrialRecord {
  ideaId: string;
  recorded: number;
  /** Horizons not recorded (too few observations, no variance) and why. */
  skipped: Array<{ horizon: number; reason: string }>;
  /** The record couldn't be written: the run's trials are NOT counted. */
  error: string | null;
}

// ------------------------------------------------------------------ GET /api/analyze?symbols=A,B

export interface AnalyzedStock {
  symbol: string;
  name: string;
  industry: string;
  /** No cached daily history for this symbol (not in a scanned universe yet). */
  missing?: boolean;
  live?: boolean;
  date?: number;
  close?: number;
  changePct?: number;
  facts?: StockFacts;
  /** Plan read off the chart (pattern levels, else support / resistance). */
  plan?: TradePlan;
  warnings?: string[];
}

export interface AnalyzeResponse {
  stocks: AnalyzedStock[];
}

// ------------------------------------------------------------------ GET /api/universe/presets

export interface PresetList {
  id: string;
  name: string;
  group: "fno-sector" | "curated" | "index";
  symbols: string[];
}

export interface PresetsResponse {
  presets: PresetList[];
}

// ------------------------------------------------------------------ GET /api/results

export interface ResultsResponse {
  /** False until the Market Data Hub has answered (the calendar is best-effort). */
  available: boolean;
  fetchedAt: number;
  events: ResultsEvent[];
  /** Time Machine: results dated in the week up to this day only (which later dates had been announced isn't stored). */
  asOf?: AsOfInfo;
}

// ------------------------------------------------------------------ GET /api/highlow?after=seq

export type ScanStatus = "live" | "closed" | "no-hub" | "starting";

export interface HighLowResponse {
  status: ScanStatus;
  /** IST trading day the sequence belongs to; a new day restarts `seq`. */
  day: number;
  seq: number;
  instruments: number;
  /** F&O stocks whose near-month future is in the sweep (contracts come from the hub, loaded in the background). */
  futures: number;
  lastPollAt: number;
  /** How often the full sweep runs right now (paced by the hub's broker budget); null when not sweeping or the budget is spent. */
  sweepMs: number | null;
  totals: { highs: number; lows: number };
  /** Events with seq > `after`, oldest first. */
  events: HLEvent[];
}

// ------------------------------------------------------------------ GET /api/lots

export interface LotsResponse {
  lots: Record<string, number>;
  /** "hub": from the Market Data Hub; "disk": its last copy saved here; "none": not known yet; "as-of": a Time Machine day's. */
  source: "hub" | "disk" | "none" | "as-of";
  fetchedAt: number;
  /** Time Machine: lot sizes as traded that day (in that day's shares), or the stand-in and why. */
  asOf?: AsOfInfo;
}

// ------------------------------------------------------------------ GET /api/futures?symbol

/** A stock's listed futures contracts, from the hub (GET /v1/fo/contracts). */
export interface FuturesResponse {
  symbol: string;
  /** False when the hub has no futures for it (not an F&O stock) or couldn't answer. */
  available: boolean;
  lot: number | null;
  /** Tickers are app symbols too: chart and quote them like a stock (e.g. "SBIN26NOVFUT"). Expiry is a day key. */
  contracts: Array<{ ticker: string; expiry: number; kind: "near" | "next" }>;
}

// ------------------------------------------------------------------ GET /api/options?symbol&range (issue #36)

/** How much IV history the Options panel asks for. Every range reaches at least the year the IV rank needs. */
export type OptionRange = "1y" | "5y" | "all";

/** Why there are no option summaries to show: no hub, a hub too old for them (404), nothing stored yet, nothing on or before the day, or another error. */
export type OptionsUnavailableReason = "no_hub" | "old_hub" | "not_ready" | "not_found" | "error";

/**
 * An underlying's daily option summaries (the Market Data Hub's, from NSE's
 * F&O bhavcopy), as of today or the Time Machine's day: nothing after it.
 */
export type OptionsResponse =
  | {
      status: "ready";
      /** The hub ticker asked for (a future's underlying: SBIN26NOVFUT → SBIN). */
      symbol: string;
      range: OptionRange;
      /** The newest option day on or before the day shown, in full. */
      day: OptionDay;
      view: OptionView;
      /** iv30 against the 365 days up to `day` (null with under 60 days of it). */
      rank: IvRank | null;
      /** Every day of the range up to `day`, oldest first (for the IV chart). */
      history: OptionPoint[];
      /** The hub's first stored option day (any underlying). */
      knownFrom: string | null;
      /** The hub's newest stored option day; null in the Time Machine (it is after the day shown). */
      lastDate: string | null;
      notes: string[];
      asOf?: AsOfInfo;
    }
  | { status: "empty"; symbol: string; range: OptionRange; message: string; knownFrom: string | null; lastDate: string | null; asOf?: AsOfInfo }
  | { status: "unavailable"; symbol: string; reason: OptionsUnavailableReason; message: string; asOf?: AsOfInfo };

/** One underlying in the day's cross-section (GET /api/options/day). */
export interface OptionsDayRow {
  symbol: string;
  kind: "stock" | "index";
  spot: number | null;
  iv30: number | null;
  /** The hub's rank of iv30 against the symbol's own prior year (0–100; null with under 60 days). */
  ivPercentile: number | null;
  nearIv: number | null;
  /** The near straddle's move to expiry, % of the forward, and the days to that expiry. */
  movePct: number | null;
  moveDays: number | null;
  pcrOi: number | null;
  skew25: number | null;
  optionToStock: number | null;
}

/** Every underlying's option summary on the newest stored day on or before today / the Time Machine's day. */
export type OptionsDayResponse =
  | { status: "ready"; day: number; date: string; rows: OptionsDayRow[]; notes: string[]; asOf?: AsOfInfo }
  | { status: "unavailable"; reason: OptionsUnavailableReason; message: string; asOf?: AsOfInfo };

// ------------------------------------------------------------------ GET /api/options/cone?symbol (issue #37)

/**
 * What the chart's expected-move cones need for one underlying, as of today or
 * the Time Machine's day: the newest option day's IV per listed expiry, the
 * trading days from that day to the last expiry (for bar positions), and the
 * results move when the stock reports before the last expiry.
 */
export type OptionConeResponse =
  | {
      status: "ready";
      /** The hub ticker (a future's underlying). */
      symbol: string;
      kind: "stock" | "index";
      /** The option day the IVs are from (day key) and its ISO date. */
      day: number;
      date: string;
      spot: number | null;
      /** IV per expiry, nearest first (the hub's near and next). */
      expiries: ExpiryVol[];
      /** Trading days (day keys) from a week before the option day to the last expiry. */
      sessions: number[];
      /** False when the hub's calendar couldn't be read: weekdays stand in, holidays aren't skipped. */
      calendar: boolean;
      /** Results before the last expiry, what options price for them and what the last results did; null when none are due (or in the Time Machine). */
      results: ResultsMoveView | null;
      notes: string[];
      asOf?: AsOfInfo;
    }
  | { status: "empty"; symbol: string; message: string; asOf?: AsOfInfo }
  | { status: "unavailable"; symbol: string; reason: OptionsUnavailableReason; message: string; asOf?: AsOfInfo };

// ------------------------------------------------------------------ the Market Data Hub's health

/** A Market Data Hub's health as Tradex last saw it (GET /v1/status). */
export interface HubHealth {
  /** HUB_URL and HUB_KEY are set. Without them Tradex has only labelled sample data. */
  configured: boolean;
  /** The hub's address (origin only; empty when not configured). */
  url: string;
  reachable: boolean;
  /** Why the last status request failed. */
  error: string | null;
  version: string | null;
  /** The hub's own health check: `problems` are worth an alert, `warnings` worth knowing (null when unknown). */
  healthy: boolean | null;
  problems: string[];
  warnings: string[];
  /** The hub's own broker login (null when unknown). */
  brokerConnected: boolean | null;
  /**
   * The hub has no broker (end-of-day mode): daily candles, screens, backtests
   * and the plan work from NSE's daily files; live quotes and intraday charts don't exist.
   */
  endOfDay: boolean;
  /** The hub's own words for its mode, when it isn't the full one. */
  modeNote: string | null;
  /** The hub's live feed: socket, polling, mixed, idle or down (null when unknown). */
  feed: string | null;
  /** Tradex's price stream from the hub is open. */
  streamOpen: boolean;
  checkedAt: number;
}

// ------------------------------------------------------------------ GET /api/broker/usage

/** The hub's broker data-API calls today and in the last minute, against its caps (zeros until it has answered). */
export type ApiUsageResponse = BudgetSnapshot & {
  plan: "standard" | "prime";
  /** The hub paused its broker calls after a 429. */
  coolingDown: boolean;
  hub: HubHealth;
};

// ------------------------------------------------------------------ GET /api/broker/status

/** How Tradex reaches the market: always through a Market Data Hub. */
export interface BrokerStatusResponse {
  connected: boolean;
  mode: "hub";
  /** e.g. "Connected via Market Data Hub" or "Connect a Market Data Hub". */
  label: string;
  hub: HubHealth;
  error?: string;
}

// ------------------------------------------------------------------ GET /api/data/sources

export interface DataSourceStatus {
  id: string;
  label: string;
  kind: SourceKind;
  /** What it can serve. */
  provides: Array<"history" | "quotes" | "stream">;
  /** Null when ready; otherwise why it's skipped (resting after errors). */
  unavailable: string | null;
  /** Last error and when it may be tried again. */
  lastError: string | null;
  restingUntil: number | null;
}

export interface DataSourcesResponse {
  /** In the order they're tried. */
  sources: DataSourceStatus[];
  stream: { mode: StreamStatus["mode"]; source: string | null; live: number; polled: number };
}

// ------------------------------------------------------------------ GET /api/data/hub

/** One dataset the hub keeps current (NSE files, candles), for the read-only Market data panel. */
export interface HubDatasetStatus {
  id: string;
  label: string;
  /** Newest session / trade date it holds (YYYY-MM-DD), when it says. */
  session: string | null;
  /** When the hub last refreshed it (epoch ms). */
  updatedAt: number | null;
  /** e.g. "224 lot sizes", "2 series · 310 candles". */
  detail: string | null;
  error: string | null;
}

/** "Market data: provided by your hub": its health, freshness and broker budget (Tradex's key can't change anything there). */
export interface MarketDataStatus {
  hub: HubHealth;
  datasets: HubDatasetStatus[];
  broker: { configured: boolean | null; connected: boolean | null; lastLoginError: string | null };
  budget: ApiUsageResponse | null;
  /** The scopes of Tradex's key on the hub. */
  scopes: string[];
  /** Tradex's own daily-bar store (screener, backtests): what it holds and what the hub is still downloading. */
  store: { message: string; queued: number };
}

// ------------------------------------------------------------------ GET /api/health/details

/** How fresh one dataset is. `waiting`: the next file isn't due yet; `late`: due, but fine on a holiday. */
export type FreshnessState = "ok" | "waiting" | "late" | "stale" | "error" | "missing" | "info";

/** One dataset on the /health page: what it holds, how fresh, and what in Tradex reads it. */
export interface DatasetHealth {
  id: string;
  label: string;
  /** Kept by the hub, or Tradex's own cache of it. */
  owner: "hub" | "tradex";
  state: FreshnessState;
  /** Newest session / trade date it holds (YYYY-MM-DD), when it has one. */
  asOf: string | null;
  /** When it was last refreshed (epoch ms). */
  updatedAt: number | null;
  /** e.g. "224 lot sizes", "239 series · 280,239 candles". */
  detail: string | null;
  /** Why it's in this state, in plain words (null when ok). */
  message: string | null;
  /** The newest refresh attempt's error, when that attempt failed. */
  error: string | null;
  /** What in Tradex shows it, e.g. "Screener, plan, backtests". */
  usedBy: string;
}

/** A background job: the hub's backfills and gap repair, Tradex's daily-bar sync, plan evidence and Day High/Low sweep. */
export interface JobHealth {
  id: string;
  label: string;
  owner: "hub" | "tradex";
  state: "running" | "queued" | "paused" | "idle" | "done" | "failed" | "cancelled" | string;
  /** Progress, e.g. "120 / 239". */
  progress: string | null;
  message: string | null;
  /** Last activity (epoch ms). */
  updatedAt: number | null;
}

/** One reason a number may be old or missing. */
export interface HealthIssue {
  severity: "problem" | "warning" | "info";
  /** Which part it's about: hub, broker, budget, live, data, jobs, tradex. */
  area: string;
  text: string;
}

/** A recent warning or error from the server's log. */
export interface HealthLogEntry {
  time: number;
  level: "warn" | "error";
  msg: string;
  requestId?: string;
  detail?: string;
}

/** The hub's broker socket (from its /v1/status). */
export interface HubFeedHealth {
  mode: string;
  socket: string | null;
  socketSymbols: number;
  polledSymbols: number;
  capacity: number | null;
  lastTickAt: number | null;
  reconnects: number;
  pollingStopped: string | null;
}

/** Tradex's one SSE connection to the hub's /v1/stream. */
export interface HubStreamHealth {
  running: boolean;
  open: boolean;
  openedAt: number | null;
  symbols: number;
  connects: number;
  /** Failed attempts in a row. */
  failures: number;
  lastError: string | null;
  lastErrorAt: number | null;
  /** Last data or heartbeat from the hub. */
  lastHeardAt: number | null;
}

/** The hub's data-quality findings (shapes in src/core/quality/findings.ts, where they're built). */
export type { DataQualityFinding, DataQualityReport };

/** GET /api/health/quality (signed in): the hub's data-quality findings, for the terminal's alerts. */
export interface DataQualityResponse {
  checkedAt: number;
  /** Null without a hub, or with a hub too old to run the checks. */
  quality: DataQualityReport | null;
}

/** GET /api/health/details (signed in): everything the /health page shows. */
export interface HealthReport {
  checkedAt: number;
  /** ok: nothing stale; degraded: something is stale or failing; down: no market data at all (no hub, or unreachable). */
  verdict: "ok" | "degraded" | "down";
  /** Why a number may be old, worst first. Empty when all is well. */
  issues: HealthIssue[];
  /** e.g. "Open until 15:30 IST", "Closed: weekend". */
  market: { open: boolean; label: string };
  tradex: { version: string; startedAt: number; uptimeSec: number; node: string; logLevel: string; metricsToken: boolean; logCounts: { warn: number; error: number } };
  hub: HubHealth & {
    uptimeSec: number | null;
    keyName: string | null;
    scopes: string[];
    /** Open price streams on the hub (every app). */
    streams: number | null;
  };
  broker: {
    configured: boolean | null;
    connected: boolean | null;
    ownsConnection: boolean | null;
    lastLoginAt: number | null;
    lastLoginError: string | null;
    loginRetryAfter: number | null;
  };
  budget: {
    plan: "standard" | "prime";
    usedToday: number;
    dayCap: number;
    usedThisMinute: number;
    minuteCap: number;
    byPriority: Record<string, number>;
    strikes: number;
    slowed: boolean;
    coolingDown: boolean;
    stoppedForToday: boolean;
  } | null;
  live: {
    hubFeed: HubFeedHealth | null;
    hubStream: HubStreamHealth | null;
    /** Tradex's own price pipeline to the browser. */
    market: { mode: StreamStatus["mode"]; source: string | null; live: number; polled: number; subscribers: number; lastTickAt: number | null; lastPollAt: number | null; lastRestartAt: number | null };
    /** Chart and quote sources, and whether one is resting after errors. */
    sources: Array<{ id: string; label: string; lastError: string | null; restingUntil: number | null }>;
  };
  datasets: DatasetHealth[];
  /** The hub's data-quality checks (null without a hub, or with one too old to run them). */
  quality: DataQualityReport | null;
  jobs: JobHealth[];
  errors: HealthLogEntry[];
  /** The Claude integration (#161): on/off, today's tokens and the last error. Absent on older servers. */
  ai?: AiHealth;
}

// ------------------------------------------------------------------ /api/alerts, /api/brief (issue #35)

/** A server-side alert rule (src/core/alerts/evaluate.ts). */
export interface AlertRuleDto {
  id: string;
  kind: "price" | "move";
  symbol: string;
  /** price: the level; move: the % threshold. */
  level: number;
  direction: PriceDirection | MoveDirection;
  label: string;
  tag: AlertTag;
  armedAt: number;
  /** price: when it fired (null = armed); move: the last time it fired. */
  triggeredAt: number | null;
  createdAt: number;
}

/** Something that fired (an alert, or the morning brief), once per trigger. */
export interface AlertEventDto {
  id: string;
  kind: AlertKind | "brief";
  ruleId: string | null;
  symbol: string;
  price: number | null;
  title: string;
  detail: string;
  tone: AlertTone;
  firedAt: number;
  /** Per channel: "sent", "off", or why it failed. */
  delivery: Record<string, string> | null;
}

/** The server's alerts job, for the panel's status line. */
export interface AlertsJobStatus {
  /** The job runs in this server (a hub is set and ALERTS isn't off). */
  running: boolean;
  /** Checking now (market hours on a trading day). */
  checking: boolean;
  /** Why not running or not checking (null when checking). */
  reason: string | null;
  /** Last time quotes were checked (epoch ms). */
  lastCheckAt: number | null;
  /** How often it checks, ms. */
  everyMs: number;
}

/** GET /api/alerts: your rules and the newest alerts that fired. */
export interface AlertsResponse {
  rules: AlertRuleDto[];
  /** Newest first (at most 100). */
  events: AlertEventDto[];
  job: AlertsJobStatus;
}

/** POST /api/alerts */
export interface AlertCreateRequest {
  kind: "price" | "move";
  symbol: string;
  level: number;
  direction: PriceDirection | MoveDirection;
  label?: string;
  tag?: AlertTag;
}

/** POST /api/alerts/batch: several at once (a plan's levels; moving browser-only alerts to the server). */
export interface AlertBatchRequest {
  alerts: AlertCreateRequest[];
}

/** GET/PUT /api/alerts/settings. Secrets are never sent back: the token only as a hint. */
export interface AlertSettingsDto {
  telegram: {
    enabled: boolean;
    /** A token and chat id are stored. */
    configured: boolean;
    /** The bot id and the token's last 4 characters, e.g. "123456789:…AbCd". */
    tokenHint: string | null;
    chatId: string | null;
    /** A token is stored but can't be decrypted (NEXTAUTH_SECRET changed): enter it again. */
    tokenUnreadable: boolean;
  };
  push: {
    /** The server has VAPID keys (.env), so push can be turned on. */
    available: boolean;
    /** The VAPID public key, for the browser's subscription (null when not available). */
    publicKey: string | null;
    enabled: boolean;
    /** Browsers subscribed. */
    devices: number;
  };
  /** Automatic alerts: today's sealed buy-stop ideas triggering. */
  flowAlerts: boolean;
  planAlerts: boolean;
  /** Automatic alerts: open trades reaching their stop or target. */
  tradeAlerts: boolean;
  /** Send the 08:45 IST brief to the channels that are on. */
  brief: boolean;
}

export interface AlertSettingsUpdate {
  telegramEnabled?: boolean;
  /** A new token; "" removes it. Omit to keep the stored one. */
  telegramToken?: string;
  telegramChatId?: string;
  pushEnabled?: boolean;
  flowAlerts?: boolean;
  planAlerts?: boolean;
  tradeAlerts?: boolean;
  brief?: boolean;
  /** The browser's watchlist symbols (for the brief's results section). */
  watchlist?: string[];
}

/** POST /api/alerts/push: a browser's subscription (PushSubscription.toJSON()). */
export interface PushSubscribeRequest {
  endpoint: string;
  keys: { p256dh: string; auth: string };
}

/** POST /api/alerts/test: send a test message. */
export interface AlertTestResponse {
  ok: boolean;
  /** Per channel: "sent", "off" or why it failed. */
  results: Record<string, string>;
}

/** GET /api/brief: today's pre-market brief, built now. */
export interface BriefResponse {
  brief: Brief;
}

// ── Flow board (docs/flow-board.md) ─────────────────────────────────────────

/** GET /api/flow/board[?instrument] — the live board, rebuilt by the server each minute. */
export type FlowBoardResponse =
  | { status: "ready"; board: FlowBoard }
  /** Outside the session: the last board of the most recent trading day (null if none stored). */
  | { status: "closed"; board: FlowBoard | null; nextOpen: number | null }
  /** The hub has no universe quotes yet (older hub, no broker, or the poller hasn't run). */
  | { status: "unavailable"; reason: string }
  | { status: "error"; error: string };

/** GET /api/flow/setup?symbol[&at] — one stock's 5-minute bars and structure, for the setup sheet chart. */
export type FlowSetupResponse =
  | { status: "ready"; symbol: string; bars: Array<{ time: number; open: number; high: number; low: number; close: number; volume: number }>; setup: IntradaySetup }
  | { status: "unavailable"; reason: string }
  | { status: "error"; error: string };

/** GET /api/flow/picks?from&to — the forward record and its stats. */
export type FlowPicksResponse =
  | { status: "ready"; picks: FlowPickRecord[]; stats: FlowStats; gate: FlowGateVerdict | null }
  | { status: "error"; error: string };

/**
 * GET /api/flow/replay?day&at[&instrument] — the board as it was at or before `at` (no look-ahead).
 * `source` says which: "recorded" = the exact board the server saved that minute (days it ran,
 * kept 15 days); "rebuilt" = rebuilt from the hub's 5-minute bars at completed 5-minute
 * boundaries (any other completed session of the last year), with `note` listing what the
 * rebuild could not know. `minutes` are the day's board times either way.
 */
export type FlowReplayResponse =
  | { status: "ready"; board: FlowBoard; minutes: number[]; source: "recorded" | "rebuilt"; note?: string }
  | { status: "unavailable"; reason: string }
  | { status: "error"; error: string };

export interface FlowSettings {
  instrument: FlowInstrument;
  /** Alerts are off by default unless the research gate passed. */
  alerts: boolean;
  maxAlertsPerDay: number;
}

// ------------------------------------------------------------------ /api/ai (issue #161)
//
// Claude, server-side only (src/server/ai). Off without ANTHROPIC_API_KEY: the
// status says so and the browser hides every AI control.

/** GET /api/ai/status: whether AI is on, and the signed-in user's tokens today against the daily cap. */
export interface AiStatusResponse {
  enabled: boolean;
  usedToday: number;
  /** AI_DAILY_TOKENS per user per IST day. */
  cap: number;
}

/** The /health page's AI row (all users together). */
export interface AiHealth {
  enabled: boolean;
  model: string | null;
  cap: number;
  tokensToday: number;
  callsToday: number;
  lastCallAt: number | null;
  lastError: { at: number; message: string } | null;
}

/** Where an "Explain this trade" came from. */
export type AiTradeKind = "plan" | "position" | "flow" | "setup";

/**
 * One trade's own Tradex numbers, as the browser already shows them: the only
 * data Claude sees (with the research verdicts in the system prompt). No
 * notes, names or account details. Unknown values are left out or null.
 */
export interface AiTradeFacts {
  symbol: string;
  side: "long" | "short";
  instrument: "futures" | "cash";
  /** The setup's name, e.g. "BTST · Strong close", "Flow intraday". */
  setup: string;
  entry: number;
  /** How the entry is taken, e.g. "buy-stop", "at the close", "limit at Z". */
  entryKind?: string;
  stop: number;
  target: number | null;
  /** The exit rule in words when there is no target, e.g. "Trail 10d", "Next open", "Out by 3:15 PM". */
  exit?: string;
  rr?: number | null;
  size?: { lots?: number; lotSize?: number; quantity?: number; riskRupees?: number; notionalRupees?: number };
  /** The setup score and its parts (points). */
  score?: { total: number; gating?: string; parts?: Array<{ label: string; points: number }>; penalties?: Array<{ label: string; points: number }> };
  /** Past signals of this setup (the screener's replay). */
  track?: { sessions?: number; signals?: number; avgR?: number | null; winPct?: number | null; breakEvenPct?: number | null; verdict?: string };
  /** The research verdict for this setup, said as the app says it. */
  evidence: { verdict: string; trades?: number; netRPerTrade?: number | null; last12mR?: number | null; t?: number | null; note?: string };
  /** The market regime, e.g. "NIFTY below its 200-day average". */
  regime?: string | null;
  sector?: { name: string; strength?: number | null; agrees?: boolean | null };
  /** e.g. "Results in 3 days (12 Dec)". */
  results?: string | null;
  fnoBan?: boolean | null;
  warnings?: string[];
  /** An open position: your fill, the day of the hold, the price and R now, today's action. */
  position?: { fill: number; session?: number; holdSessions?: number; price?: number; r?: number; action?: string; live?: boolean };
  /** A Flow board setup: strength, the 5-minute block, the ladder and the research gate. */
  flow?: {
    strength?: number | null;
    percentile?: number | null;
    rank?: number | null;
    status?: string;
    gate: string;
    block?: { top: number; bottom: number; state: string; displacement: string; legVolumeRatio: number | null } | null;
    ladder?: { z: number; s1: number; targets: Array<{ label: string; price: number }>; rr1: number | null; rr2: number | null; costPct: number } | null;
    tags?: { niftyAgrees?: boolean | null; sectorAgrees?: boolean | null; relVolume?: number | null; vwapSide?: string | null; oi?: string | null };
    checks?: string[];
  };
}

/** POST /api/ai/explain. `asOf`: when the numbers were true (epoch ms); with the facts it is the cache key for the day. */
export interface AiExplainRequest {
  kind: AiTradeKind;
  asOf: number;
  facts: AiTradeFacts;
}

/** Claude's explanation, in the shape structured outputs enforce. */
export interface AiExplanation {
  /** At most two sentences. */
  thesis: string;
  /** At most three. */
  risks: string[];
  /** At most three things to watch. */
  watch: string[];
  /** One sentence that states the research verdict honestly. */
  evidence: string;
}

export type AiExplainResponse =
  | {
      status: "ok";
      explanation: AiExplanation;
      /** The facts' time, shown as "from Tradex data as of …". */
      asOf: number;
      generatedAt: number;
      /** Served from the server's cache for the day (no tokens spent). */
      cached: boolean;
      /** Numbers in the answer that are not in the facts or the research verdicts (shown as a warning). */
      unverified: string[];
    }
  | { status: "off" }
  | { status: "capped"; usedToday: number; cap: number }
  | { status: "error"; error: string };


// ── Ask anything (#165): POST /api/ai/chat, a grounded chat over Tradex data ──
//
// The conversation lives only in the browser tab: each question sends the
// earlier turns as plain text, and the server keeps nothing but token usage.
// The answer streams back as Server-Sent Events (one AiChatEvent per `data:`).

/** One earlier turn, as the browser shows it. */
export interface AiChatTurn {
  role: "user" | "assistant";
  text: string;
}

/** The conversation so far, ending with the new question (a user turn). */
export interface AiChatRequest {
  messages: AiChatTurn[];
}

/** What a chat answer read: one entry per tool call, in order. */
export type AiChatSource = "plan" | "positions" | "journal" | "flow" | "quotes" | "setup" | "screener" | "value" | "evidence" | "regime" | "results";

export type AiChatEvent =
  /** Claude is reading Tradex data (a tool call), e.g. "Reading today's plan". */
  | { type: "tool"; source: AiChatSource; label: string }
  /** The next piece of the answer's text. */
  | { type: "text"; text: string }
  /** The answer is complete. `asOf`: when the data was read; `sources`: what it read; `unverified`: numbers in the answer found in none of it. */
  | { type: "done"; asOf: number; sources: AiChatSource[]; unverified: string[]; cutOff: boolean; usedToday: number; cap: number }
  | { type: "off" }
  | { type: "capped"; usedToday: number; cap: number }
  | { type: "error"; error: string };
