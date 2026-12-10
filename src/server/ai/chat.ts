import type Anthropic from "@anthropic-ai/sdk";
import type { AiChatEvent, AiChatSource, AiChatTurn } from "@/contracts/api";
import { log } from "@/server/log";
import { aiErrorMessage, aiStream, dailyTokenCap, type AiStream } from "./client";
import { chatMessages, chatParams, parseChatRequest } from "./chatPrompt";
import { AI_CHAT_MAX_TOOL_CALLS, chatToolInfo, runChatTool, type ChatSources } from "./chatTools";
import { strayNumbers } from "./prompt";
import { capCheck, noteAiCall, noteAiError, totalTokens, usageDay, usageOf, usageStore, type UsageStore } from "./usage";

// Ask anything (#165): POST /api/ai/chat. One answer is a manual Messages
// API tool loop, streamed: each request streams its text to the browser as it
// arrives, the read-only tools run here against Tradex's own data, and the
// loop ends when Claude answers without asking for a tool.
//
// A manual loop rather than the SDK's beta Tool Runner: it gives exact
// control of the issue's limits (8 tool calls per answer, counted per call,
// not per step; then one last request with tool_choice "none" so Claude must
// answer from what it has), records usage after every request (a failure
// halfway still counts against the cap), and takes an injected AiStream so
// tests never touch the network.
//
// Off without a key; under the per-user daily token cap (checked before the
// first request and between steps); nothing about the conversation is
// stored on the server, only the token counts.

export interface ChatDeps {
  /** The streamed Claude call, or null when AI is off. */
  stream: AiStream | null;
  usage: UsageStore;
  cap: number;
  now: () => number;
  /** Tradex's data for one answer and user (memoized per answer in production). */
  sources: (email: string) => ChatSources;
}

async function defaultDeps(): Promise<ChatDeps> {
  const { chatSources } = await import("./chatData");
  return { stream: aiStream(), usage: usageStore(), cap: dailyTokenCap(), now: Date.now, sources: chatSources };
}

/** Requests per answer: one per tool step at most, plus the final answer. */
export const MAX_STEPS = AI_CHAT_MAX_TOOL_CALLS + 2;

const LIMIT_RESULT = JSON.stringify({ available: false, reason: `Tool-call limit reached (${AI_CHAT_MAX_TOOL_CALLS} per answer): answer with the data you already have, and say what you couldn't check.` });

/**
 * Answer the newest question in `turns`, sending AiChatEvents to `emit`:
 * "tool" while data is read, "text" as the answer streams, then exactly one
 * of "done", "off", "capped" or "error". Never throws for an AI failure.
 */
