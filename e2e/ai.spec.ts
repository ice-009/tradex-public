import { expect, openDockTab, openTerminal, test } from "./fixtures";

// AI (#161) without ANTHROPIC_API_KEY (e2e/serve-app.mjs starts the server
// without one): the status says off, no ✦ Explain button appears anywhere,
// the explain route answers "off" without calling anyone, and Health shows AI off.
// Ask anything (#165): no ✦ Ask AI button in the top bar, no "Ask AI…" in ⌘K,
// and the chat route streams a single "off" event.

const AI_BUTTON = /with AI$/;

test("AI controls are absent without a key", async ({ page }) => {
  const status = await (await page.request.get("/api/ai/status")).json();
  expect(status).toMatchObject({ enabled: false, usedToday: 0 });

  const explain = await page.request.post("/api/ai/explain", {
    data: { kind: "plan", asOf: Date.now(), facts: { symbol: "TCS", side: "long", instrument: "futures", setup: "x", entry: 2, stop: 1, target: 3, evidence: { verdict: "x" } } },
  });
  expect(await explain.json()).toEqual({ status: "off" });

  const chat = await page.request.post("/api/ai/chat", { data: { messages: [{ role: "user", text: "What's the market regime?" }] } });
  expect(chat.headers()["content-type"]).toMatch(/text\/event-stream/);
  expect(await chat.text()).toBe('data: {"type":"off"}\n\n');

  await openTerminal(page);
  await expect(page.getByRole("button", { name: "Ask AI" })).toHaveCount(0);
  await page.getByRole("button", { name: "Command palette" }).click();
  await page.getByRole("combobox", { name: "Command" }).fill("ask ai");
  await expect(page.getByRole("option", { name: /Ask AI/ })).toHaveCount(0);
  await page.keyboard.press("Escape");

  // The plan's idea cards (where the button would sit) are on screen.
  await openDockTab(page, "Today");
  const ideas = page.locator(".tx-plan-section").first().locator(".tx-plan-ideas li");
  await expect(ideas.first()).toBeVisible({ timeout: 60_000 });
  await expect(ideas.first().getByRole("button", { name: "I took it" })).toBeVisible();
  await expect(page.getByRole("button", { name: AI_BUTTON })).toHaveCount(0);
  await expect(page.locator(".tx-ai-btn")).toHaveCount(0);

  await page.goto("/health");
  await expect(page.locator(".tx-stat", { hasText: /^AI/ }).first()).toContainText("Off");
  await expect(page.getByRole("button", { name: AI_BUTTON })).toHaveCount(0);
});
