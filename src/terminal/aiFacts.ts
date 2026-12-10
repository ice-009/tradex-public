import type { AiTradeFacts, TradeDto } from "@/contracts/api";
import { FLOW_GATE } from "@/core/flow/gate";
import type { FlowBoard, FlowInstrument, FlowRow } from "@/core/flow/types";
import { DAY_MS } from "@/core/market/session";
import type { PlanIdea } from "@/core/plan/builder";
import { VERDICT_LABEL, type EvidenceTable, type MarketState } from "@/core/plan/evidence";
import type { TradeTrack } from "@/core/plan/tracker";
import type { TrackRecord } from "@/core/screener/backtest";
import type { SetupScore } from "@/core/screener/score";
import { SCREEN_MAP, type ScreenDef, type ScreenerRow } from "@/core/screener/screens";
import type { CheckItem, Tone } from "./kit";

// "Explain this trade" (#161): each trade's own Tradex numbers as the compact
// JSON Claude sees (AiTradeFacts). Pure: one builder per place the ✦ button
// sits (plan idea, open position, Flow setup sheet, trade setup card), tested
// in aiFacts.test.ts. Only numbers the app already shows; never notes, names
// or account details. Every builder carries the research verdict, said the way
// the app says it, so the answer can't leave it out.

/** What every builder may add from shared feeds: the plan's evidence table and the results date. */
export interface FactsContext {
  evidence: EvidenceTable | null;
  /** e.g. "Results in 3 days (12 Dec)"; null when none is near or known. */
  results: string | null;
}

const round = (value: number | null | undefined, digits = 2): number | null => (value === null || value === undefined || !Number.isFinite(value) ? null : Math.round(value * 10 ** digits) / 10 ** digits);

/** Prices to the paisa, as the app shows them. */
const px = (value: number) => Math.round(value * 100) / 100;
const pxOrNull = (value: number | null) => (value === null ? null : px(value));

const REGIME: Record<MarketState, string> = { up: "NIFTY above its 200-day average", down: "NIFTY below its 200-day average" };

/** The flow gate's verdict as one line ("Inconclusive: no proven edge…"). */
export const FLOW_VERDICT = FLOW_GATE ? `Research gate ${FLOW_GATE.verdict}${FLOW_GATE.verdict === "pass" ? "" : ": no proven edge, the board is a watch list"}` : "No research gate verdict yet: the board is a watch list";

/** A plan screen's evidence verdict in this market, from the evidence table (null without one). */
function screenEvidence(table: EvidenceTable | null, screenId: string, state: MarketState | null): AiTradeFacts["evidence"] | null {
  const screen = table?.screens[screenId];
  if (!screen) return null;
  const bucket = state ? screen[state] : screen.all;
  return {
    verdict: `${bucket.eligible ? "Passes" : "Fails"} the 5-year test in this market (${VERDICT_LABEL[screen.verdict]})`,
    trades: bucket.n,
    netRPerTrade: round(bucket.mean),
    last12mR: round(bucket.recent.mean),
    t: round(bucket.t, 1),
  };
}

/** A day key (UTC midnight of an IST date) means "at that day's close"; anything else is a moment. */
export const isDayKey = (at: number) => at % DAY_MS === 0;

/** An idea in today's plan. */
export function planIdeaFacts(idea: PlanIdea, context: FactsContext): AiTradeFacts {
  const state = context.evidence?.lastState ?? null;
  const screen = SCREEN_MAP[idea.screenId];
  const { size } = idea;
  return {
    symbol: idea.symbol,
    side: "long",
    instrument: "futures",
    setup: screen?.name ?? idea.screenId,
    entry: px(idea.entry.price),
    entryKind: idea.entry.kind,
    stop: px(idea.stop),
    target: pxOrNull(idea.target),
    exit: idea.exitText,
    rr: idea.target !== null && idea.entry.price > idea.stop ? round((idea.target - idea.entry.price) / (idea.entry.price - idea.stop)) : null,
    size: size.status === "ok" ? { lots: size.lots, lotSize: size.lot, quantity: size.qty, riskRupees: Math.round(size.risk), notionalRupees: Math.round(size.notional) } : { lots: 0, lotSize: size.lot },
    score: { total: idea.row.score },
    evidence: {
      // Ideas reach the plan only when their screen passes in this market.
      ...(screenEvidence(context.evidence, idea.screenId, state) ?? { verdict: "Passes the 5-year test in this market" }),
      trades: idea.sampleN,
      netRPerTrade: round(idea.expectedR),
      last12mR: round(idea.recentR),
    },
    regime: state ? REGIME[state] : null,
    sector: { name: idea.row.industry },
    results: context.results,
    fnoBan: false,
    warnings: idea.row.warnings?.length ? idea.row.warnings : undefined,
  };
}

/** An open position from the journal, with today's track. */
export function positionFacts(trade: TradeDto, track: TradeTrack | null, context: FactsContext): AiTradeFacts {
  const flow = trade.source === "flow";
  const evidence = flow ? { verdict: FLOW_VERDICT } : (screenEvidence(context.evidence, trade.screenId, context.evidence?.lastState ?? null) ?? { verdict: "Plan screen: evidence not loaded" });
  return {
    symbol: trade.symbol,
    side: trade.side,
    instrument: trade.instrument,
    setup: flow ? "Flow intraday" : (SCREEN_MAP[trade.screenId]?.name ?? trade.screenId),
    entry: px(trade.plannedEntry),
    stop: px(trade.stop),
    target: pxOrNull(trade.target),
    exit: trade.exitRule === "intraday" ? "Out by 3:15 PM" : trade.exitRule,
    size: { lots: trade.lots, lotSize: trade.lotSize, quantity: trade.quantity },
    position: {
      fill: px(trade.entryPrice),
      ...(track ? { session: track.session, holdSessions: track.holdSessions, price: px(track.price), r: round(track.r) ?? undefined, action: track.text, live: track.live } : {}),
    },
    evidence,
    regime: !flow && context.evidence?.lastState ? REGIME[context.evidence.lastState] : null,
    results: context.results,
  };
}

