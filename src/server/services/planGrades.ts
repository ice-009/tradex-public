import "server-only";

import type { PlanGradesResponse } from "@/contracts/api";
import { COST_PRESETS } from "@/core/backtest/costs";
import { DAY_MS, istParts } from "@/core/market/session";
import { DEFAULT_PLAN_SETTINGS } from "@/core/plan/builder";
import { DRIFT_H, DRIFT_K, MIN_JUDGED_DAYS, Z_CLIP, demotions, driftReport } from "@/core/plan/drift";
import type { ScreenEvidence } from "@/core/plan/evidence";
import { gradeLedger, summarizeBook, summarizeGrades, type GradedIdea } from "@/core/plan/grade";
import type { LedgerRecord } from "@/core/plan/seal";
import { istTime } from "@/core/plan/sealSchedule";
import type { DailyBar } from "@/core/types";
import { priceScales } from "@/server/providers/asOf";
import { screenerStore } from "@/server/providers/dailyStore";
import { readLedger } from "@/server/providers/planLedger";
import { strategyEvidence } from "./evidence";
import { scaleBars, type PastDay } from "./timeMachine";

// Auto-grading and drift detection (issue #34; rules in src/core/plan/grade.ts
// and drift.ts). Reads the sealed ledger (#33), grades every idea on the stored
// daily bars, and judges each setup's live record against the plan's evidence
// table — the same for every user, like the ledger itself.
//
//   live      grades through the newest final daily bar; the demotions are for
//             today's plan (observations completed before today)
//   ?asOf=D   seals made by D's close, bars up to D, the evidence table as of D
//             (the five years ending D); the demotions are D's plan's
//
// The seal job (planLedger.ts) asks `planDemotions` for the day it seals, so the
// sealed plan holds back the same setups the browser's plan does.

const COSTS = COST_PRESETS["futures-2026"].model;
const RECENT_DAYS = 60;
/** The close of a trading day (IST): what the Time Machine shows a day as of. */
const CLOSE_MINUTES = 15 * 60 + 30;

/** Day key of the newest session whose daily bar is final: today only after 16:00 IST (like the store and the evidence). */
function lastFinalDay(now: number): number {
  const { day, minutes } = istParts(now);
  return minutes >= 16 * 60 ? day : day - DAY_MS;
}

/** A graded ledger is reused this long (the key changes with a new seal or a new session anyway; this catches corrected bars). */
const MEMO_TTL_MS = 5 * 60_000;

interface Graded {
  key: string;
  at: number;
  ideas: GradedIdea[];
  records: LedgerRecord[];
  notes: string[];
}

const globalForGrades = globalThis as unknown as { planGrades?: Map<string, Graded> };
const memo = (globalForGrades.planGrades ??= new Map());

