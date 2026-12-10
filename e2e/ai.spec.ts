import { expect, openDockTab, openTerminal, test } from "./fixtures";

// AI (#161) without ANTHROPIC_API_KEY (e2e/serve-app.mjs starts the server
// without one): the status says off, no ✦ Explain button appears anywhere,
// the explain route answers "off" without calling anyone, and Health shows AI off.

const AI_BUTTON = /with AI$/;

test("AI controls are absent without a key", async ({ page }) => {
  const status = await (await page.request.get("/api/ai/status")).json();
  expect(status).toMatchObject({ enabled: false, usedToday: 0 });

  const explain = await page.request.post("/api/ai/explain", {
    data: { kind: "plan", asOf: Date.now(), facts: { symbol: "TCS", side: "long", instrument: "futures", setup: "x", entry: 2, stop: 1, target: 3, evidence: { verdict: "x" } } },
  });
  expect(await explain.json()).toEqual({ status: "off" });

  await openTerminal(page);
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