/** A Flow board row's setup sheet: strength, the active block, the ladder, the checks and the gate. */
export function flowFacts(row: FlowRow, board: Pick<FlowBoard, "instrument" | "market">, checks: CheckItem[], size: { quantity: number | null; text: string }, status: string, instrument: FlowInstrument = board.instrument): AiTradeFacts | null {
  const ladder = row.setup?.ladder;
  if (!ladder) return null;
  const block = row.setup?.active ?? null;
  const nifty = board.market.nifty;
  return {
    symbol: row.symbol,
    side: row.side === "bull" ? "long" : "short",
    instrument,
    setup: "Flow intraday",
    entry: px(ladder.z),
    entryKind: "limit at Z, the order block's near edge",
    stop: px(ladder.s1),
    target: pxOrNull(ladder.targets[0]?.price ?? null),
    exit: "Out by 3:15 PM",
    rr: round(ladder.rr1),
    size: size.quantity ? (instrument === "cash" ? { quantity: size.quantity } : { lots: size.quantity }) : undefined,
    evidence: { verdict: FLOW_VERDICT },
    regime: nifty?.side ? `NIFTY one-sided ${nifty.side === "bull" ? "up" : "down"} today (strength ${round(nifty.strength)})` : "NIFTY not one-sided today",
    sector: { name: row.sector, agrees: row.tags.sectorAgrees },
    fnoBan: row.status.kind === "watch" && row.status.reasons.some((reason) => reason.code === "event" && /ban/i.test(reason.text)) ? true : null,
    flow: {
      strength: round(row.strength.strength),
      percentile: round(row.strength.percentile, 0),
      rank: row.strength.rank,
      status,
      gate: FLOW_GATE?.verdict ?? "none",
      block: block ? { top: px(block.top), bottom: px(block.bottom), state: block.state, displacement: block.displacement, legVolumeRatio: round(block.legVolumeRatio) } : null,
      ladder: { z: px(ladder.z), s1: px(ladder.s1), targets: ladder.targets.map((target, index) => ({ label: `T${index + 1} ${target.label}`, price: px(target.price) })), rr1: round(ladder.rr1), rr2: round(ladder.rr2), costPct: round(ladder.costPct * 100, 3)! },
      tags: { niftyAgrees: row.tags.niftyAgrees, sectorAgrees: row.tags.sectorAgrees, relVolume: round(row.tags.relVolume), vwapSide: row.tags.vwapSide, oi: row.tags.oi },
      checks: checks.map((check) => `${check.label}: ${check.state}${check.detail ? ` (${check.detail})` : ""}`),
    },
  };
}

/** The trade setup card: the focused screen's plan, score, track record and size. */
export function setupFacts(
  hit: { screen: ScreenDef; row: ScreenerRow; rr: number | null },
  extra: { setupName: string; buyStop: boolean; record: TrackRecord | null; sessions: number | null; score: SetupScore | null; lots: number; lot: number | null; riskRupees: number },
  context: FactsContext,
): AiTradeFacts {
  const { plan } = hit.row;
  const { record, score } = extra;
  const state = context.evidence?.lastState ?? null;
  return {
    symbol: hit.row.symbol,
    side: "long",
    instrument: "futures",
    setup: extra.setupName,
    entry: px(plan.entry),
    entryKind: extra.buyStop ? "buy-stop" : "at the close",
    stop: px(plan.stop),
    target: pxOrNull(plan.target),
    exit: plan.exit,
    rr: round(hit.rr),
    size: extra.lot ? { lots: extra.lots, lotSize: extra.lot, riskRupees: Math.round(extra.riskRupees) } : undefined,
    score: score
      ? {
          total: score.total,
          gating: score.gating,
          parts: score.parts.map((part) => ({ label: part.label, points: part.points })),
          penalties: score.penalties.length ? score.penalties : undefined,
        }
      : undefined,
    track: record ? { sessions: extra.sessions ?? undefined, signals: record.signals, avgR: round(record.avgR), winPct: round(record.winShare === null ? null : record.winShare * 100, 0), breakEvenPct: round(record.breakEven === null ? null : record.breakEven * 100, 0), verdict: record.verdict } : undefined,
    evidence: screenEvidence(context.evidence, hit.screen.id, state) ?? { verdict: score?.gating === "unproven" ? "Unproven: no tested edge behind this score" : "Not in the plan's 5-year test", note: record?.verdict },
    regime: state ? REGIME[state] : null,
    sector: { name: hit.row.industry },
    results: context.results,
    warnings: hit.row.warnings?.length ? hit.row.warnings : undefined,
  };
}

/** The verdict as a short pill beside the AI's evidence sentence: the honest label stays one glance away. */
export function verdictPill(verdict: string): { label: string; tone: Tone } {
  if (/inconclusive/i.test(verdict)) return { label: "Inconclusive", tone: "warn" };
  if (/^passes\b|research gate pass\b/i.test(verdict)) return { label: "Passed 5-yr test", tone: "pos" };
  if (/not loaded|not in the plan/i.test(verdict)) return { label: "Untested", tone: "warn" };
  return { label: "No proven edge", tone: "warn" };
}
