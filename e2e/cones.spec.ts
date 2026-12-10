import { chartCell, chartOverlays, chartReady, expect, openSymbol, openTerminal, pickInterval, test } from "./fixtures";

// Expected-move cones and the results move (#37) against the stub hub
// (e2e/stub-hub.mjs): INFY has options, results coming on 4 Dec 2026 between
// its near (26 Nov) and next (31 Dec) expiries, and twelve past quarters.
// The toggle (in the chart's Overlays menu, #160) draws the cones (their labels
// show in the legend), is kept in the prefs, and is disabled with a reason where
// there are no cones to draw.
// CONES_SHOTS=<dir> also saves light and dark screenshots of the chart.

const toggle = async (page: import("@playwright/test").Page) => (await chartOverlays(page)).getByTestId("cone-toggle");

test("the cones draw to each expiry, with the results move, and stay on", async ({ page }) => {
  await openTerminal(page);
  await openSymbol(page, "INFY");
  await pickInterval(page, "D");
  await expect(await toggle(page)).toHaveAttribute("aria-disabled", "false");
  await expect(await toggle(page)).toHaveAttribute("aria-checked", "false");
  await expect(chartCell(page).getByTestId("cone-legend")).toHaveCount(0);

  await (await toggle(page)).click();
  await expect(await toggle(page)).toHaveAttribute("aria-checked", "true");
  const legend = chartCell(page).getByTestId("cone-legend");
  await expect(legend).toHaveAttribute("data-cones", "2");
  await expect(legend).toContainText(/26 Nov ±\d+\.\d%/);
  await expect(legend).toContainText(/31 Dec ±\d+\.\d%/);
  await expect(legend).toContainText("options of 13 Nov 2026");
  const card = chartCell(page).getByTestId("results-move");
  await expect(card).toContainText("Results 4 Dec 2026");
  await expect(card.getByTestId("results-move-text")).toHaveText(/^Options imply ±\d+\.\d% for results on 4 Dec; the last 8 results moved \d+\.\d–\d+\.\d% \(median \d+\.\d%\)\.$/);
  await expect(card.locator("svg rect.tx-em-up, svg rect.tx-em-down")).toHaveCount(8);

  // The API behind it.
  const answer = await (await page.request.get("/api/options/cone?symbol=INFY")).json();
  expect(answer).toMatchObject({ status: "ready", symbol: "INFY", date: "2026-11-13", calendar: true });
  expect(answer.expiries.map((expiry: { expiry: string }) => expiry.expiry)).toEqual(["2026-11-26", "2026-12-31"]);
  expect(answer.results.implied.method).toBe("term");
  // The stub prices a 5.5% results move into the 31 Dec expiry, on top of its ordinary IV.
  expect(answer.results.implied.pct).toBeGreaterThan(4);
  expect(answer.results.implied.pct).toBeLessThan(8);

  if (process.env.CONES_SHOTS) {
    await chartReady(page);
    await page.mouse.move(2, 890);
    await chartCell(page).screenshot({ path: `${process.env.CONES_SHOTS}/infy-1d-dark.png` });
    await page.emulateMedia({ colorScheme: "light" });
    await chartReady(page);
    await chartCell(page).screenshot({ path: `${process.env.CONES_SHOTS}/infy-1d-light.png` });
    await card.screenshot({ path: `${process.env.CONES_SHOTS}/results-move-light.png` });
    await page.emulateMedia({ colorScheme: "dark" });
    await chartReady(page);
    await card.screenshot({ path: `${process.env.CONES_SHOTS}/results-move-dark.png` });
  }

  // Intraday: the same cones over the hour bars.
  await pickInterval(page, "1h");
  await expect(legend).toHaveAttribute("data-cones", "2");
  if (process.env.CONES_SHOTS) {
    await page.mouse.move(2, 890);
    await chartReady(page);
    await chartCell(page).screenshot({ path: `${process.env.CONES_SHOTS}/infy-1h-dark.png` });
  }

  // Kept in the prefs: still on after a reload, and on an index.
  await page.reload();
  await chartReady(page);
  await expect(await toggle(page)).toHaveAttribute("aria-checked", "true");
  await openSymbol(page, "NIFTY");
  await pickInterval(page, "D");
  await expect(chartCell(page).getByTestId("cone-legend")).toHaveAttribute("data-cones", "2");
  await expect(chartCell(page).getByTestId("results-move")).toHaveCount(0);
});

test("the toggle is disabled with the reason where there are no cones", async ({ page }) => {
  await openTerminal(page);
  // TCS: the stub answers like a hub with nothing stored yet.
  await openSymbol(page, "TCS");
  await expect(await toggle(page)).toHaveAttribute("aria-disabled", "true");
  await expect(await toggle(page)).toHaveAttribute("title", /^Expected move: .*hub data nse-history --only options/);
  // Playwright won't click an aria-disabled button on its own: force it, nothing happens.
  await (await toggle(page)).click({ force: true });
  await expect(await toggle(page)).toHaveAttribute("aria-checked", "false");
  // A weekly chart.
  await openSymbol(page, "SBIN");
  await pickInterval(page, "W");
  await expect(await toggle(page)).toHaveAttribute("aria-disabled", "true");
  await expect(await toggle(page)).toHaveAttribute("title", /daily and intraday charts/);
});

test("as of a past day the cones use that day's options and no upcoming results", async ({ page }) => {
  const answer = await (await page.request.get("/api/options/cone?symbol=INFY&asOf=2025-06-15")).json();
  expect(answer).toMatchObject({ status: "ready", date: "2025-06-13", results: null });
  expect(answer.asOf.day).toBe(Date.parse("2025-06-13T00:00:00Z"));
  expect(answer.notes.join(" ")).toMatch(/Upcoming results dates aren't known as of a past day/);

  await page.goto("/?asOf=2025-06-15");
  await expect(page.locator(".tx-root")).toBeVisible();
  await chartReady(page);
  await openSymbol(page, "INFY");
  await pickInterval(page, "D");
  if ((await (await toggle(page)).getAttribute("aria-checked")) !== "true") await (await toggle(page)).click();
  await expect(chartCell(page).getByTestId("cone-legend")).toContainText("options of 13 Jun 2025");
  await expect(chartCell(page).getByTestId("results-move")).toHaveCount(0);
});
