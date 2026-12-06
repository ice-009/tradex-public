import { expect, test } from "@playwright/test";
import type { ValueScreenResponse } from "../src/contracts/api";

// GET /api/value against the stub hub's statements (e2e/stub-hub.mjs): the
// screen is built in the background, so poll until it's ready. The panel's own
// tests are e2e/value*.spec.ts.

async function ready(request: import("@playwright/test").APIRequestContext, query = ""): Promise<Extract<ValueScreenResponse, { status: "ready" }>> {
  for (let i = 0; i < 60; i += 1) {
    const answer = (await (await request.get(`/api/value${query}`)).json()) as ValueScreenResponse;
    if (answer.status === "ready") return answer;
    expect(answer.status, JSON.stringify(answer)).toBe("syncing");
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error("/api/value never became ready");
}

test("the value screen is built from the hub's statements and prices", async ({ page }) => {
  const { screen } = await ready(page.request);
  expect(screen.asOf).toBe(Date.UTC(2026, 10, 13));
  expect(screen.rows.length).toBeGreaterThanOrEqual(10);
  expect(screen.rows.some((row) => row.financial)).toBe(true);
  expect(screen.profiles.map((profile) => profile.id)).toEqual(["conservative", "balanced", "aggressive"]);
  expect(screen.indices.map((index) => index.name)).toContain("Nifty 50");
  expect(screen.factors.map((factor) => factor.name)).toContain("Nifty 500");
});

test("the Time Machine's value screen uses only what was public by then", async ({ page }) => {
  const { screen } = await ready(page.request, "?asOf=2026-06-01");
  expect(screen.asOf).toBeLessThanOrEqual(Date.UTC(2026, 5, 1));
  expect(screen.notes[0]).toMatch(/^Time Machine/);
  for (const row of screen.rows) expect(row.fiscalYearEnd).toBeLessThanOrEqual(Date.UTC(2026, 2, 31));
});
