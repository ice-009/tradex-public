import "server-only";

import Anthropic from "@anthropic-ai/sdk";

// The one door to Claude (#161, ground rules in #158). Server-side only: the
// browser never sees the key, the model or a raw response.
//
// - The client exists only when ANTHROPIC_API_KEY is set. Without it every
//   AI route answers "off" and the terminal hides every AI control, so the app
//   works exactly as it does without AI.
// - Model, effort and token limits live here, in one place.
// - Requests stream and are collected with finalMessage(), so a slow answer
//   never hits an HTTP timeout; the SDK retries 429/5xx twice on its own.
// - Errors become one short sentence per SDK error class (most specific
//   first), for the popover and the Health page's "last error".

/** The environment the settings are read from (process.env; a plain object in tests). */
export type Env = Record<string, string | undefined>;

/** Claude Opus 5.5. Thinking is adaptive and can't be turned off on this model; effort is the only dial. */
export const AI_MODEL = "claude-opus-5-5";

/** Per feature: effort (the ground rules: low for chat and short text, medium for the journal review) and the output ceiling. */
export const AI_FEATURES = {
  explain: { effort: "low", maxTokens: 8_000 },
  /** Ask anything (#165): one answer, streamed; up to AI_CHAT_MAX_TOOL_CALLS tool calls. */
  chat: { effort: "low", maxTokens: 16_000 },
} as const satisfies Record<string, { effort: "low" | "medium" | "high"; maxTokens: number }>;

/** AI_DAILY_TOKENS default: tokens per user per IST day. */
export const DEFAULT_DAILY_TOKENS = 200_000;

/** The API key, or null when AI is off. */
export function aiKey(env: Env = process.env): string | null {
  return env.ANTHROPIC_API_KEY?.trim() || null;
}

export const aiEnabled = (env: Env = process.env) => aiKey(env) !== null;

/** AI_DAILY_TOKENS as a whole positive number, else the default. */
export function dailyTokenCap(env: Env = process.env): number {
  const value = Number(env.AI_DAILY_TOKENS?.trim());
  return Number.isFinite(value) && value >= 1 ? Math.floor(value) : DEFAULT_DAILY_TOKENS;
}

/** One request to Claude, answered with the complete message. Features take this so tests can pass a fake. */
export type AiCall = (params: Anthropic.MessageStreamParams) => Promise<Anthropic.Message>;

let cached: { key: string; client: Anthropic } | null = null;

/** The Anthropic client, created on first use and only when the key is set. */
export function aiClient(env: Env = process.env): Anthropic | null {
  const key = aiKey(env);
  if (!key) return null;
  if (cached?.key !== key) cached = { key, client: new Anthropic({ apiKey: key, maxRetries: 2, timeout: 120_000 }) };
  return cached.client;
}

/** One streamed request: every text delta goes to `onText` as it arrives; resolves with the complete message. */
export type AiStream = (params: Anthropic.MessageStreamParams, onText: (text: string) => void, signal?: AbortSignal) => Promise<Anthropic.Message>;

/** The real streamed call for the chat, or null when AI is off. */
export function aiStream(env: Env = process.env): AiStream | null {
  const client = aiClient(env);
  return client
    ? (params, onText, signal) => {
        const stream = client.messages.stream(params, { signal });
        stream.on("text", onText);
        return stream.finalMessage();
      }
    : null;
}

/** The real call (streamed, then collected), or null when AI is off. */
export function aiCall(env: Env = process.env): AiCall | null {
  const client = aiClient(env);
  return client ? (params) => client.messages.stream(params).finalMessage() : null;
}

/** A short, user-facing sentence for an error from the SDK (most specific class first). */
export function aiErrorMessage(error: unknown): string {
  if (error instanceof Anthropic.AuthenticationError) return "The Anthropic API key was rejected: check ANTHROPIC_API_KEY.";
  if (error instanceof Anthropic.PermissionDeniedError) return "This API key isn't allowed to use the model.";
  if (error instanceof Anthropic.RateLimitError) return "Claude's rate limit was reached. Try again in a minute.";
  if (error instanceof Anthropic.BadRequestError) return `Claude rejected the request: ${clip(error.message)}`;
  if (error instanceof Anthropic.OverloadedError) return "Claude is overloaded right now. Try again shortly.";
  if (error instanceof Anthropic.InternalServerError) return "Claude had a server error. Try again shortly.";
  if (error instanceof Anthropic.APIConnectionTimeoutError) return "Claude took too long to answer.";
  if (error instanceof Anthropic.APIConnectionError) return "Couldn't reach Claude.";
  if (error instanceof Anthropic.APIError) return `Claude API error ${error.status ?? ""}`.trim() + ".";
  return error instanceof Error ? clip(error.message) : "Claude couldn't answer.";
}

const clip = (text: string, max = 160) => (text.length > max ? text.slice(0, max - 1) + "…" : text);
