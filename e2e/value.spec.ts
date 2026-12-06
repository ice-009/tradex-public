import { readFileSync } from "node:fs";
import path from "node:path";
import type { Page, Route } from "@playwright/test";
import { chartCell, expect, openDockTab, openTerminal, test } from "./fixtures";

// The Value panel (issue #105) against a real screen: /api/value is answered
// here with src/test/fixtures/valueScreen.json (the 2 Dec 2026 research run),
// so the panel is tested on its own, whatever the server's engine does.

const screen = JSON.parse(readFileSync(path.join(__dirname, "../src/test/fixtures/valueScreen.json"), "utf8"));
const ready = { status: "ready", screen };

async function serveValue(page: Page, answer: (route: Route) => unknown) {
  await page.route(/\/api\/value(\?|$)/, async (route) => {
    const body = answer(route);
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
  });
}

async function openValue(page: Page) {
  await openDockTab(page, "Value");
  await expect(page.getByTestId("value-panel")).toBeVisible();
}

const panel = (page: Page) => page.getByTestId("value-panel");
const tab = (page: Page, name: string) => panel(page).getByRole("tab", { name });
const numbers = (texts: string[]) => texts.map((text) => Number(text.replace(/[^\d.−-]/g, "").replace("−", "-")));

test("the Value panel shows the plan, shortlists, explorer and market from a real screen", async ({ page }) => {
  await serveValue(page, () => ready);
  await openTerminal(page);
  await openValue(page);

  // Plan: the model portfolio, its tranches and the honest hindsight caption.
  await expect(page.getByTestId("value-status")).toContainText("prices to the close of 2 Dec 2026");
  const holdings = panel(page).getByRole("table", { name: "Model portfolio holdings" });
  await expect(holdings.locator("tbody tr[data-symbol]")).toHaveCount(30);
  await expect(holdings.locator("thead")).toContainText("Buy now");
  await expect(holdings.locator("thead")).toContainText("Feb 2027");
  await expect(holdings.locator("thead")).toContainText("May 2027");
  await expect(panel(page).getByText("After Q3 FY27 results · 15 Feb 2027")).toBeVisible();
  await expect(panel(page).getByText("After Q4 FY27 results · 31 May 2027")).toBeVisible();
  await expect(panel(page).getByText(/lagged NIFTY 500 over 3 years/)).toBeVisible();
  await expect(panel(page).getByText(/not a backtest/)).toBeVisible();
  await expect(panel(page).getByRole("img", { name: /basket against NIFTY 500/ })).toBeVisible();

  // The risk profile changes the holdings' weights, and is remembered.
  await panel(page).getByRole("group", { name: "Risk profile" }).getByRole("button", { name: "Aggressive" }).click();
  await expect(panel(page).getByRole("group", { name: "Risk profile" }).getByRole("button", { name: "Aggressive" })).toHaveAttribute("aria-pressed", "true");
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("tradex.uiprefs.v1") ?? "{}").valueProfile)).toBe("aggressive");

  // Shortlists: each list is a sortable table.
  await tab(page, "Shortlists").click();
  const list = panel(page).getByRole("table", { name: "Large caps shortlist" });
  await expect(list.locator("tbody tr[data-symbol]").first()).toBeVisible();
  const peHead = list.getByRole("columnheader", { name: /^P\/E$/ });
  await peHead.getByRole("button").click();
  await expect(peHead).toHaveAttribute("aria-sort", "descending");
  const peIndex = await list.locator("thead th").evaluateAll((ths) => ths.findIndex((th) => th.textContent?.trim().startsWith("P/E") && !th.textContent.includes("own")));
  const desc = numbers(await list.locator(`tbody tr td:nth-child(${peIndex + 1})`).allTextContents()).filter(Number.isFinite);
  expect(desc).toEqual([...desc].sort((a, b) => b - a));
  await peHead.getByRole("button").click();
  await expect(peHead).toHaveAttribute("aria-sort", "ascending");
  await panel(page).getByRole("group", { name: "Shortlist" }).getByRole("button", { name: /Banks & financials/ }).click();
  await expect(panel(page).getByRole("table", { name: "Banks & financials shortlist" }).getByRole("columnheader", { name: /ROE/ })).toBeVisible();

  // Explore: every scored company, filtered by a strategy.
  await tab(page, "Explore").click();
  const all = panel(page).getByRole("table", { name: "Every scored company" });
  const count = panel(page).locator(".tx-val-count");
  await expect(count).toContainText("of 227 scored companies");
  const before = await all.locator("tbody tr[data-symbol]").count();
  await panel(page).getByRole("button", { name: /^MF/ }).click();
  await expect(panel(page).getByRole("button", { name: /^MF/ })).toHaveAttribute("aria-pressed", "true");
  await expect.poll(() => all.locator("tbody tr[data-symbol]").count()).toBeLessThan(before);
  const rows = all.locator("tbody tr[data-symbol]");
  for (const text of await rows.locator("td:last-child").allTextContents()) expect(text).toContain("MF");
  await panel(page).getByLabel("Search stocks").fill("zzzz-nothing");
  await expect(all).toContainText("No companies match these filters");
  await panel(page).getByRole("button", { name: "Clear the filters" }).click();
  await expect(rows.first()).toBeVisible();

  // Market: index valuations and factor returns.
  await tab(page, "Market").click();
  await expect(panel(page).getByRole("img", { name: "Index P/E percentiles over 10 years" })).toBeVisible();
  await expect(panel(page).getByRole("img", { name: "Factor index returns per year over 5 years" })).toBeVisible();
  await expect(panel(page).getByText("NIFTY500 Value 50").first()).toBeVisible();
});

