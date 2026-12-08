import type { RiskModel } from "@/core/risk/model";
import { correlationCut, type BookEntry, type CorrelationCut, type CorrelationSettings } from "@/core/risk/sizing";
import { planStatus, type PlanStatus } from "@/core/screener/planStatus";
import { SCREEN_MAP, type ScreenerRow } from "@/core/screener/screens";
import { bucketFor, eligibleIn, type MarketState, type ScreenEvidence } from "./evidence";
import { entryKind, entryText, exitRuleFor, exitText, holdSessionsFor, type EntryKind, type ExitRule } from "./instructions";

// The daily trade plan: which of today's screener matches to take, how many
// lots, and how to get in and out. Pure.
//
//   1. Candidates are today's matches of screens that PASS the evidence rule
//      in the current market state (NIFTY above / below its 200-day average).
//   2. One idea per stock: the eligible match with the highest expected net R.
//   3. Ranked by that expected R (the screen's 5-year mean in this state). A
//      screen's score breaks ties between its own signals only where the
//      evidence says the score picks better trades; elsewhere it is noise, so
//      ties stay in symbol order.
//   4. F&O-ban stocks and stocks already held are left out (and listed).
//      So is a match whose plan no longer holds at the live price (stop
//      broken, price run away from a buy-at-close entry, buy-stop triggered or
//      out of reach: src/core/screener/planStatus.ts). It is listed as "not
//      valid now" and doesn't take a slot; another eligible match of the same
//      stock whose plan still holds is used instead.
//   4b. A setup the live record has demoted (src/core/plan/drift.ts: its
//      graded ideas fell outside what its backtest promised) is taken out of
//      the eligible screens, with the reason shown. Its ideas — the ones the
//      plan would have picked for it — are kept as "held back": sealed and
//      graded like the rest, so the setup can earn its way back.
//   5. Free slots = max open − open trades. Each idea is sized at risk % of
//      capital ÷ (entry − stop), in whole lots, under a cap on total notional
//      (leverage × capital, as the backtester does). An idea whose single lot
//      risks more than the budget is kept aside as "too big for your risk"
//      (shown, not hidden) and doesn't take a slot; the plan keeps going until
//      the slots are filled.
//   6. Optional (issue #40, off unless `correlation` is given): an idea that
//      moves with your open trades or the ideas ranked above it is cut so
//      their cluster's correlated risk stays under a budget
//      (src/core/risk/sizing.ts). It keeps fewer lots with the reason on it
//      (`correlation`), or is set aside in `correlated` without taking a slot.

export interface PlanSettings {
  /** Trading capital, ₹. */
  capital: number;
  /** % of capital risked per trade (entry − stop × quantity). */
  riskPct: number;
  maxOpen: number;
  /** Total open notional ≤ capital × this (stock-futures margin is ~20–25% of notional). */
  maxLeverage: number;
}

export const DEFAULT_PLAN_SETTINGS: PlanSettings = { capital: 500_000, riskPct: 1, maxOpen: 5, maxLeverage: 4 };

export interface OpenPosition {
  symbol: string;
  /** Entry price × quantity, ₹. */
  notional: number;
}

export interface PlanInput {
  results: Record<string, ScreenerRow[]>;
  evidence: Record<string, ScreenEvidence>;
  state: MarketState | null;
  banned: ReadonlySet<string>;
  open: OpenPosition[];
  lots: Record<string, number>;
  settings: PlanSettings;
  /** Latest live price per symbol; a symbol without one is checked at its scan close. */
  prices?: Record<string, number>;
  /** Setups demoted by their live record (screen id → why), from the grades (src/core/plan/drift.ts). */
  demoted?: Record<string, string>;
  /** Correlation-aware sizing (step 6); without it the plan sizes every idea on its own. */
  correlation?: PlanCorrelation;
}

export interface PlanCorrelation extends CorrelationSettings {
  /** Correlations of the open trades' and candidates' returns (null: industry fallback only). */
  model: RiskModel | null;
  /** The open trades' ₹ risk at their stops, with their industry. */
  open: BookEntry[];
}

export type SizeStatus = "ok" | "too-big" | "no-room";

export interface PlanSize {
  status: SizeStatus;
  lot: number;
  lots: number;
  qty: number;
  /** ₹ lost at the stop with this size. */
  risk: number;
  notional: number;
  /** ₹ one lot loses at the stop (why "too big"). */
  oneLotRisk: number;
}

export interface PlanIdea {
  symbol: string;
  name: string;
  screenId: string;
  row: ScreenerRow;
  /** The screen's mean net R per trade in this market state (5-year replay). */
  expectedR: number;
  /** Last 12 months, all market states. */
  recentR: number | null;
  recentN: number;
  /** Trades behind expectedR. */
  sampleN: number;
  entry: { kind: EntryKind; price: number; text: string };
  stop: number;
  target: number | null;
  exitRule: ExitRule;
  exitText: string;
  holdSessions: number;
  size: PlanSize;
  /** Other eligible screens the stock matched today. */
  alsoMatched: string[];
  /** The score ordered this screen's ties (it ranks trades in the evidence). */
  scoreRanks: boolean;
  /** The plan checked against the live price ("ok" for every idea that can be taken). */
  status: PlanStatus;
  /** Lots cut (or the idea skipped) by correlation-aware sizing, and why. */
  correlation?: CorrelationCut;
}

