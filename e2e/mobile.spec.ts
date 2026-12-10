import { readFileSync } from "node:fs";
import path from "node:path";
import type { Page } from "@playwright/test";
import { chartCell, expect, openDockTab, openTerminal, test } from "./fixtures";
import type { FlowBoard } from "../src/core/flow/types";

// Phone and tablet widths (#139). At 390 px the terminal used to go blank on every
// bottom tab: the dock's tabs ran past the screen, and tapping one scrolled the whole
// (overflow: hidden) terminal sideways, off the screen. These pin the fix: nothing
// widens the page, an open panel fills a phone's width, the chart comes back when
// it's closed, and the iPad-portrait top bar and sidebar drawer stay on screen.

const screen = JSON.parse(readFileSync(path.join(__dirname, "../src/test/fixtures/valueScreen.json"), "utf8"));
const day = Date.UTC(2026, 10, 12);
const asOf = day + (4 * 60 + 20) * 60_000;
const board: FlowBoard = {
  asOf,
  day,
  mode: "watch",
  engineVersion: 1,
  instrument: "cash",
  market: { nifty: null, bank: null, vix: null, breadth: { up: 0, down: 0, oneSidedUp: 0, oneSidedDown: 0, total: 0 }, phase: "prime" },
  bull: [],
  bear: [],
  sectors: [],
  dots: [],
  picksToday: [],
  freshness: { stale: false, quotesAt: asOf, missingMinutes: 0 },
};

async function serveFixtures(page: Page) {
  await page.route(/\/api\/value(\?|$)/, (route) => route.fulfill({ json: { status: "ready", screen } }));
  await page.route("**/api/flow/board?*", (route) => route.fulfill({ json: { status: "ready", board } }));
}

/** Nothing scrolls the page or the terminal sideways. */
async function expectNoSidewaysScroll(page: Page) {
  const widths = await page.evaluate(() => ({
    page: document.documentElement.scrollWidth,
    window: window.innerWidth,
    terminalScroll: document.querySelector(".tx-root")?.scrollLeft ?? 0,
  }));
  expect(widths.page, "the page is no wider than the window").toBeLessThanOrEqual(widths.window);
  expect(widths.terminalScroll, "the terminal hasn't scrolled sideways").toBe(0);
}

/** The element's box lies inside the window. */
async function expectOnScreen(page: Page, selector: string) {
  const box = await page.locator(selector).first().boundingBox();
  const width = page.viewportSize()!.width;
  expect(box, `${selector} is laid out`).not.toBeNull();
  expect(box!.x, `${selector} starts on screen`).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width, `${selector} ends on screen`).toBeLessThanOrEqual(width + 0.5);
  return box!;
}

/** The open tab is wholly inside the dock's scrolling tab strip (not cut off at its edge). */
const activeTabInStrip = (page: Page) =>
  page.evaluate(() => {
    const strip = document.querySelector(".tx-dock-tabs")?.getBoundingClientRect();
    const tab = document.querySelector(".tx-dock-tab.is-active")?.getBoundingClientRect();
    return Boolean(strip && tab && tab.left >= strip.left - 0.5 && tab.right <= strip.right + 0.5);
  });

const PHONE_TABS = ["Today", "Setups", "Compare", "Backtest", "Lab", "Value", "Intraday"] as const;

test.describe("phone (390 × 860)", () => {
  test.use({ viewport: { width: 390, height: 860 } });

  test("every bottom tab fills the screen width, with no sideways scroll", async ({ page }) => {
    await serveFixtures(page);
    await openTerminal(page);
    // A phone starts on the chart, even if a panel was open last time.
    await expect(page.locator(".tx-center > .tx-scr")).toHaveCount(0);
    await expectNoSidewaysScroll(page);

    for (const name of PHONE_TABS) {
      await openDockTab(page, name);
      const panel = await expectOnScreen(page, ".tx-center > .tx-scr");
      expect(panel.width, `${name} takes the full width`).toBeGreaterThanOrEqual(389);
      expect(panel.height, `${name} takes the height under the top bar`).toBeGreaterThan(600);
      await expect(page.locator(".tx-grid"), `${name} covers the chart`).toBeHidden();
      await expectOnScreen(page, ".tx-dock-tab.is-active");
      await expect.poll(() => activeTabInStrip(page), `the ${name} tab is in view in the dock`).toBe(true);
      await expectNoSidewaysScroll(page);
    }
    await expect(page.getByRole("region", { name: "Intraday Flow" })).toBeVisible();

    // The chevron at the end of the dock brings the chart back, full size.
    await page.getByTitle("Collapse panel").click();
    await expect(page.locator(".tx-center > .tx-scr")).toHaveCount(0);
    const chart = await expectOnScreen(page, ".tx-cell");
    expect(chart.width).toBeGreaterThan(250);
    await expect(chartCell(page).locator(".tx-legend-ohlc")).toBeVisible();
    await expectNoSidewaysScroll(page);
  });

  test("the top bar fits in two rows, with the account menu on screen", async ({ page }) => {
    await openTerminal(page);
    const bar = await expectOnScreen(page, ".tx-topbar");
    expect(bar.height).toBeLessThanOrEqual(72);
    await expectOnScreen(page, ".tx-symbol-btn");
    await expectOnScreen(page, ".tx-avatar");
    await expectNoSidewaysScroll(page);
  });
});

test.describe("tablet (820 × 1180)", () => {
  test.use({ viewport: { width: 820, height: 1180 } });

  test("the top bar, the open tab and the sidebar drawer stay on screen", async ({ page }) => {
    await serveFixtures(page);
    await openTerminal(page);
    await expectOnScreen(page, ".tx-avatar");
    await openDockTab(page, "Intraday");
    await expectOnScreen(page, ".tx-center > .tx-scr");
    await expectOnScreen(page, ".tx-dock-tab.is-active");
    await expectNoSidewaysScroll(page);

    // The watchlist opens as a drawer under the top bar, over the panel.
    await page.getByTitle("Watchlists", { exact: true }).click();
    const drawer = await expectOnScreen(page, ".tx-side");
    const bar = (await page.locator(".tx-topbar").boundingBox())!;
    expect(drawer.y).toBeGreaterThanOrEqual(bar.y + bar.height);
    await expectNoSidewaysScroll(page);
  });
});
