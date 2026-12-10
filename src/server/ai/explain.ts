import { createHash } from "node:crypto";
import type { AiExplainResponse, AiStatusResponse } from "@/contracts/api";
import { log } from "@/server/log";
import { aiCall, aiEnabled, aiErrorMessage, dailyTokenCap, type AiCall } from "./client";
import { explainParams, parseExplainRequest, readExplanation, ungroundedNumbers } from "./prompt";
import { capCheck, noteAiCall, noteAiError, usageDay, usageOf, usageStore, totalTokens, type UsageStore } from "./usage";

// "Explain this trade" (#161): POST /api/ai/explain. Off without a key; under
// the daily token cap; one answer per (trade, as-of) per day, kept in memory,
// so opening the same popover twice costs nothing. Two clicks at once share
// one request.

export interface ExplainDeps {
  /** The Claude call, or null when AI is off. */
  call: AiCall | null;
  usage: UsageStore;
  cap: number;
  now: () => number;
}

const defaultDeps = (): ExplainDeps => ({ call: aiCall(), usage: usageStore(), cap: dailyTokenCap(), now: Date.now });

type Ok = Extract<AiExplainResponse, { status: "ok" }>;

/** Answers for today, by cache key. Bounded: the oldest go first. */
const CACHE_MAX = 500;
const cache = new Map<string, { day: number; answer: Ok }>();
const pending = new Map<string, Promise<AiExplainResponse>>();

/** For tests. */
export function clearExplainCache() {
  cache.clear();
  pending.clear();
}

/** The cache key: the kind, the as-of time and the checked facts (keys sorted, so the same trade always hashes the same). */
export const explainKey = (kind: string, asOf: number, facts: unknown) => createHash("sha256").update(JSON.stringify([kind, asOf, facts])).digest("hex");

/** GET /api/ai/status. */
export async function aiStatus(email: string, deps: Partial<ExplainDeps> = {}): Promise<AiStatusResponse> {
  const cap = deps.cap ?? dailyTokenCap();
  const enabled = deps.call !== undefined ? deps.call !== null : aiEnabled();
  if (!enabled) return { enabled: false, usedToday: 0, cap };
  const used = await (deps.usage ?? usageStore()).usedOn(email, usageDay((deps.now ?? Date.now)()));
  return { enabled: true, usedToday: used, cap };
}

/** Explain one trade for a signed-in user. Throws RequestError (400) for a malformed body. */
export async function explainTrade(email: string, body: unknown, deps: ExplainDeps = defaultDeps()): Promise<AiExplainResponse> {
  if (!deps.call) return { status: "off" };
  const { kind, asOf, facts } = parseExplainRequest(body);
  const now = deps.now();
  const day = usageDay(now);
  const key = explainKey(kind, asOf, facts);

  const hit = cache.get(key);
  if (hit && hit.day === day) return { ...hit.answer, cached: true };
  const running = pending.get(key);
  if (running) return running;

  const call = deps.call;
  const work = (async (): Promise<AiExplainResponse> => {
    const room = await capCheck(deps.usage, email, now, deps.cap);
    if (!room.ok) return { status: "capped", usedToday: room.used, cap: room.cap };
    let message;
    try {
      message = await call(explainParams(kind, asOf, facts));
    } catch (error) {
      const text = aiErrorMessage(error);
      noteAiError(deps.now(), text);
      log.warn("AI explain failed", { kind, symbol: facts.symbol, error: text });
      return { status: "error", error: text };
    }
    noteAiCall(deps.now());
    // Billed whether or not the answer is usable.
    const used = usageOf(message.usage);
    await deps.usage.record(email, day, used).catch((error) => log.warn("AI usage not recorded", { error }));
    log.info("AI explain", { kind, symbol: facts.symbol, stop: message.stop_reason, tokens: totalTokens(used), cacheRead: used.cacheRead, cacheWrite: used.cacheWrite });
    const read = readExplanation(message);
    if (!read.ok) {
      noteAiError(deps.now(), read.error);
      return { status: "error", error: read.error };
    }
    const answer: Ok = { status: "ok", explanation: read.explanation, asOf, generatedAt: deps.now(), cached: false, unverified: ungroundedNumbers(read.explanation, facts) };
    if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value!);
    cache.set(key, { day, answer });
    return answer;
  })();
  pending.set(key, work);
  try {
    return await work;
  } finally {
    pending.delete(key);
  }
}
