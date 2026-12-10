import { describe, expect, it, vi } from "vitest";
import Anthropic from "@anthropic-ai/sdk";
import type { AiChatEvent } from "@/contracts/api";
import { RequestError } from "@/server/requestError";
import { aiStream, type AiStream } from "./client";
import { answerChat, chatResponse, MAX_STEPS, type ChatDeps } from "./chat";
import { CHAT_SYSTEM_PROMPT, chatMessages, chatParams, parseChatRequest } from "./chatPrompt";
import { AI_CHAT_MAX_TOOL_CALLS, CHAT_TOOLS, type ChatSources } from "./chatTools";
import { memoryUsageStore, usageDay } from "./usage";

// Ask anything (#165): the answer loop with a mocked Claude: the disabled
// state, the daily cap, usage, the tool loop and its limit, streaming,
// refusals, SDK errors and the SSE response. Never calls the real API.

const NOW = Date.UTC(2026, 11, 11, 9, 5);
const EMAIL = "me@example.com";
const QUESTION = [{ role: "user" as const, text: "What's the market regime?" }];
const USAGE = { input_tokens: 100, output_tokens: 200, cache_creation_input_tokens: 0, cache_read_input_tokens: 3000 };

type Block = Anthropic.ContentBlock;
function message(content: Block[], stop: Anthropic.Message["stop_reason"]): Anthropic.Message {
  return { id: "msg", type: "message", role: "assistant", model: "claude-opus-5-5", content, stop_reason: stop, stop_sequence: null, stop_details: null, container: null, usage: USAGE } as unknown as Anthropic.Message;
}
const text = (value: string) => ({ type: "text", text: value, citations: null }) as unknown as Block;
const thinking = { type: "thinking", thinking: "", signature: "sig" } as unknown as Block;
const toolUse = (id: string, name: string, input: unknown = {}) => ({ type: "tool_use", id, name, input }) as unknown as Block;

/** A fake stream: each step answers with the next scripted message, "streaming" its text blocks. */
function script(...steps: Anthropic.Message[]) {
  const calls: Anthropic.MessageStreamParams[] = [];
  const stream = vi.fn<AiStream>(async (params, onText) => {
    // The loop appends to the same array: keep a copy of what this request sent.
    calls.push({ ...params, messages: [...params.messages] });
    const next = steps[Math.min(calls.length - 1, steps.length - 1)];
    for (const block of next.content) if (block.type === "text") onText(block.text);
    return next;
  });
  return { stream, calls };
}

const SOURCES: ChatSources = {
  now: () => NOW,
  sealedPlan: () => null,
  trades: async () => ({ trades: [], tracks: {}, journal: {} as never }),
  flowBoard: async () => ({ status: "unavailable", reason: "closed" }),
  quotes: async () => ({ quotes: [] }),
  screener: async () => ({ status: "ready", regime: { state: "healthy", label: "Healthy", reasons: [], niftyAbove200: true, niftyAbove50: true, breadth50: 0.62, niftyClose: 24310.5, niftySma200: 23500 }, market: { gainers: [], losers: [], active: [], highs: [], sectors: [] }, results: {} }),
  evidence: async () => ({ status: "computing", startedAt: NOW, progress: { done: 0, total: 1 } }),
  value: async () => ({ status: "unavailable", reason: "none" }),
  results: async () => ({ available: false, fetchedAt: NOW, events: [] }),
};

function deps(stream: AiStream | null, over: Partial<ChatDeps> = {}): ChatDeps {
  return { stream, usage: memoryUsageStore(), cap: 100_000, now: () => NOW, sources: () => SOURCES, ...over };
}

async function collect(d: ChatDeps, turns = QUESTION, signal?: AbortSignal) {
  const events: AiChatEvent[] = [];
  await answerChat(EMAIL, turns, (event) => events.push(event), signal, d);
  return events;
}

