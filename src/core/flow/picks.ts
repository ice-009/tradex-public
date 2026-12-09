// Flow board pick checks (docs/flow-board.md, "Picks"). Pure.
//
// Every board row runs the same checks in a fixed order and records EVERY
// failure, not just the first, so a row can say "event · results tomorrow" and
// "R:R 1.1" at once and the reader sees everything that stood in the way:
//
//   before_start → thin_history → event → news_gap → no_zone → low_rr
//     → sector_cap → outside_top
//
// The first six are facts about the row alone. The last two only apply to rows
// that passed all six ("eligible"): walking a side strongest first, a row whose
// sector already has `sectorCap` picks on that side is skipped (sector_cap),
// and once `picksPerSide` picks are taken the rest are outside_top. The cap is
// per side: two bank longs don't stop a bank short.
//
// Picks are decided afresh each minute; `mergePicksToday` keeps the day's log,
// so a pick stays on record with the minute it was first made even after it
// drops off the board.

import type { FlowEventKind, FlowInstrument, FlowParams, FlowPickRecord, FlowQuote, FlowReason, FlowReference, FlowSide, FlowStrength, FlowTags, IntradaySetup } from "./types";
import { FLOW_DEFAULTS, FLOW_ENGINE_VERSION, FLOW_SESSION } from "./types";
import { isThinHistory } from "./strength";

/** One ranked board row going into the checks. `strength.side` must be set. */
export interface PickCandidate {
  quote: FlowQuote;
  reference: FlowReference;
  strength: FlowStrength;
  setup: IntradaySetup | null;
}

export interface PickDecision {
  symbol: string;
  side: FlowSide;
  /** 1… within the side's picks; null when not a pick. */
  pickRank: number | null;
  /** Empty exactly when `pickRank` is set. */
  reasons: FlowReason[];
}

/** Events that block a pick outright. A pre-open "news_gap" event is reported under news_gap instead. */
const BLOCKING_EVENTS: readonly FlowEventKind[] = ["results_today", "results_next", "fo_ban", "ex_date", "asm"];

/** "HH:MM" of an IST minute-of-day. */
export function clock(minute: number): string {
  return `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`;
}

/** R:R for a row, rounded DOWN to one decimal so a 1.46 never reads "1.5" next to a 1.5 minimum. */
export function rrText(rr: number): string {
  return `R:R ${(Math.floor(rr * 10 + 1e-9) / 10).toFixed(1)}`;
}

/** The opening gap in avgMoves, or null when it can't be measured. */
export function gapMoves(quote: Pick<FlowQuote, "open" | "prevClose">, avgMove: number): number | null {
  if (!(quote.prevClose > 0) || !(avgMove > 0)) return null;
  return Math.abs(quote.open - quote.prevClose) / quote.prevClose / avgMove;
}

/** The row's own checks (1–6), in order; empty = eligible for a pick. `minute` = IST minutes after midnight. */
export function rowReasons(candidate: PickCandidate, minute: number, params: FlowParams = FLOW_DEFAULTS): FlowReason[] {
  const { quote, reference, setup } = candidate;
  const side = candidate.strength.side;
  const reasons: FlowReason[] = [];

  if (minute < FLOW_SESSION.openingRangeEnd) reasons.push({ code: "before_start", text: `before ${clock(FLOW_SESSION.openingRangeEnd)}` });

  if (isThinHistory(reference.sessions, params)) reasons.push({ code: "thin_history", text: `thin history · ${reference.sessions} sessions` });

  const events = reference.events.filter((event) => BLOCKING_EVENTS.includes(event.kind));
  if (events.length) reasons.push({ code: "event", text: `event · ${events.map((event) => event.note).join(", ")}` });

  const gap = gapMoves(quote, reference.avgMove);
  const gapEvent = reference.events.find((event) => event.kind === "news_gap");
  if (gap !== null && gap > params.newsGapMoves) reasons.push({ code: "news_gap", text: `news gap · ${gap.toFixed(1)}× avg move` });
  else if (gapEvent) reasons.push({ code: "news_gap", text: `news gap · ${gapEvent.note}` });

  const ladder = setup?.ladder ?? null;
  const active = setup?.active ?? null;
  const zone = side !== null && active !== null && active.side === side && active.state !== "broken" && ladder !== null && ladder.side === side;
  if (!zone) reasons.push({ code: "no_zone", text: "no zone" });
  else if (ladder.rr1 === null) reasons.push({ code: "low_rr", text: "R:R · no target" });
  else if (ladder.rr1 < params.minRr) reasons.push({ code: "low_rr", text: rrText(ladder.rr1) });

  return reasons;
}