/** The ledger graded as of `through`, reading only seals made by `sealedBy`. */
async function graded(through: number, sealedBy: number): Promise<Graded> {
  const records = readLedger().filter((record) => record.sealedAt <= sealedBy && record.plan?.ideas);
  const head = records.at(-1);
  const key = `${head?.seq ?? 0}:${head?.hash ?? ""}:${through}`;
  const hit = memo.get(key);
  if (hit && Date.now() - hit.at < MEMO_TTL_MS) return hit;

  const symbols = [...new Set(records.flatMap((record) => [...record.plan.ideas, ...(record.plan.heldBack ?? [])].map((idea) => idea.symbol)))].sort();
  if (symbols.length) await screenerStore.hasData(symbols);
  // Sealed prices are as adjusted on their day; the stored bars are adjusted to today. Bring the bars back to each seal day's units.
  const scales = new Map<number, Map<string, number>>();
  const unknown = new Set<string>();
  for (const day of new Set(records.map((record) => record.day))) {
    const facts = await priceScales(day, symbols);
    scales.set(day, new Map(symbols.map((symbol) => {
      const fact = facts.get(symbol);
      if (!fact?.known) unknown.add(symbol);
      return [symbol, fact?.known ? fact.value : 1];
    })));
  }
  const barsBySymbol = new Map<string, DailyBar[]>();
  const barsFor = (symbol: string, day: number) => {
    let bars = barsBySymbol.get(symbol);
    if (!bars) barsBySymbol.set(symbol, (bars = screenerStore.getBars(symbol).filter((bar) => bar.t <= through)));
    return scaleBars(bars, scales.get(day)?.get(symbol) ?? 1);
  };
  const ideas = gradeLedger(records, { through, costs: COSTS, barsFor });
  const notes: string[] = [];
  if (unknown.size) notes.push(`Split/bonus factors couldn't be loaded for ${unknown.size} stock${unknown.size === 1 ? "" : "s"} (${[...unknown].slice(0, 5).join(", ")}${unknown.size > 5 ? "…" : ""}): graded on today-adjusted bars, which is wrong only if one had a split or bonus since its seal.`);
  const missing = ideas.filter((idea) => idea.grade.status === "no-data").length;
  if (missing) notes.push(`${missing} idea${missing === 1 ? "" : "s"} couldn't be graded (no stored bar on the signal day).`);
  const value = { key, at: Date.now(), ideas, records, notes };
  // Factors that didn't load are retried on the next ask.
  if (!unknown.size) memo.set(key, value);
  while (memo.size > 8) memo.delete(memo.keys().next().value!);
  return value;
}

/** The setups the plan of `day` holds back, from the live ledger and the evidence table the plan uses (for the seal job). */
export async function planDemotions(day: number, evidence: Record<string, ScreenEvidence>, now = Date.now()): Promise<Record<string, string>> {
  const { ideas } = await graded(Math.min(lastFinalDay(now), day - DAY_MS), now);
  return demotions(driftReport(ideas, evidence, day));
}

/** GET /api/plan/grades. */
export async function planGrades(past: PastDay | null, now = Date.now()): Promise<PlanGradesResponse> {
  const evidence = await strategyEvidence(null, past);
  if (evidence.status === "computing") return { status: "computing" };
  if (evidence.status === "error") return { status: "error", error: `The plan's evidence couldn't be computed, so the live record can't be judged against it: ${evidence.error}` };
  const planDay = past ? past.day : istParts(now).day;
  const through = past ? past.day : lastFinalDay(now);
  const { ideas, records, notes } = await graded(through, past ? istTime(past.day, CLOSE_MINUTES) : now);
  const drift = driftReport(ideas, evidence.table.screens, planDay);
  // The path is for a chart of the last few months; the whole record is in the ledger.
  for (const entry of Object.values(drift)) entry.path = entry.path.slice(-120);
  const counted = ideas.filter((idea) => idea.counted);
  const plan = counted.filter((idea) => idea.role === "plan");
  const riskPerTrade = (DEFAULT_PLAN_SETTINGS.capital * DEFAULT_PLAN_SETTINGS.riskPct) / 100;
  return {
    status: "ready",
    through,
    planDay,
    seals: records.length,
    firstDay: records.length ? Math.min(...records.map((record) => record.day)) : null,
    summary: summarizeGrades(plan),
    heldBack: summarizeGrades(counted.filter((idea) => idea.role === "held-back")),
    byKind: {
      close: summarizeGrades(ideas.filter((idea) => idea.kind === "close" && idea.role === "plan")),
      final: summarizeGrades(ideas.filter((idea) => idea.kind === "final" && idea.role === "plan")),
    },
    book: { ...summarizeBook(ideas, riskPerTrade), riskPerTrade },
    recent: counted.filter((idea) => idea.day >= planDay - RECENT_DAYS * DAY_MS).sort((a, b) => b.day - a.day || a.role.localeCompare(b.role) || a.rank - b.rank),
    drift,
    demoted: demotions(drift),
    test: { k: DRIFT_K, h: DRIFT_H, clip: Z_CLIP, minDays: MIN_JUDGED_DAYS },
    notes,
    ...(past ? { asOf: past.day } : {}),
  };
}