describe("disabled and capped", () => {
  it("answers off without a key, and has no stream", async () => {
    expect(await collect(deps(null))).toEqual([{ type: "off" }]);
    expect(aiStream({})).toBeNull();
  });

  it("refuses once today's tokens reach the cap, without calling Claude", async () => {
    const usage = memoryUsageStore();
    await usage.record(EMAIL, usageDay(NOW), { input: 900, cacheWrite: 0, cacheRead: 0, output: 100 });
    const { stream } = script(message([text("hi")], "end_turn"));
    expect(await collect(deps(stream, { usage, cap: 1_000 }))).toEqual([{ type: "capped", usedToday: 1_000, cap: 1_000 }]);
    expect(stream).not.toHaveBeenCalled();
  });
});

describe("one answer", () => {
  it("streams the text, records usage and ends with done", async () => {
    const usage = memoryUsageStore();
    const { stream } = script(message([thinking, text("Hello "), text("there.")], "end_turn"));
    const events = await collect(deps(stream, { usage }));
    expect(events).toEqual([
      { type: "text", text: "Hello " },
      { type: "text", text: "there." },
      { type: "done", asOf: NOW, sources: [], unverified: [], cutOff: false, usedToday: 3300, cap: 100_000 },
    ]);
    expect(await usage.usedOn(EMAIL, usageDay(NOW))).toBe(3300);
  });

  it("runs the tools Claude asks for, then answers; numbers not in the data are flagged", async () => {
    const { stream, calls } = script(
      message([thinking, toolUse("t1", "get_market_regime"), toolUse("t2", "get_plan")], "tool_use"),
      message([text("Healthy: NIFTY at 24,310.5 is above its 200-day average of 23,500. Breadth 62%. It will hit 25,000.")], "end_turn"),
    );
    const events = await collect(deps(stream));
    expect(events.filter((event) => event.type === "tool")).toEqual([
      { type: "tool", source: "regime", label: "Reading the market regime" },
      { type: "tool", source: "plan", label: "Reading today's plan" },
    ]);
    expect(events.at(-1)).toMatchObject({ type: "done", sources: ["regime", "plan"], unverified: ["25,000"] });
    // The second request: the assistant turn as returned (thinking kept), then both results in one user turn.
    const second = calls[1].messages;
    expect(second.at(-2)).toEqual({ role: "assistant", content: [thinking, toolUse("t1", "get_market_regime"), toolUse("t2", "get_plan")] });
    const results = second.at(-1)!.content as Anthropic.ToolResultBlockParam[];
    expect(results.map((result) => result.tool_use_id)).toEqual(["t1", "t2"]);
    expect(JSON.parse(results[0].content as string)).toMatchObject({ regime: "Healthy", nifty_close: 24310.5 });
    expect(JSON.parse(results[1].content as string)).toMatchObject({ available: false });
    // Append-only: the first request's messages are a prefix of the second's.
    expect(second.slice(0, calls[0].messages.length)).toEqual(calls[0].messages);
  });

  it("stops at 8 tool calls: extra calls get an error result, then Claude must answer with tool_choice none", async () => {
    const greedy = message([toolUse("a", "get_quote", { symbols: ["TCS"] }), toolUse("b", "get_quote", { symbols: ["INFY"] }), toolUse("c", "get_quote", { symbols: ["SBIN"] })], "tool_use");
    const { stream, calls } = script(greedy, greedy, greedy, message([text("Here is what I found.")], "end_turn"));
    const events = await collect(deps(stream));
    expect(events.filter((event) => event.type === "tool")).toHaveLength(AI_CHAT_MAX_TOOL_CALLS);
    expect(calls).toHaveLength(4);
    expect(calls.slice(0, 3).every((params) => params.tool_choice === undefined)).toBe(true);
    expect(calls[3].tool_choice).toEqual({ type: "none" });
    const third = calls[3].messages.at(-1)!.content as Anthropic.ToolResultBlockParam[];
    expect(third.map((result) => result.is_error ?? false)).toEqual([false, false, true]);
    expect(third[2].content).toMatch(/Tool-call limit reached/);
    expect(events.at(-1)).toMatchObject({ type: "done" });
  });

  it("never loops forever", async () => {
    const { stream } = script(message([toolUse("a", "get_plan")], "tool_use"));
    const events = await collect(deps(stream));
    expect(stream.mock.calls.length).toBeLessThanOrEqual(MAX_STEPS);
    expect(events.at(-1)?.type).toMatch(/done|error/);
  });

  it("uses the tool budget up when the daily cap is reached mid-answer", async () => {
    const { stream, calls } = script(message([toolUse("a", "get_plan")], "tool_use"), message([text("From the plan: none.")], "end_turn"));
    await collect(deps(stream, { cap: 3_000 }));
    expect(calls[1].tool_choice).toEqual({ type: "none" });
  });
});

