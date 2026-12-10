import type Anthropic from "@anthropic-ai/sdk";
import type { AiHealth } from "@/contracts/api";
import { istParts } from "@/core/market/session";
import { AI_MODEL, aiEnabled, dailyTokenCap, type Env } from "./client";

// Claude usage per user and IST day (#161), and the daily cap
// (AI_DAILY_TOKENS, default 200k). Stored in the Prisma model `AiUsage` so the
// cap holds across restarts; tests use the in-memory store. The last call and
// the last error are kept in memory for the Health page's AI row.
//
// Every token the API bills counts against the cap: uncached input, cache
// writes, cache reads and output (adaptive thinking is billed as output).

export interface TokenUsage {
  input: number;
  cacheWrite: number;
  cacheRead: number;
  output: number;
}

export const totalTokens = (usage: TokenUsage) => usage.input + usage.cacheWrite + usage.cacheRead + usage.output;

/** The billed tokens of one response. */
export function usageOf(usage: Pick<Anthropic.Usage, "input_tokens" | "output_tokens" | "cache_creation_input_tokens" | "cache_read_input_tokens">): TokenUsage {
  return { input: usage.input_tokens ?? 0, cacheWrite: usage.cache_creation_input_tokens ?? 0, cacheRead: usage.cache_read_input_tokens ?? 0, output: usage.output_tokens ?? 0 };
}

/** Where usage is kept: per user (email) and day key (UTC midnight of the IST date). */
export interface UsageStore {
  usedOn(email: string, day: number): Promise<number>;
  record(email: string, day: number, usage: TokenUsage): Promise<void>;
  /** Every user together, for Health. */
  totalsOn(day: number): Promise<{ tokens: number; calls: number }>;
}

/** For tests (and nothing else): usage in a Map. */
export function memoryUsageStore(): UsageStore {
  const rows = new Map<string, { tokens: number; calls: number }>();
  const key = (email: string, day: number) => `${email}|${day}`;
  return {
    async usedOn(email, day) {
      return rows.get(key(email, day))?.tokens ?? 0;
    },
    async record(email, day, usage) {
      const row = rows.get(key(email, day)) ?? { tokens: 0, calls: 0 };
      rows.set(key(email, day), { tokens: row.tokens + totalTokens(usage), calls: row.calls + 1 });
    },
    async totalsOn(day) {
      let tokens = 0;
      let calls = 0;
      for (const [name, row] of rows) {
        if (name.endsWith(`|${day}`)) {
          tokens += row.tokens;
          calls += row.calls;
        }
      }
      return { tokens, calls };
    },
  };
}

/** The real store: the `AiUsage` table, one row per user and day. Loaded lazily so tests never open the database. */
export function prismaUsageStore(): UsageStore {
  const db = async () => (await import("@/server/db/prisma")).prisma;
  const userId = async (email: string) => (await (await db()).user.findUnique({ where: { email }, select: { id: true } }))?.id ?? null;
  return {
    async usedOn(email, day) {
      const id = await userId(email);
      if (!id) return 0;
      const row = await (await db()).aiUsage.findUnique({ where: { userId_day: { userId: id, day: new Date(day) } } });
      return row ? row.inputTokens + row.cacheWriteTokens + row.cacheReadTokens + row.outputTokens : 0;
    },
    async record(email, day, usage) {
      const id = await userId(email);
      if (!id) return;
      await (
        await db()
      ).aiUsage.upsert({
        where: { userId_day: { userId: id, day: new Date(day) } },
        create: { userId: id, day: new Date(day), calls: 1, inputTokens: usage.input, cacheWriteTokens: usage.cacheWrite, cacheReadTokens: usage.cacheRead, outputTokens: usage.output },
        update: {
          calls: { increment: 1 },
          inputTokens: { increment: usage.input },
          cacheWriteTokens: { increment: usage.cacheWrite },
          cacheReadTokens: { increment: usage.cacheRead },
          outputTokens: { increment: usage.output },
        },
      });
    },
    async totalsOn(day) {
      const sum = await (await db()).aiUsage.aggregate({
        where: { day: new Date(day) },
        _sum: { calls: true, inputTokens: true, cacheWriteTokens: true, cacheReadTokens: true, outputTokens: true },
      });
      const s = sum._sum;
      return { tokens: (s.inputTokens ?? 0) + (s.cacheWriteTokens ?? 0) + (s.cacheReadTokens ?? 0) + (s.outputTokens ?? 0), calls: s.calls ?? 0 };
    },
  };
}

let store: UsageStore | null = null;
/** The store the app uses (the database). */
export const usageStore = () => (store ??= prismaUsageStore());

/** The day key usage is counted on: the IST date. */
export const usageDay = (now: number) => istParts(now).day;

/** Room left under the cap: `ok` false once today's tokens reach it. */
export async function capCheck(usage: UsageStore, email: string, now: number, cap: number): Promise<{ ok: boolean; used: number; cap: number }> {
  const used = await usage.usedOn(email, usageDay(now));
  return { ok: used < cap, used, cap };
}

// ── The last call and error, for Health ─────────────────────────────────────

const recent: { lastCallAt: number | null; lastError: { at: number; message: string } | null } = { lastCallAt: null, lastError: null };

export function noteAiCall(at: number) {
  recent.lastCallAt = at;
}

export function noteAiError(at: number, message: string) {
  recent.lastError = { at, message };
}

/** The Health page's AI row: on/off, today's tokens and calls (all users), the last error. */
export async function aiHealth(now = Date.now(), usage: UsageStore = usageStore(), env: Env = process.env): Promise<AiHealth> {
  const enabled = aiEnabled(env);
  const totals = enabled ? await usage.totalsOn(usageDay(now)).catch(() => ({ tokens: 0, calls: 0 })) : { tokens: 0, calls: 0 };
  return { enabled, model: enabled ? AI_MODEL : null, cap: dailyTokenCap(env), tokensToday: totals.tokens, callsToday: totals.calls, lastCallAt: recent.lastCallAt, lastError: recent.lastError };
}
