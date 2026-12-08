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

test("the Dip finder reads the hub's highs, lows and volume: the stub's ASTRAL sits on its rising 200-day average", async ({ page }) => {
  const { screen } = await ready(page.request);
  const astral = screen.rows.find((row) => row.symbol === "ASTRAL");
  expect(astral?.dip).toMatchObject({ state: "at_support", trendUp: true, turnedOn: null });
  expect(astral!.dip!.offHigh).toBeLessThanOrEqual(-0.1);
  expect(astral!.dip!.supports[0]).toMatchObject({ kind: "ma200", touches: 1 });
  expect(astral!.dip!.volumeDryUp).not.toBeNull();
  expect(astral!.dip!.note).toMatch(/^At its rising 200-day average \(₹[\d,]+, 1\.2% below the price\)/);
  // Every row has a dip or null, and the dip list's members are at (or turning off) a support.
  for (const row of screen.rows) {
    expect(row.dip === null || typeof row.dip.state === "string").toBe(true);
    if (row.lists.includes("dip")) expect(["at_support", "turning"]).toContain(row.dip?.state);
  }
});
