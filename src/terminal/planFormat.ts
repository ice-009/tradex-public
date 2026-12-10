import { formatPrice } from "@/core/format";
import { istParts } from "@/core/market/session";
import type { EvidenceTable } from "@/core/plan/evidence";
import type { LiveScreenRecord } from "@/core/screener/liveRecord";
import type { TradeDto, TradesResponse } from "@/contracts/api";
import { SCREEN_MAP } from "@/core/screener/screens";

// Formatting and small pure helpers shared by the Plan tab's components
// (PlanPanel, PlanIdeas, PlanTrades, PlanJournal, PlanEvidence…). Tested in
// planFormat.test.ts; the components stay thin.

export const rupees = (value: number) => `₹${formatPrice(value, 0)}`;
export const day = (time: number) => new Date(time).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "UTC" });
export const monthYear = (time: number) => new Date(time).toLocaleDateString("en-IN", { month: "short", year: "numeric", timeZone: "UTC" });
export const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** "5y" for the span of the evidence (it is shorter when less history is stored). */
export function spanLabel(table: Pick<EvidenceTable, "from" | "to">) {
  const years = (table.to - table.from) / (365.25 * 86_400_000);
  return years >= 4.5 ? "5y" : years >= 1 ? `${Math.round(years)}y` : `${Math.round(years * 12)}m`;
}

/** yyyy-mm-dd of an IST day key, for date inputs. */
export const dateValue = (dayKey: number) => new Date(dayKey).toISOString().slice(0, 10);

/** A date input's IST day back to epoch ms: now when it's today, else 3:25 PM IST that day. */
export function entryTime(value: string, today = istParts().day, now = Date.now()) {
  const dayKey = Date.parse(`${value}T00:00:00Z`);
  if (!Number.isFinite(dayKey) || dayKey === today) return now;
  return dayKey + (15 * 60 + 25 - 330) * 60_000;
}

/** "HH:MM" IST now, for time inputs. */
export const clockNow = () => {
  const { minutes } = istParts();
  return `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
};

/** A date and an optional "HH:MM" IST time to epoch ms; without a time, 3:25 PM IST and `timed` false (the coach then can't check the entry window). */
export function entryMoment(date: string, clock: string, now = Date.now()): { at: number; timed: boolean } {
  const dayKey = Date.parse(`${date}T00:00:00Z`);
  const match = /^(\d{2}):(\d{2})$/.exec(clock);
  if (!Number.isFinite(dayKey)) return { at: now, timed: true };
  if (!match) return { at: dayKey + (15 * 60 + 25 - 330) * 60_000, timed: false };
  return { at: dayKey + (Number(match[1]) * 60 + Number(match[2]) - 330) * 60_000, timed: true };
}

/** "3:15 PM" from minutes after midnight (IST). */
export const clockLabel = (minutes: number) => `${Math.floor(minutes / 60) % 12 || 12}:${String(minutes % 60).padStart(2, "0")} ${minutes >= 720 ? "PM" : "AM"}`;

/** "live 4/6" (BTST live record) or "you 2/3" (your own closed trades of this setup). */
export function liveLine(screenId: string, live: Record<string, LiveScreenRecord> | null, trades: TradesResponse | null): string | null {
  const record = live?.[screenId];
  if (record && record.trades > 0 && record.winShare !== null) return `live ${Math.round(record.winShare * record.trades)}/${record.trades}`;
  const mine = trades?.journal.byScreen[screenId];
  return mine?.trades ? `you ${mine.wins}/${mine.trades}` : null;
}

/** NIFTY's distance from its 200-day average, % (the plan's market gate). */
export function gapPct(close: number | undefined, average: number | null | undefined): number | null {
  if (!close || !average) return null;
  return (close / average - 1) * 100;
}

/** Reward ÷ risk of a long plan to its target (null without one). */
export function rewardRisk(entry: number, stop: number, target: number | null): number | null {
  const risk = entry - stop;
  if (target === null || !(risk > 0)) return null;
  return (target - entry) / risk;
}

/** The running total of R over trades in the order given (the journal's equity line, in R). */
export function cumulative(values: readonly number[]): number[] {
  let total = 0;
  return values.map((value) => (total += value));
}

/** Signed % with one decimal: "+6.0%", "−1.2%". */
export const signedPct = (value: number, digits = 1) => `${value >= 0 ? "+" : "−"}${Math.abs(value).toFixed(digits)}%`;

/** "−₹1,55,931" / "₹3,200": rupees with a proper minus sign. */
export const signedRupees = (value: number) => `${value < 0 ? "−" : ""}₹${formatPrice(Math.abs(value), 0)}`;

/** The setup a trade came from: the plan screen's name, or "Flow setup · short" for one logged from the Flow board (#131). */
export const setupName = (trade: Pick<TradeDto, "source" | "side" | "screenId">) => (trade.source === "flow" ? `Flow setup · ${trade.side}` : (SCREEN_MAP[trade.screenId]?.name ?? trade.screenId));
