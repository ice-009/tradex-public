import { beforeEach, describe, expect, it, vi } from "vitest";
import Anthropic from "@anthropic-ai/sdk";
import type { AiTradeFacts } from "@/contracts/api";
import { RequestError } from "@/server/requestError";
import { aiCall, aiErrorMessage, aiKey, dailyTokenCap, DEFAULT_DAILY_TOKENS, type AiCall } from "./client";
import { aiStatus, clearExplainCache, explainTrade, type ExplainDeps } from "./explain";
import { aiHealth, memoryUsageStore, usageDay } from "./usage";

// "Explain this trade" end to end on the server, with a mocked Claude: the
// disabled state, the daily cap, usage, the cache and typed SDK errors.
// Never calls the real API.

const NOW = Date.UTC(2026, 11, 10, 9, 5);
const FACTS: AiTradeFacts = {
  symbol: "TCS",
  side: "long",
  instrument: "futures",
  setup: "Strong close",
  entry: 4012.5,
  stop: 3950,
  target: 4137.5,
  evidence: { verdict: "Passes the 5-year test in this market", trades: 412, netRPerTrade: 0.18 },
};
const BODY = { kind: "plan", asOf: NOW, facts: FACTS };
const ANSWER = { thesis: "A strong close at ₹4,012.5 with the target at ₹4,137.5.", risks: ["Gap below 3950."], watch: ["The close."], evidence: "It passes the 5-year test: +0.18R over 412 trades." };

function reply(text: string, stop: Anthropic.Message["stop_reason"] = "end_turn"): Anthropic.Message {
  return {
    id: "msg_test",
    type: "message",
    role: "assistant",
    model: "claude-opus-5-5",
    content: [{ type: "text", text, citations: null }],
    stop_reason: stop,
    stop_sequence: null,
    stop_details: null,
    container: null,
    usage: { input_tokens: 300, output_tokens: 700, cache_creation_input_tokens: 1200, cache_read_input_tokens: 0 },
  } as unknown as Anthropic.Message;
}

function deps(over: Partial<ExplainDeps> = {}): ExplainDeps & { call: ReturnType<typeof vi.fn<AiCall>> } {
  const call = vi.fn<AiCall>(async () => reply(JSON.stringify(ANSWER)));
  return { call, usage: memoryUsageStore(), cap: 10_000, now: () => NOW, ...over } as ExplainDeps & { call: ReturnType<typeof vi.fn<AiCall>> };
}

beforeEach(() => clearExplainCache());

describe("without a key", () => {
  it("answers off and never calls Claude; the status says disabled", async () => {
    expect(await explainTrade("me@example.com", BODY, { ...deps(), call: null })).toEqual({ status: "off" });
    expect(await aiStatus("me@example.com", { call: null, cap: 5 })).toEqual({ enabled: false, usedToday: 0, cap: 5 });
  });

  it("has no client, and Health shows AI off", async () => {
    expect(aiKey({})).toBeNull();
    expect(aiKey({ ANTHROPIC_API_KEY: "  " })).toBeNull();
    expect(aiCall({})).toBeNull();
    expect(await aiHealth(NOW, memoryUsageStore(), {})).toMatchObject({ enabled: false, model: null, tokensToday: 0 });
  });
});