describe("failures", () => {
  it("a refusal or an empty answer is an error", async () => {
    expect((await collect(deps(script(message([], "refusal")).stream))).at(-1)).toEqual({ type: "error", error: "Claude declined to answer this." });
    expect((await collect(deps(script(message([thinking], "max_tokens")).stream))).at(-1)).toMatchObject({ type: "error" });
  });

  it("a cut-off answer ends as done, marked cut off, and its tool call is never run", async () => {
    const run = vi.fn(SOURCES.screener);
    const { stream } = script(message([text("Partly"), toolUse("a", "get_market_regime")], "max_tokens"));
    const events = await collect(deps(stream, { sources: () => ({ ...SOURCES, screener: run }) }));
    expect(events.at(-1)).toMatchObject({ type: "done", cutOff: true });
    expect(run).not.toHaveBeenCalled();
  });

  it("an SDK error becomes one sentence; an aborted request ends quietly", async () => {
    const failing = vi.fn<AiStream>(async () => {
      throw new Anthropic.RateLimitError(429, undefined, "rate", new Headers());
    });
    expect(await collect(deps(failing))).toEqual([{ type: "error", error: "Claude's rate limit was reached. Try again in a minute." }]);
    const abort = new AbortController();
    abort.abort();
    expect(await collect(deps(failing), QUESTION, abort.signal)).toEqual([]);
  });
});

describe("the request", () => {
  it("caches the tools and the frozen system prompt, with low effort and adaptive thinking", () => {
    const params = chatParams(chatMessages(QUESTION, NOW), false);
    expect(params).toMatchObject({ model: "claude-opus-5-5", thinking: { type: "adaptive" }, output_config: { effort: "low" }, cache_control: { type: "ephemeral" }, tools: CHAT_TOOLS });
    expect(params.system).toEqual([{ type: "text", text: CHAT_SYSTEM_PROMPT, cache_control: { type: "ephemeral" } }]);
    expect(params.tool_choice).toBeUndefined();
    // The clock is a system message after the question, never in the cached prompt.
    expect(params.messages.at(-1)).toEqual({ role: "system", content: expect.stringMatching(/^Now: 11 Dec 2026, 14:35 IST\.$/) });
    expect(CHAT_SYSTEM_PROMPT).not.toMatch(/Now:|IST/);
    expect(CHAT_SYSTEM_PROMPT).toMatch(/I don't have that data/);
    expect(CHAT_SYSTEM_PROMPT).toMatch(/inconclusive/);
  });

  it("checks the conversation from the browser", () => {
    expect(parseChatRequest({ messages: [{ role: "user", text: " Hi " }] })).toEqual([{ role: "user", text: "Hi" }]);
    const bad = [null, {}, { messages: [] }, { messages: [{ role: "assistant", text: "x" }] }, { messages: [{ role: "user", text: "a" }, { role: "assistant", text: "b" }] }, { messages: [{ role: "user", text: "x".repeat(1001) }] }, { messages: [{ role: "user", text: "" }] }];
    for (const body of bad) expect(() => parseChatRequest(body)).toThrow(RequestError);
  });
});

describe("the SSE response", () => {
  it("streams one data frame per event", async () => {
    const { stream } = script(message([text("Hi.")], "end_turn"));
    const response = chatResponse(EMAIL, { messages: QUESTION }, deps(stream));
    expect(response.headers.get("content-type")).toMatch(/text\/event-stream/);
    const body = await response.text();
    expect(body.split("\n\n").filter(Boolean).map((frame) => JSON.parse(frame.replace(/^data: /, "")).type)).toEqual(["text", "done"]);
  });

  it("a bad body is a RequestError (a 400) before anything streams", () => {
    expect(() => chatResponse(EMAIL, { messages: "hi" }, deps(null))).toThrow(RequestError);
  });
});
