import { describe, expect, it, vi } from "vitest";
import { maskToken, sendTelegram } from "./telegram";

// No real Telegram calls: fetch is mocked.

// A fake token, built so secret scanners don't mistake it for a real one (BotFather tokens start "AA").
const TOKEN = `123456789:${"test-fake-token-".padEnd(35, "x")}2345`;
const reply = (status: number, body: object, headers: Record<string, string> = {}) => vi.fn(async () => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } }));

describe("sendTelegram", () => {
  it("posts sendMessage with MarkdownV2 to the bot API", async () => {
    const fetch = reply(200, { ok: true, result: { message_id: 1 } });
    expect(await sendTelegram(TOKEN, "42", "*hi*", { fetch })).toEqual({ ok: true });
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(`https://api.telegram.org/bot${TOKEN}/sendMessage`);
    expect(init.method).toBe("POST");
    expect(JSON.parse(String(init.body))).toEqual({ chat_id: "42", text: "*hi*", disable_web_page_preview: true, parse_mode: "MarkdownV2" });
  });

  it("refuses a malformed token or chat id without calling Telegram", async () => {
    const fetch = reply(200, { ok: true });
    expect(await sendTelegram("not-a-token", "42", "x", { fetch })).toMatchObject({ ok: false, kind: "bad-token" });
    expect(await sendTelegram(TOKEN, "chat 42", "x", { fetch })).toMatchObject({ ok: false, kind: "bad-chat" });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("reports a token Telegram refuses, and never echoes the token", async () => {
    const result = await sendTelegram(TOKEN, "42", "x", { fetch: reply(401, { ok: false, error_code: 401, description: `Unauthorized for bot${TOKEN}` }) });
    expect(result).toMatchObject({ ok: false, kind: "bad-token" });
    expect(JSON.stringify(result)).not.toContain(TOKEN.split(":")[1]);
  });

  it("reports a rate limit with Telegram's retry_after", async () => {
    const result = await sendTelegram(TOKEN, "42", "x", { fetch: reply(429, { ok: false, error_code: 429, description: "Too Many Requests: retry after 17", parameters: { retry_after: 17 } }) });
    expect(result).toEqual({ ok: false, kind: "rate-limited", error: expect.stringContaining("rate-limiting"), retryAfterSec: 17 });
  });

  it("tells a chat the bot can't write to from a bad message and other errors", async () => {
    expect(await sendTelegram(TOKEN, "42", "x", { fetch: reply(400, { ok: false, error_code: 400, description: "Bad Request: chat not found" }) })).toMatchObject({ kind: "bad-chat" });
    expect(await sendTelegram(TOKEN, "42", "x", { fetch: reply(403, { ok: false, error_code: 403, description: "Forbidden: bot was blocked by the user" }) })).toMatchObject({ kind: "bad-chat" });
    expect(await sendTelegram(TOKEN, "42", "x", { fetch: reply(400, { ok: false, error_code: 400, description: "Bad Request: can't parse entities" }) })).toMatchObject({ kind: "bad-message" });
    expect(await sendTelegram(TOKEN, "42", "x", { fetch: reply(502, { ok: false }) })).toMatchObject({ kind: "other" });
  });

  it("turns network errors and timeouts into a result, scrubbed", async () => {
    const down = vi.fn(async () => {
      throw new TypeError(`fetch failed for https://api.telegram.org/bot${TOKEN}/sendMessage`);
    });
    const result = await sendTelegram(TOKEN, "42", "x", { fetch: down });
    expect(result).toMatchObject({ ok: false, kind: "network" });
    expect(JSON.stringify(result)).not.toContain(TOKEN);
    const slow = vi.fn(async () => {
      throw Object.assign(new Error("aborted"), { name: "TimeoutError" });
    });
    expect(await sendTelegram(TOKEN, "42", "x", { fetch: slow })).toMatchObject({ kind: "network", error: "Telegram didn't answer in time." });
  });

  it("masks a token for display", () => {
    expect(maskToken(TOKEN)).toBe("123456789:…2345");
  });
});