describe("explainTrade", () => {
  it("calls Claude once with the trade, records the billed tokens and returns the checked answer", async () => {
    const d = deps();
    const result = await explainTrade("me@example.com", BODY, d);
    expect(result).toEqual({ status: "ok", explanation: ANSWER, asOf: NOW, generatedAt: NOW, cached: false, unverified: [] });
    expect(d.call).toHaveBeenCalledTimes(1);
    const params = d.call.mock.calls[0][0];
    expect(params.output_config?.effort).toBe("low");
    expect(JSON.stringify(params.messages)).toContain("TCS");
    expect(await d.usage.usedOn("me@example.com", usageDay(NOW))).toBe(2200);
  });

  it("serves the same trade and as-of time from the cache for the day (no second call, no tokens)", async () => {
    const d = deps();
    await explainTrade("me@example.com", BODY, d);
    const again = await explainTrade("me@example.com", { ...BODY, facts: { ...FACTS } }, d);
    expect(again).toMatchObject({ status: "ok", cached: true });
    expect(d.call).toHaveBeenCalledTimes(1);
    // A new as-of time is a new question.
    await explainTrade("me@example.com", { ...BODY, asOf: NOW + 60_000 }, d);
    expect(d.call).toHaveBeenCalledTimes(2);
  });

  it("shares one request between two clicks at once", async () => {
    const d = deps();
    const [a, b] = await Promise.all([explainTrade("me@example.com", BODY, d), explainTrade("me@example.com", BODY, d)]);
    expect(a).toEqual(b);
    expect(d.call).toHaveBeenCalledTimes(1);
  });

  it("enforces the daily cap before calling", async () => {
    const d = deps({ cap: 2000 });
    await d.usage.record("me@example.com", usageDay(NOW), { input: 1500, cacheWrite: 0, cacheRead: 0, output: 500 });
    expect(await explainTrade("me@example.com", BODY, d)).toEqual({ status: "capped", usedToday: 2000, cap: 2000 });
    expect(d.call).not.toHaveBeenCalled();
    // Another user, or tomorrow, has room.
    expect((await explainTrade("you@example.com", BODY, d)).status).toBe("ok");
    expect(await aiStatus("me@example.com", d)).toEqual({ enabled: true, usedToday: 2000, cap: 2000 });
  });

  it("counts a refused answer's tokens and says it declined", async () => {
    const d = deps({ call: vi.fn<AiCall>(async () => reply("", "refusal")) });
    expect(await explainTrade("me@example.com", BODY, d)).toEqual({ status: "error", error: "Claude declined to explain this trade." });
    expect(await d.usage.usedOn("me@example.com", usageDay(NOW))).toBe(2200);
  });

  it("lists numbers that aren't in the data", async () => {
    const d = deps({ call: vi.fn<AiCall>(async () => reply(JSON.stringify({ ...ANSWER, thesis: "Targets ₹4,500 with a 64% hit rate." }))) });
    expect(await explainTrade("me@example.com", BODY, d)).toMatchObject({ status: "ok", unverified: ["4,500", "64"] });
  });

  it("turns typed SDK errors into a sentence, and Health keeps the last one", async () => {
    const rateLimited = Anthropic.APIError.generate(429, { type: "error", error: { type: "rate_limit_error", message: "slow down" } }, "slow down", new Headers());
    const d = deps({ call: vi.fn<AiCall>(async () => Promise.reject(rateLimited)) });
    expect(await explainTrade("me@example.com", BODY, d)).toEqual({ status: "error", error: "Claude's rate limit was reached. Try again in a minute." });
    expect((await aiHealth(NOW, d.usage, { ANTHROPIC_API_KEY: "sk-test" })).lastError).toEqual({ at: NOW, message: "Claude's rate limit was reached. Try again in a minute." });
  });

  it("rejects a malformed body with a 400", async () => {
    await expect(explainTrade("me@example.com", { kind: "plan", asOf: NOW, facts: { symbol: "TCS" } }, deps())).rejects.toBeInstanceOf(RequestError);
  });
});

describe("client config and errors", () => {
  it("reads the cap from AI_DAILY_TOKENS, else 200k", () => {
    expect(dailyTokenCap({})).toBe(DEFAULT_DAILY_TOKENS);
    expect(DEFAULT_DAILY_TOKENS).toBe(200_000);
    expect(dailyTokenCap({ AI_DAILY_TOKENS: "50000" })).toBe(50_000);
    expect(dailyTokenCap({ AI_DAILY_TOKENS: "lots" })).toBe(DEFAULT_DAILY_TOKENS);
  });

  it("names each error class, most specific first", () => {
    const make = (status: number) => Anthropic.APIError.generate(status, { type: "error", error: { type: "x", message: "m" } }, "m", new Headers());
    expect(aiErrorMessage(make(401))).toMatch(/key was rejected/);
    expect(aiErrorMessage(make(403))).toMatch(/isn't allowed/);
    expect(aiErrorMessage(make(400))).toMatch(/rejected the request/);
    expect(aiErrorMessage(make(529))).toMatch(/overloaded/);
    expect(aiErrorMessage(make(500))).toMatch(/server error/);
    expect(aiErrorMessage(new Anthropic.APIConnectionTimeoutError())).toMatch(/too long/);
    expect(aiErrorMessage(new Anthropic.APIConnectionError({ message: "down" }))).toMatch(/Couldn't reach/);
  });
});