test("a stock's side panel: keyboard, Escape, open on the chart, add to the watchlist", async ({ page }) => {
  await serveValue(page, () => ready);
  await openTerminal(page);
  const before = (await chartCell(page).locator(".tx-legend-symbol").textContent())?.trim();
  expect(before).not.toBe("HUHTAMAKI");
  await openValue(page);
  await tab(page, "Plan").click();

  const row = panel(page).locator('tr[data-symbol="HUHTAMAKI"]');
  await row.focus();
  await page.keyboard.press("Enter");
  const drawer = page.getByTestId("value-drawer");
  await expect(drawer).toBeVisible();
  await expect(drawer).toContainText("Huhtamaki");
  await expect(drawer.getByRole("img", { name: "Price over the last year, weekly" })).toBeVisible();
  await expect(drawer.getByRole("link", { name: /on Screener/ })).toHaveAttribute("href", "https://www.screener.in/company/HUHTAMAKI/consolidated/");

  // Escape closes it and gives focus back to the row.
  await page.keyboard.press("Escape");
  await expect(drawer).toHaveCount(0);
  await expect(row).toBeFocused();

  await row.click();
  await drawer.getByRole("button", { name: "Add to watchlist" }).click();
  await expect(drawer.getByRole("button", { name: "In watchlist" })).toBeDisabled();
  await drawer.getByRole("button", { name: "Open on chart" }).click();
  await expect(chartCell(page).locator(".tx-legend-symbol")).toHaveText("HUHTAMAKI");
  await expect(drawer.getByRole("button", { name: "On the chart" })).toBeDisabled();
});

test("the Value panel while the screen builds, then when it's ready", async ({ page }) => {
  let built = false;
  await serveValue(page, () => (built ? ready : { status: "syncing", progress: { done: 420, total: 1416 }, stage: "Reading daily bars" }));
  await openTerminal(page);
  await openValue(page);
  const syncing = page.getByTestId("value-syncing");
  await expect(syncing).toContainText("Building today's value screen");
  await expect(syncing).toContainText("Reading daily bars: 420 of 1,416 (30%)");
  await expect(page.getByTestId("value-status")).toContainText("Building the screen");
  // The feed polls every 2 s while the screen builds.
  built = true;
  await expect(panel(page).getByRole("table", { name: "Model portfolio holdings" })).toBeVisible({ timeout: 10_000 });
});

test("the Value panel without fundamentals, and on an error", async ({ page }) => {
  await serveValue(page, () => ({ status: "unavailable", reason: "The Market Data Hub has no fundamentals (an older hub)." }));
  await openTerminal(page);
  await openValue(page);
  const unavailable = page.getByTestId("value-unavailable");
  await expect(unavailable).toContainText("The value screen needs company fundamentals");
  await expect(unavailable).toContainText("an older hub");
  await expect(unavailable).toContainText("hub data fundamentals import");

  await page.unroute(/\/api\/value(\?|$)/);
  await page.route(/\/api\/value(\?|$)/, (route) => route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: "Engine exploded" }) }));
  await page.reload();
  await expect(page.locator(".tx-root")).toBeVisible();
  await openValue(page);
  await expect(panel(page).getByRole("alert")).toContainText("Engine exploded");
  await expect(panel(page).getByRole("button", { name: "Retry" })).toBeVisible();
});

test("in the Time Machine the Value panel asks for that day", async ({ page }) => {
  const asked: string[] = [];
  await serveValue(page, (route) => {
    asked.push(route.request().url());
    return ready;
  });
  await page.goto("/?asOf=2025-06-15");
  await expect(page.locator(".tx-root")).toBeVisible();
  await openValue(page);
  await expect(page.getByTestId("value-status")).toContainText("Time Machine");
  expect(asked.some((url) => url.includes("asOf=2025-06-15"))).toBe(true);
});

// End to end: no page.route — the panel reads the real /api/value, which runs
// the engine on the stub hub's fundamentals, liquidity and bars (e2e/stub-hub.mjs).
test("the Value panel builds a screen from the hub through the real /api/value", async ({ page }) => {
  await openTerminal(page);
  await openValue(page);
  // The first build of the day syncs, then the plan appears.
  const holdings = panel(page).getByRole("table", { name: "Model portfolio holdings" });
  await expect(holdings.locator("tbody tr[data-symbol]").first()).toBeVisible({ timeout: 60_000 });
  await expect(page.getByTestId("value-status")).toContainText("companies scored");
  await tab(page, "Explore").click();
  const first = panel(page).locator("table tbody tr[data-symbol]").first();
  await expect(first).toBeVisible();
  const symbol = await first.getAttribute("data-symbol");
  await first.click();
  await expect(page.getByTestId("value-drawer")).toContainText(symbol!);
});