export interface Plan {
  state: MarketState | null;
  riskBudget: number;
  openCount: number;
  /** Entry notional of the open trades, ₹ (it counts against the leverage cap). */
  openNotional: number;
  freeSlots: number;
  /** Screens allowed in this state, best expected R first. */
  eligible: string[];
  /** The trades to take, in rank order: at most one per free slot. */
  ideas: PlanIdea[];
  /** Ideas ranked among them that can't be sized: one lot risks more than the budget, or no room under the leverage cap. */
  unsized: PlanIdea[];
  /** Sizeable ideas left over once the slots were full. */
  more: PlanIdea[];
  /** Matches whose plan no longer holds at the live price (see `status`): not to be taken. */
  invalid: PlanIdea[];
  /** Ideas correlation-aware sizing left with no lot (their `size` is the size they'd have had alone). */
  correlated: PlanIdea[];
  skipped: { banned: string[]; held: string[]; noLot: string[] };
  /** Setups the evidence passes but the live record has demoted, with why. */
  demoted: Array<{ screenId: string; reason: string }>;
  /** What the plan would have picked for the demoted setups: not to be taken, still sealed and graded. */
  heldBack: PlanIdea[];
}

function sizeIdea(entry: number, stop: number, lot: number, budget: number, room: number): PlanSize {
  const perShare = entry - stop;
  const oneLotRisk = perShare * lot;
  let lots = Math.floor(budget / oneLotRisk);
  if (lots < 1) return { status: "too-big", lot, lots: 0, qty: 0, risk: 0, notional: 0, oneLotRisk };
  if (lots * lot * entry > room) lots = Math.floor(room / (lot * entry));
  if (lots < 1) return { status: "no-room", lot, lots: 0, qty: 0, risk: 0, notional: 0, oneLotRisk };
  const qty = lots * lot;
  return { status: "ok", lot, lots, qty, risk: qty * perShare, notional: qty * entry, oneLotRisk };
}

function withLots(size: PlanSize, lots: number, entry: number, stop: number): PlanSize {
  const qty = lots * size.lot;
  return { ...size, lots, qty, risk: qty * (entry - stop), notional: qty * entry };
}

/** The ranked candidates before sizing: what `buildPlan` sizes, and what a sealed plan records (src/core/plan/seal.ts). */
export interface RankedCandidates {
  /** Screens allowed in this state, best expected R first. */
  eligible: string[];
  /** One idea per stock whose plan holds at the live price, in rank order; `size` holds only the lot. */
  candidates: PlanIdea[];
  /** Matches whose plan no longer holds at the live price. */
  invalid: PlanIdea[];
  skipped: { banned: string[]; held: string[]; noLot: string[] };
  /** Setups the evidence passes but the live record has demoted, with why. */
  demoted: Array<{ screenId: string; reason: string }>;
  /** Candidates the demoted setups would have had (one per stock, ranked as if not demoted). */
  heldBack: PlanIdea[];
}

/** Steps 1–4b of the plan (see the top of this file): eligible screens, one candidate per stock, ranked; nothing sized. */
export function rankCandidates(input: Omit<PlanInput, "settings">): RankedCandidates {
  const { evidence, state } = input;
  const passing = Object.values(evidence)
    .filter((entry) => SCREEN_MAP[entry.screenId] && eligibleIn(entry, state))
    .sort((a, b) => (bucketFor(b, state).mean ?? 0) - (bucketFor(a, state).mean ?? 0))
    .map((entry) => entry.screenId);
  const reasons = input.demoted ?? {};
  const demoted = passing.filter((id) => reasons[id] !== undefined);
  const ranked = rankAmong(input, passing.filter((id) => reasons[id] === undefined));
  // The demoted setups' ideas: what the plan would have chosen for them had they not been demoted.
  const heldBack = demoted.length ? rankAmong(input, passing).candidates.filter((idea) => reasons[idea.screenId] !== undefined) : [];
  return { ...ranked, demoted: demoted.map((screenId) => ({ screenId, reason: reasons[screenId] })), heldBack };
}

