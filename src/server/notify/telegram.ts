// Telegram delivery for alerts and the morning brief (issue #35): one call to
// the Bot API's sendMessage over HTTPS (https://core.telegram.org/bots/api),
// with the user's own bot token and chat id. No library.
//
// The token is part of the request URL, so it is scrubbed from every error
// this returns, and nothing here logs. Outcomes are sorted into what the
// person has to fix (a bad token, a chat the bot can't write to), a rate limit
// (with Telegram's retry_after), and network trouble.
//
// Not server-only: unit-tested with a mocked fetch.

export const TELEGRAM_API = "https://api.telegram.org";
const TIMEOUT_MS = 10_000;
/** Telegram's limit for one message. */
export const TELEGRAM_MAX_CHARS = 4096;

/** A bot token as BotFather issues it: `<bot id>:<secret>`. */
export const TELEGRAM_TOKEN = /^\d{5,15}:[A-Za-z0-9_-]{30,64}$/;
/** A chat id (a user or group: digits, groups negative) or a public channel's @name. */
export const TELEGRAM_CHAT = /^(-?\d{1,20}|@[A-Za-z][A-Za-z0-9_]{4,31})$/;

export type TelegramFailure = "bad-token" | "bad-chat" | "bad-message" | "rate-limited" | "network" | "other";

export type TelegramResult = { ok: true } | { ok: false; kind: TelegramFailure; error: string; retryAfterSec?: number };

export interface TelegramOptions {
  fetch?: typeof fetch;
  timeoutMs?: number;
  /** "MarkdownV2" (default) or null for plain text. */
  parseMode?: "MarkdownV2" | null;
}

/** The token as shown back to its owner: the bot id and the last 4 characters only. */
export function maskToken(token: string): string {
  const [bot, secret = ""] = token.split(":");
  return `${bot}:…${secret.slice(-4)}`;
}

const scrub = (text: string, token: string) => (token ? text.split(token).join("[token]") : text).replace(/bot\d{5,15}:[A-Za-z0-9_-]{30,64}/g, "bot[token]");

/** Send one message. Never throws. */
export async function sendTelegram(token: string, chatId: string, text: string, options: TelegramOptions = {}): Promise<TelegramResult> {
  if (!TELEGRAM_TOKEN.test(token)) return { ok: false, kind: "bad-token", error: "That doesn't look like a bot token (it should be like 123456789:AA…, from @BotFather)." };
  if (!TELEGRAM_CHAT.test(chatId)) return { ok: false, kind: "bad-chat", error: "That doesn't look like a chat id (digits, negative for a group, or @channelname)." };
  const parseMode = options.parseMode === undefined ? "MarkdownV2" : options.parseMode;
  const body = { chat_id: chatId, text: text.slice(0, TELEGRAM_MAX_CHARS), disable_web_page_preview: true, ...(parseMode ? { parse_mode: parseMode } : {}) };
  let response: Response;
  try {
    const url = `${TELEGRAM_API}/bot${token}/sendMessage`;
    const init: RequestInit = {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(options.timeoutMs ?? TIMEOUT_MS),
      cache: "no-store",
    };
    response = await (options.fetch ? options.fetch(url, init) : fetch(url, init));
  } catch (error) {
    const reason = (error as Error)?.name === "TimeoutError" ? "Telegram didn't answer in time." : `Couldn't reach Telegram: ${(error as Error)?.message ?? String(error)}`;
    return { ok: false, kind: "network", error: scrub(reason, token) };
  }
  const answer = (await response.json().catch(() => null)) as { ok?: boolean; description?: string; error_code?: number; parameters?: { retry_after?: number } } | null;
  if (response.ok && answer?.ok) return { ok: true };
  const description = scrub(answer?.description ?? `HTTP ${response.status}`, token);
  const code = answer?.error_code ?? response.status;
  if (code === 401 || code === 404) return { ok: false, kind: "bad-token", error: `Telegram refused the bot token (${description}). Check it with @BotFather.` };
  if (code === 429) {
    const retryAfterSec = Number(answer?.parameters?.retry_after ?? response.headers.get("retry-after"));
    return { ok: false, kind: "rate-limited", error: `Telegram is rate-limiting this bot (${description}).`, ...(Number.isFinite(retryAfterSec) && retryAfterSec > 0 ? { retryAfterSec } : {}) };
  }
  if (code === 403 || /chat not found|chat_id is empty|bot was blocked|not enough rights|user is deactivated/i.test(description)) {
    return { ok: false, kind: "bad-chat", error: `Telegram can't deliver to that chat (${description}). Send /start to your bot first, and check the chat id.` };
  }
  if (code === 400 && /parse entities|message is too long|text is empty/i.test(description)) return { ok: false, kind: "bad-message", error: `Telegram rejected the message (${description}).` };
  return { ok: false, kind: "other", error: `Telegram answered ${code}: ${description}` };
}
