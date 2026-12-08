import "server-only";

import type { ValueCompanyResponse } from "@/contracts/api";
import { DAY_MS, istDayKey } from "@/core/market/session";
import { dayLabel, isoDay } from "@/core/reference/timeMachine";
import { companyHistory } from "@/core/value/company";
import { HubError, hubClient } from "@/server/providers/hub";
import { priceFactors } from "@/server/providers/referenceHistory";
import type { PastDay } from "@/server/services/timeMachine";
import { adjustedCloses, NO_FUNDAMENTALS_ENDPOINTS, NO_FUNDAMENTALS_STORED, toCompany } from "@/server/services/valueScreen";

// GET /api/value/company?symbol=&asOf= (issue #105, round 2): one company's
// statement history for the Value panel's stock drawer — its fiscal years and
// quarters public by the day (the hub's per-symbol /v1/fundamentals, which
// also says which filing days are estimates) and its monthly P/E over ~4
// years, point in time (src/core/value/company.ts).
//
// Reads: the statements, ~4.5 years of the stock's daily bars as traded and
// its split/bonus factors (to adjust them, as the screen does). Answers are
// kept in memory for an hour (a few dozen symbols); a Time Machine day never
// changes, so it's kept as long.

const BAR_DAYS = 4 * 366 + 60;
const TTL_MS = 60 * 60 * 1000;
const MAX_KEPT = 64;
const SYMBOL = /^[A-Z0-9&_-]{1,20}$/;

const kept = new Map<string, { at: number; answer: ValueCompanyResponse }>();

/** The drawer's history of `symbol` on the live day (past = null) or a Time Machine day. */
export async function valueCompany(symbol: string, past: PastDay | null, now = Date.now()): Promise<ValueCompanyResponse> {
  const wanted = symbol.trim().toUpperCase();
  if (!SYMBOL.test(wanted)) return { status: "error", error: "Give an NSE symbol (symbol=TCS)." };
  const hub = hubClient();
  if (!hub) return { status: "unavailable", reason: "Connect a Market Data Hub (HUB_URL and HUB_KEY in .env): the value screen reads its statements and prices." };
  const key = `${wanted}:${past?.day ?? "live"}`;
  const hit = kept.get(key);
  if (hit && (past || now - hit.at < TTL_MS)) return hit.answer;

  const day = past?.day ?? istDayKey(now);
  let answer: ValueCompanyResponse;
  try {
    const statements = await hub.fundamentals([wanted], past ? isoDay(past.day) : undefined);
    const raw = statements.companies.find((company) => company.symbol === wanted);
    if (!raw) {
      answer = { status: "unavailable", reason: `The Market Data Hub has no statements for ${wanted}${past ? ` public by ${dayLabel(past.day)}` : ""}.` };
    } else {
      const bars = await hub.candlesBatch([wanted], "1d", day - BAR_DAYS * DAY_MS, day, { adjust: "none" });
      const factors = await priceFactors([wanted]);
      const candles = (bars.series[wanted]?.candles ?? []).filter((candle) => candle.t <= day);
      const closes = adjustedCloses(candles, factors.get(wanted) ?? []);
      answer = { status: "ready", company: companyHistory(toCompany(raw), closes, day) };
    }
  } catch (error) {
    if (error instanceof HubError && error.status === 404) answer = { status: "unavailable", reason: NO_FUNDAMENTALS_ENDPOINTS };
    else if (error instanceof HubError && error.code === "not_ready") answer = { status: "unavailable", reason: NO_FUNDAMENTALS_STORED };
    else return { status: "error", error: `Couldn't read ${wanted}'s statements from the Market Data Hub: ${(error as Error).message}` };
  }
  kept.delete(key);
  kept.set(key, { at: now, answer });
  while (kept.size > MAX_KEPT) kept.delete(kept.keys().next().value!);
  return answer;
}

/** Forget kept answers (tests). */
export function resetValueCompany(): void {
  kept.clear();
}