/**
 * Decides every row on both sides. Each side is walked strongest first (by
 * strength, then symbol), so the result doesn't depend on the input order.
 */
export function decidePicks(candidates: readonly PickCandidate[], minute: number, params: FlowParams = FLOW_DEFAULTS): Map<string, PickDecision> {
  const decisions = new Map<string, PickDecision>();
  for (const side of ["bull", "bear"] as const) {
    const rows = candidates
      .filter((candidate) => candidate.strength.side === side)
      .sort((a, b) => b.strength.strength - a.strength.strength || (a.quote.symbol < b.quote.symbol ? -1 : 1));
    const perSector = new Map<string, number>();
    let taken = 0;
    for (const candidate of rows) {
      const reasons = rowReasons(candidate, minute, params);
      let pickRank: number | null = null;
      if (!reasons.length) {
        const sector = candidate.reference.sector;
        const inSector = perSector.get(sector) ?? 0;
        if (inSector >= params.sectorCap) reasons.push({ code: "sector_cap", text: "sector cap" });
        else if (taken >= params.picksPerSide) reasons.push({ code: "outside_top", text: `outside top ${params.picksPerSide}` });
        else {
          taken += 1;
          perSector.set(sector, inSector + 1);
          pickRank = taken;
        }
      }
      decisions.set(candidate.quote.symbol, { symbol: candidate.quote.symbol, side, pickRank, reasons });
    }
  }
  return decisions;
}

/** One pick per stock per side per day: the record's identity. */
export function pickId(day: number, symbol: string, side: FlowSide): string {
  return `${new Date(day).toISOString().slice(0, 10)}:${symbol}:${side}`;
}

export interface PickRecordInput {
  candidate: PickCandidate;
  rank: number;
  tags: FlowTags;
  /** The board minute the pick was made. */
  at: number;
  day: number;
  instrument: FlowInstrument;
  engineVersion?: number;
}

/** The record logged for a fresh pick (outcome is filled after the close). The candidate must have passed the zone check. */
export function pickRecord(input: PickRecordInput): FlowPickRecord {
  const { candidate, day } = input;
  const side = candidate.strength.side as FlowSide;
  const ladder = candidate.setup?.ladder;
  const active = candidate.setup?.active;
  if (!ladder || !active) throw new Error(`pickRecord: ${candidate.quote.symbol} has no ladder`);
  const target = (index: number) => ladder.targets[index]?.price ?? null;
  return {
    id: pickId(day, candidate.quote.symbol, side),
    day,
    symbol: candidate.quote.symbol,
    side,
    pickedAt: input.at,
    rank: input.rank,
    strength: candidate.strength.strength,
    percentile: candidate.strength.percentile ?? 100,
    z: ladder.z,
    s1: ladder.s1,
    t1: target(0),
    t2: target(1),
    t3: target(2),
    blockId: active.id,
    tags: input.tags,
    engineVersion: input.engineVersion ?? FLOW_ENGINE_VERSION,
    instrument: input.instrument,
    outcome: null,
  };
}

/**
 * The day's pick log after this minute: the previous log (records from another
 * day dropped), in the order made, plus this minute's new picks. A stock picked
 * again on the same side keeps its FIRST record, pickedAt and ladder included:
 * the trade was called then, and the record must not move with hindsight.
 */
export function mergePicksToday(previous: readonly FlowPickRecord[], fresh: readonly FlowPickRecord[], day: number): FlowPickRecord[] {
  const kept = previous.filter((record) => record.day === day);
  const known = new Set(kept.map((record) => record.id));
  const added = fresh.filter((record) => {
    if (known.has(record.id)) return false;
    known.add(record.id);
    return true;
  });
  return [...kept, ...added];
}