function rankAmong(input: Omit<PlanInput, "settings">, eligible: string[]): Omit<RankedCandidates, "demoted" | "heldBack"> {
  const { results, evidence, state, banned, open, lots, prices } = input;
  const held = new Set(open.map((position) => position.symbol));

  // Each stock's eligible matches, best expected R first (`eligible` is sorted that way).
  type Match = { screenId: string; row: ScreenerRow; expectedR: number; status: PlanStatus };
  const matches = new Map<string, Match[]>();
  for (const screenId of eligible) {
    const expectedR = bucketFor(evidence[screenId], state).mean ?? 0;
    for (const row of results[screenId] ?? []) {
      if (!(row.plan.entry - row.plan.stop > 0)) continue;
      const price = prices?.[row.symbol];
      const status = planStatus(row.plan, row.close, price && price > 0 ? price : row.close, row.facts?.atr14 ?? NaN);
      matches.set(row.symbol, [...(matches.get(row.symbol) ?? []), { screenId, row, expectedR, status }]);
    }
  }
  // One candidate per stock: its best match whose plan still holds; else its best match, as invalid.
  const best = new Map<string, Match & { others: string[] }>();
  for (const [symbol, list] of matches) {
    const valid = list.filter((match) => match.status.kind === "ok");
    const [first, ...rest] = valid.length ? valid : list;
    best.set(symbol, { ...first, others: rest.map((match) => match.screenId) });
  }

  const skipped = { banned: [] as string[], held: [] as string[], noLot: [] as string[] };
  const candidates: PlanIdea[] = [];
  const invalid: PlanIdea[] = [];
  for (const [symbol, { screenId, row, expectedR, status, others }] of best) {
    if (banned.has(symbol)) {
      skipped.banned.push(symbol);
      continue;
    }
    if (held.has(symbol)) {
      skipped.held.push(symbol);
      continue;
    }
    if (!(lots[symbol] > 0)) {
      skipped.noLot.push(symbol);
      continue;
    }
    const screen = SCREEN_MAP[screenId];
    const bucket = bucketFor(evidence[screenId], state);
    const kind = entryKind(screen, row.plan, row.close);
    const rule = exitRuleFor(screen, row.plan);
    const hold = holdSessionsFor(screen);
    (status.kind === "ok" ? candidates : invalid).push({
      symbol,
      name: row.name,
      screenId,
      row,
      expectedR,
      recentR: evidence[screenId].all.recent.mean,
      recentN: evidence[screenId].all.recent.n,
      sampleN: bucket.n,
      entry: { kind, price: row.plan.entry, text: entryText(kind, row.plan.entry) },
      stop: row.plan.stop,
      target: row.plan.target,
      exitRule: rule,
      exitText: exitText(rule, row.plan, hold),
      holdSessions: hold,
      size: { status: "ok", lot: lots[symbol], lots: 0, qty: 0, risk: 0, notional: 0, oneLotRisk: 0 },
      alsoMatched: others,
      scoreRanks: Boolean(bucket.score?.ranks),
      status,
    });
  }
  candidates.sort(
    (a, b) =>
      b.expectedR - a.expectedR ||
      (a.screenId === b.screenId && a.scoreRanks ? b.row.score - a.row.score : 0) ||
      a.symbol.localeCompare(b.symbol),
  );
  for (const list of Object.values(skipped)) list.sort();
  invalid.sort((a, b) => b.expectedR - a.expectedR || a.symbol.localeCompare(b.symbol));
  return { eligible, candidates, invalid, skipped };
}

export function buildPlan(input: PlanInput): Plan {
  const { open, settings } = input;
  const riskBudget = (settings.capital * settings.riskPct) / 100;
  const freeSlots = Math.max(0, Math.round(settings.maxOpen) - open.length);
  const { eligible, candidates, invalid, skipped, demoted, heldBack } = rankCandidates(input);
  const openNotional = open.reduce((sum, position) => sum + position.notional, 0);
  let room = settings.capital * settings.maxLeverage - openNotional;
  let taken = 0;
  const ideas: PlanIdea[] = [];
  const unsized: PlanIdea[] = [];
  const more: PlanIdea[] = [];
  const correlated: PlanIdea[] = [];
  const { correlation } = input;
  const book: BookEntry[] = [...(correlation?.open ?? [])];
  for (const idea of candidates) {
    idea.size = sizeIdea(idea.entry.price, idea.stop, idea.size.lot, riskBudget, Math.max(0, room));
    if (taken >= freeSlots) {
      if (idea.size.status === "ok") more.push(idea);
      continue;
    }
    if (idea.size.status !== "ok") {
      unsized.push(idea);
      continue;
    }
    if (correlation) {
      const industry = idea.row.industry;
      const cut = correlationCut({ symbol: idea.symbol, industry, lots: idea.size.lots, oneLotRisk: idea.size.oneLotRisk }, book, riskBudget, correlation, correlation.model);
      if (cut) {
        idea.correlation = cut;
        if (cut.lotsAfter < 1) {
          correlated.push(idea);
          continue;
        }
        idea.size = withLots(idea.size, cut.lotsAfter, idea.entry.price, idea.stop);
      }
      book.push({ symbol: idea.symbol, industry, kind: "idea", risk: idea.size.risk });
    }
    ideas.push(idea);
    taken += 1;
    room -= idea.size.notional;
  }
  return { state: input.state, riskBudget, openCount: open.length, openNotional, freeSlots, eligible, ideas, unsized, more, invalid, correlated, skipped, demoted, heldBack };
}
