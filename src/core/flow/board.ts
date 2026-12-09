import { istParts } from "../market/session";
import { FLOW_GATE } from "./gate";
import { decidePicks, mergePicksToday, pickRecord, type PickCandidate } from "./picks";
import { byStrength, flowStrength, rankStrengths, signedStrength } from "./strength";
import { flowTags, rankSectors, relVolume, type FlowOiChange } from "./tags";
import { FLOW_DEFAULTS, FLOW_ENGINE_VERSION, FLOW_SESSION } from "./types";
import type {
  FlowBoard, FlowGateVerdict, FlowInstrument, FlowPickRecord, FlowQuote, FlowReference, FlowRow,
  FlowSide, FlowStrength, IntradaySetup, SectorFlow, SessionPhase,
} from "./types";

export interface FlowBoardInput {
  asOf: number;
  instrument: FlowInstrument;
  quotes: readonly FlowQuote[];
  references: Readonly<Record<string, FlowReference>>;
  setups?: Readonly<Record<string, IntradaySetup>>;
  sparks?: Readonly<Record<string, number[]>>;
  volumeBaselines?: Readonly<Record<string, number>>;
  oi?: Readonly<Record<string, FlowOiChange>>;
  nifty?: FlowStrength | null;
  bank?: FlowStrength | null;
  vix?: number | null;
  previous?: readonly FlowPickRecord[];
  freshness: FlowBoard["freshness"];
  gate?: FlowGateVerdict | null;
}

function phaseAt(minute: number): SessionPhase {
  if (minute < FLOW_SESSION.open) return "pre";
  if (minute < FLOW_SESSION.openingRangeEnd) return "opening_range";
  if (minute < FLOW_SESSION.middayStart) return "prime";
  if (minute < FLOW_SESSION.lastHourStart) return "midday";
  return minute < FLOW_SESSION.close ? "last_hour" : "closed";
}

/** The latest observation per stock, from this session and available by the board minute. */
function sessionQuotes(input: FlowBoardInput, day: number) {
  const quotes = new Map<string, FlowQuote>();
  for (const q of input.quotes) {
    if (q.t > input.asOf || istParts(q.t).day !== day || ![q.open,q.high,q.low,q.last].every(p => Number.isFinite(p) && p > 0)) continue;
    if (q.low > Math.min(q.open, q.last) || q.high < Math.max(q.open, q.last)) continue;
    if ((quotes.get(q.symbol)?.t ?? -Infinity) < q.t) quotes.set(q.symbol, q);
  }
  return [...quotes.values()].sort((a,b) => a.symbol.localeCompare(b.symbol));
}

export function buildFlowBoard(input: FlowBoardInput): FlowBoard {
  const { day, minutes } = istParts(input.asOf);
  const { instrument, freshness, asOf } = input;
  const gate = input.gate === undefined ? FLOW_GATE : input.gate;
  // The gate decides what the board CALLS the top setups ("picks" vs a watch list) and whether
  // alerts go out — not whether they are recorded. Rule picks are logged in both modes: that log
  // is the forward record the gate's re-test and the evidence card are built from.
  const mode = gate?.verdict === "pass" && gate.engineVersion === FLOW_ENGINE_VERSION ? "picks" : "watch";
  const previous = (input.previous ?? []).filter(p => p.day === day && p.pickedAt <= asOf && p.instrument === instrument && p.engineVersion === FLOW_ENGINE_VERSION);
  const quotes = sessionQuotes(input, day);
  const strengths = rankStrengths(quotes.map(q => flowStrength(q, input.references[q.symbol]?.avgMove ?? null)));
  const breadth = { up: 0, down: 0, oneSidedUp: 0, oneSidedDown: 0, total: quotes.length };
  const groups = new Map<string, SectorFlow>();
  const candidates: PickCandidate[] = [];
  const dots = quotes.map((quote, i) => {
    const s = strengths[i], reference = input.references[quote.symbol];
    const sector = reference?.sector || "Unknown";
    const value = signedStrength(s);
    const group = groups.get(sector) ?? { sector, strength: 0, up: 0, down: 0, count: 0 };
    group.count++;
    group.strength += value;
    if (s.movePct > 0) { breadth.up++; group.up++; }
    if (s.movePct < 0) { breadth.down++; group.down++; }
    if (s.side === "bull") breadth.oneSidedUp++;
    if (s.side === "bear") breadth.oneSidedDown++;
    groups.set(sector, group);
    const setup = input.setups?.[quote.symbol];
    if (reference && s.side && minutes >= FLOW_SESSION.firstBoard) {
      candidates.push({ quote, reference, strength: s, setup: setup && setup.asOf + 300_000 <= asOf ? setup : null });
    }
    return { symbol: quote.symbol, sector, strength: value, relVolume: relVolume(quote.volume, input.volumeBaselines?.[quote.symbol] ?? null), turnoverCr: reference?.turnoverCr ?? null, pick: false };
  });
  const sectors = rankSectors([...groups.values()].map(g => ({ ...g, strength: g.strength / g.count })));
  const market = { nifty: input.nifty ?? null, bank: input.bank ?? null, vix: input.vix ?? null, phase: phaseAt(minutes), breadth };
  const fresh: FlowPickRecord[] = [];
  const rows = (side: FlowSide): FlowRow[] => {
    const ranked = candidates.filter(c => c.strength.side === side).sort((a,b) => byStrength(a.strength,b.strength)).slice(0,FLOW_DEFAULTS.boardSize);
    const timely = (c: PickCandidate) => asOf - c.quote.t < 120_000;
    const decisions = decidePicks(ranked.filter(timely), minutes);
    return ranked.map(c => {
      const { symbol, last } = c.quote;
      const decision = decisions.get(symbol);
      const reasons = decision?.reasons.slice() ?? [];
      if (freshness.stale || !timely(c)) reasons.push({ code: "stale", text: "Stale quotes" });
      if (minutes >= FLOW_SESSION.lastEntry) reasons.push({ code: "session_ended", text: "Entry window closed" });
      const tags = flowTags({ ...c, side, sectors, nifty: market.nifty, oi: input.oi?.[symbol] ?? null, sameTimeVolume: input.volumeBaselines?.[symbol] ?? null });
      let status: FlowRow["status"] = { kind: "watch", reasons };
      if (!reasons.length && decision?.pickRank) {
        const record = pickRecord({ candidate: c, rank: decision.pickRank, at: asOf, tags, day, instrument });
        fresh.push(record);
        status = { kind: "pick", rank: decision.pickRank, pickedAt: previous.find(r => r.id === record.id)?.pickedAt ?? asOf };
      }
      const ladder = c.setup?.ladder;
      const dist = ladder ? (last - ladder.z) * (side === "bull" ? 1 : -1) : null;
      return { symbol, side, strength: c.strength, sector: c.reference.sector, tags, setup: c.setup, status, spark: input.sparks?.[symbol] ?? [],
        distToZPct: dist === null ? null : dist / last, distToZAtr: dist !== null && c.setup && c.setup.atr > 0 ? dist / c.setup.atr : null };
    });
  };
  const bull = rows("bull"), bear = rows("bear");
  const selected = new Set(fresh.map(record => record.symbol));
  return { asOf, day, engineVersion: FLOW_ENGINE_VERSION, mode, market, instrument, bull, bear, sectors,
    dots: dots.map(d => ({ ...d, pick: selected.has(d.symbol) })), picksToday: mergePicksToday(previous, fresh, day), freshness };
}