export async function answerChat(email: string, turns: readonly AiChatTurn[], emit: (event: AiChatEvent) => void, signal?: AbortSignal, deps?: ChatDeps): Promise<void> {
  const d = deps ?? (await defaultDeps());
  if (!d.stream) return emit({ type: "off" });
  const started = d.now();
  const day = usageDay(started);
  const room = await capCheck(d.usage, email, started, d.cap);
  if (!room.ok) return emit({ type: "capped", usedToday: room.used, cap: room.cap });

  const sources = d.sources(email);
  const messages = chatMessages(turns, started);
  const read: AiChatSource[] = [];
  const data: unknown[] = [];
  let toolCalls = 0;
  let used = room.used;
  let answer = "";
  let tokens = 0;

  for (let step = 0; step < MAX_STEPS; step += 1) {
    const spent = toolCalls >= AI_CHAT_MAX_TOOL_CALLS || used >= d.cap;
    let message: Anthropic.Message;
    try {
      message = await d.stream(
        chatParams(messages, spent),
        (text) => {
          answer += text;
          emit({ type: "text", text });
        },
        signal,
      );
    } catch (error) {
      if (signal?.aborted) return;
      const text = aiErrorMessage(error);
      noteAiError(d.now(), text);
      log.warn("AI chat failed", { step, error: text });
      return emit({ type: "error", error: text });
    }
    noteAiCall(d.now());
    // Billed whether or not the answer is usable.
    const usage = usageOf(message.usage);
    tokens += totalTokens(usage);
    used += totalTokens(usage);
    await d.usage.record(email, day, usage).catch((error) => log.warn("AI usage not recorded", { error }));
    log.info("AI chat step", { step, stop: message.stop_reason, tokens: totalTokens(usage), cacheRead: usage.cacheRead, cacheWrite: usage.cacheWrite });

    if (message.stop_reason === "refusal") return emit({ type: "error", error: "Claude declined to answer this." });
    const calls = message.content.filter((block): block is Anthropic.ToolUseBlock => block.type === "tool_use");
    // Done: a plain answer, or cut off (a tool call cut off at max_tokens is never run).
    if (message.stop_reason !== "tool_use" || calls.length === 0 || spent) {
      if (!answer.trim()) return emit({ type: "error", error: message.stop_reason === "max_tokens" ? "Claude's answer was cut off before it started." : "Claude gave no answer." });
      log.info("AI chat", { steps: step + 1, toolCalls, sources: read, tokens });
      return emit({
        type: "done",
        asOf: started,
        sources: [...new Set(read)],
        unverified: strayNumbers([answer], [data, turns.map((turn) => turn.text)]),
        cutOff: message.stop_reason === "max_tokens",
        usedToday: used,
        cap: d.cap,
      });
    }

    // A tool step: keep the assistant turn exactly as returned (its thinking blocks included), then the results in one user turn.
    messages.push({ role: "assistant", content: message.content });
    if (answer && !answer.endsWith("\n\n")) {
      const gap = answer.endsWith("\n") ? "\n" : "\n\n";
      answer += gap;
      emit({ type: "text", text: gap });
    }
    const results = await Promise.all(
      calls.map(async (call, i): Promise<Anthropic.ToolResultBlockParam> => {
        if (toolCalls + i >= AI_CHAT_MAX_TOOL_CALLS) return { type: "tool_result", tool_use_id: call.id, content: LIMIT_RESULT, is_error: true };
        const info = chatToolInfo(call.name);
        if (info) {
          read.push(info.source);
          emit({ type: "tool", source: info.source, label: info.label });
        }
        const result = await runChatTool(call.name, call.input, sources);
        if (result.data !== null) data.push(result.data);
        return { type: "tool_result", tool_use_id: call.id, content: result.content, ...(result.isError ? { is_error: true } : {}) };
      }),
    );
    toolCalls += calls.length;
    messages.push({ role: "user", content: results });
    if (signal?.aborted) return;
  }
  emit({ type: "error", error: "Claude took too many steps to answer." });
}

// ── The HTTP answer: Server-Sent Events ─────────────────────────────────────

/** `data: {json}\n\n` for one event. */
export const sseFrame = (event: AiChatEvent) => `data: ${JSON.stringify(event)}\n\n`;

/**
 * POST /api/ai/chat for a signed-in user: the body is checked first (a bad
 * one is a 400 from RequestError), then the answer streams as SSE. A closed
 * tab aborts the Claude request.
 */
export function chatResponse(email: string, body: unknown, deps?: ChatDeps): Response {
  const turns = parseChatRequest(body);
  const encoder = new TextEncoder();
  const abort = new AbortController();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let open = true;
      const emit = (event: AiChatEvent) => {
        if (!open) return;
        try {
          controller.enqueue(encoder.encode(sseFrame(event)));
        } catch {
          open = false;
        }
      };
      try {
        await answerChat(email, turns, emit, abort.signal, deps);
      } catch (error) {
        log.error("AI chat crashed", { error });
        emit({ type: "error", error: "Couldn't answer right now." });
      } finally {
        open = false;
        try {
          controller.close();
        } catch {
          // already closed by the client
        }
      }
    },
    cancel() {
      abort.abort();
    },
  });
  return new Response(stream, {
    headers: { "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-cache, no-transform", "X-Content-Type-Options": "nosniff", "X-Accel-Buffering": "no" },
  });
}
