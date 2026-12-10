import { readFileSync } from "node:fs";
import path from "node:path";
import type { Page, Route } from "@playwright/test";
import { chartCell, expect, openDockTab, openTerminal, test } from "./fixtures";

// The Value panel (issue #105) against a real screen: /api/value is answered
// here with src/test/fixtures/valueScreen.json (the 2 Dec 2026 research run),
// so the panel is tested on its own, whatever the server's engine does.

const screen = JSON.parse(readFileSync(path.join(__dirname, "../src/test/fixtures/valueScreen.json"), "utf8"));
const ready = { status: "ready", screen };
// HEROMOTOCO's statements (the research run's seed dump) and month-end P/E (the hub's closes), for the drawer's history.
const company = JSON.parse(readFileSync(path.join(__dirname, "valueCompany.fixture.json"), "utf8"));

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

  // It opens on the Overview.
  await expect(tab(page, "Overview")).toHaveAttribute("aria-selected", "true");
  await expect(page.getByTestId("value-overview")).toBeVisible();

  // Plan: the model portfolio, its tranches and the honest hindsight caption.
  await tab(page, "Plan").click();
  await expect(page.getByTestId("value-status")).toContainText("prices to the close of 2 Dec 2026");
  const holdings = panel(page).getByRole("table", { name: "Model portfolio holdings" });
  await expect(holdings.locator("tbody tr[data-symbol]")).toHaveCount(30);
  await expect(holdings.locator("thead")).toContainText("Buy now");
  await expect(holdings.locator("thead")).toContainText("Feb 2027");
  await expect(holdings.locator("thead")).toContainText("May 2027");
  const timeline = panel(page).getByRole("list", { name: "Entry plan timeline" });
  await expect(timeline.locator("li").nth(1)).toContainText("After Q3 FY27 results");
  await expect(timeline.locator("li").nth(1)).toContainText("15 Feb 2027");
  await expect(timeline.locator("li").nth(2)).toContainText("After Q4 FY27 results");
  await expect(timeline.locator("li").nth(2)).toContainText("31 May 2027");
  await panel(page).getByRole("region", { name: "Basket history" }).getByText("Details", { exact: true }).click();
  await expect(panel(page).getByText(/beat NIFTY 500 over 3 years \(\+47% vs \+39%\) but fell harder/)).toBeVisible();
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
  await expect(count).toContainText(`of ${screen.rows.length} scored companies`);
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
  // The model portfolio's first mid & small cap (JAMNAAUTO in the fixture: not in the default F&O watchlist), from the Plan's holdings table.
  const holding = screen.profiles.find((p: { id: string }) => p.id === "balanced").holdings.find((h: { bucket: string }) => h.bucket === "small").symbol as string;
  const name = screen.rows.find((r: { symbol: string }) => r.symbol === holding).name as string;
  expect(before).not.toBe(holding);
  await openValue(page);
  await tab(page, "Plan").click();

  const row = panel(page).getByRole("table", { name: "Model portfolio holdings" }).locator(`tr[data-symbol="${holding}"]`);
  await row.focus();
  await page.keyboard.press("Enter");
  const drawer = page.getByTestId("value-drawer");
  await expect(drawer).toBeVisible();
  await expect(drawer).toContainText(name);
  await expect(drawer.getByRole("img", { name: "Price over the last year, weekly" })).toBeVisible();
  await expect(drawer.getByRole("link", { name: /on Screener/ })).toHaveAttribute("href", `https://www.screener.in/company/${encodeURIComponent(holding)}/consolidated/`);

  // Escape closes it and gives focus back to the row.
  await page.keyboard.press("Escape");
  await expect(drawer).toHaveCount(0);
  await expect(row).toBeFocused();

  await row.click();
  await drawer.getByRole("button", { name: "Add to watchlist" }).click();
  await expect(drawer.getByRole("button", { name: "In watchlist" })).toBeDisabled();
  await drawer.getByRole("button", { name: "Open on chart" }).click();
  await expect(chartCell(page).locator(".tx-legend-symbol")).toHaveText(holding);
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
  await expect(page.getByTestId("value-overview")).toBeVisible({ timeout: 10_000 });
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
  // The first build of the day syncs, then the overview appears.
  await expect(page.getByTestId("value-overview")).toBeVisible({ timeout: 60_000 });
  await expect(page.getByTestId("value-status")).toContainText("scored");
  await tab(page, "Plan").click();
  const holdings = panel(page).getByRole("table", { name: "Model portfolio holdings" });
  await expect(holdings.locator("tbody tr[data-symbol]").first()).toBeVisible();
  await tab(page, "Explore").click();
  const first = panel(page).locator("table tbody tr[data-symbol]").first();
  await expect(first).toBeVisible();
  const symbol = await first.getAttribute("data-symbol");
  await first.click();
  await expect(page.getByTestId("value-drawer")).toContainText(symbol!);
});

// ------------------------------------------------------------------ round 2: overview, map, themes, history, compare, orders

async function serveCompany(page: Page, answer: (symbol: string) => { status: number; body: unknown }) {
  await page.route(/\/api\/value\/company/, async (route) => {
    const symbol = new URL(route.request().url()).searchParams.get("symbol") ?? "";
    const { status, body } = answer(symbol);
    await route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
  });
}

test("the Overview: best ideas, market temperature and shortlists lead into the panel", async ({ page }) => {
  await serveValue(page, () => ready);
  await openTerminal(page);
  await openValue(page);
  const overview = page.getByTestId("value-overview");
  const ideas = overview.locator(".tx-val-idea");
  await expect(ideas).toHaveCount(6);
  // Best first, every idea passes the red flags.
  const symbols = await ideas.evaluateAll((cards) => cards.map((card) => card.getAttribute("data-symbol")!));
  const rows = new Map(screen.rows.map((row: { symbol: string }) => [row.symbol, row]));
  const totals = symbols.map((symbol) => (rows.get(symbol) as { scores: { total: number } }).scores.total);
  expect(totals).toEqual([...totals].sort((a, b) => b - a));
  expect(symbols.every((symbol) => (rows.get(symbol) as { passes: boolean }).passes)).toBe(true);
  // Metric pills replace the long thesis; each card retains its data.
  const first = rows.get(symbols[0]) as { roce3y: number; pe: number };
  await expect(ideas.first()).toContainText(`ROCE ${(first.roce3y * 100).toFixed(0)}%`);
  await expect(ideas.first()).toContainText(`P/E ${first.pe.toFixed(1)}`);
  await expect(ideas.first()).toContainText("1y");
  await expect(overview).toContainText("Nifty 50");
  await expect(overview.getByRole("img", { name: /Nifty 50: P\/E at the/ })).toBeVisible();

  await ideas.first().click();
  await expect(page.getByTestId("value-drawer")).toContainText(symbols[0]);
  await page.keyboard.press("Escape");

  // A shortlist's heading opens that list.
  await overview.getByRole("button", { name: /^Banks & financials/ }).click();
  await expect(tab(page, "Shortlists")).toHaveAttribute("aria-selected", "true");
  await expect(panel(page).getByRole("group", { name: "Shortlist" }).getByRole("button", { name: /Banks & financials/ })).toHaveAttribute("aria-pressed", "true");
});

test("the tabs follow the keyboard, and ↑/↓ in a table move the open drawer along", async ({ page }) => {
  await serveValue(page, () => ready);
  await serveCompany(page, () => ({ status: 200, body: { status: "unavailable", reason: "not in the test" } }));
  await openTerminal(page);
  await openValue(page);
  await tab(page, "Overview").focus();
  await page.keyboard.press("ArrowRight");
  await expect(tab(page, "Plan")).toBeFocused();
  await expect(tab(page, "Plan")).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("End");
  await expect(tab(page, "Compare")).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("ArrowRight");
  await expect(tab(page, "Overview")).toHaveAttribute("aria-selected", "true");

  await tab(page, "Explore").click();
  const rows = panel(page).getByRole("table", { name: "Every scored company" }).locator("tbody tr[data-symbol]");
  const [a, b] = [await rows.nth(0).getAttribute("data-symbol"), await rows.nth(1).getAttribute("data-symbol")];
  await rows.nth(0).click();
  const drawer = page.getByTestId("value-drawer");
  await expect(drawer.locator(".tx-val-dsym")).toContainText(a!);
  await rows.nth(0).focus();
  await page.keyboard.press("ArrowDown");
  await expect(rows.nth(1)).toBeFocused();
  await expect(drawer.locator(".tx-val-dsym")).toContainText(b!);
});

test("the value map: hover shows a company, click opens it; sectors lead to Explore", async ({ page }) => {
  await serveValue(page, () => ready);
  await openTerminal(page);
  await openValue(page);
  await tab(page, "Map").click();
  const map = panel(page).getByRole("img", { name: /Value score against quality score/ });
  await expect(map).toBeVisible();
  const scored = screen.rows.filter((row: { scores: { value: number | null; quality: number | null } }) => row.scores.value !== null && row.scores.quality !== null);
  await expect(map.locator("circle.tx-val-bubble")).toHaveCount(scored.length);

  // The smallest bubble is drawn last, on top: hover its centre.
  const target = map.locator("circle.tx-val-bubble").last();
  const symbol = await target.getAttribute("data-symbol");
  const box = (await target.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  const tip = panel(page).locator(".tx-val-map .tx-val-tip");
  await expect(tip).toContainText(symbol!);
  await expect(tip).toContainText("Quality score");
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await expect(page.getByTestId("value-drawer").locator(".tx-val-dsym")).toContainText(symbol!);
  await page.keyboard.press("Escape");

  // The filter chips thin the map.
  await panel(page).getByRole("button", { name: "Pass the red flags" }).click();
  await expect(map.locator("circle.tx-val-bubble")).toHaveCount(scored.filter((row: { passes: boolean }) => row.passes).length);

  // Keyboard: arrows step through the companies (best score first), Enter opens one.
  await map.focus();
  await page.keyboard.press("ArrowRight");
  await expect(tip).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("value-drawer")).toBeVisible();
  await page.keyboard.press("Escape");

  // A sector row opens Explore on that sector.
  const sector = panel(page).getByRole("table", { name: "Sector medians" }).locator("tbody tr").first();
  const name = await sector.getAttribute("data-sector");
  await sector.click();
  await expect(tab(page, "Explore")).toHaveAttribute("aria-selected", "true");
  await expect(panel(page).getByLabel("Sector")).toHaveValue(name!);
});

test("a theme card opens Explore filtered to the theme", async ({ page }) => {
  await serveValue(page, () => ready);
  await openTerminal(page);
  await openValue(page);
  await tab(page, "Themes").click();
  const theme = screen.themes.find((t: { id: string }) => t.id === "defence") ?? screen.themes[0];
  const card = panel(page).locator(`[data-theme-id="${theme.id}"]`);
  await expect(card).toContainText(theme.label);
  await expect(card.getByRole("img", { name: /percentile of 10 years/ })).toBeVisible();
  await card.getByRole("button", { name: /in Explore/ }).click();
  await expect(tab(page, "Explore")).toHaveAttribute("aria-selected", "true");
  await expect(panel(page).getByLabel("Theme")).toHaveValue(theme.id);
  await expect(panel(page).locator(".tx-val-count")).toContainText(`in ${theme.label}`);
  const shown = await panel(page).getByRole("table", { name: "Every scored company" }).locator("tbody tr[data-symbol]").evaluateAll((rows) => rows.map((row) => row.getAttribute("data-symbol")));
  expect(shown.length).toBe(theme.symbols.length);
  expect(shown.every((symbol) => theme.symbols.includes(symbol))).toBe(true);
});

test("the drawer: thesis, risks, peers and five years of statements from /api/value/company", async ({ page }) => {
  await serveValue(page, () => ready);
  const asked: string[] = [];
  await serveCompany(page, (symbol) => {
    asked.push(symbol);
    return symbol === "HEROMOTOCO" ? { status: 200, body: { status: "ready", company } } : { status: 500, body: { error: "Hub timed out" } };
  });
  await openTerminal(page);
  await openValue(page);
  await tab(page, "Explore").click();
  await panel(page).getByLabel("Search stocks").fill("HEROMOTOCO");
  await panel(page).locator('tr[data-symbol="HEROMOTOCO"]').click();
  const drawer = page.getByTestId("value-drawer");
  const row = screen.rows.find((r: { symbol: string }) => r.symbol === "HEROMOTOCO");
  await expect(drawer.locator(".tx-val-thesis")).toContainText(row.thesis[0]);
  await expect(drawer.locator(".tx-val-thesis")).toContainText(row.risks[0]);
  const history = drawer.getByTestId("value-history");
  await expect(history.getByRole("img", { name: "Revenue by fiscal year" })).toBeVisible();
  await expect(history.getByRole("img", { name: "Net profit by fiscal year" })).toBeVisible();
  await expect(history.getByRole("img", { name: "Return on capital employed by fiscal year" })).toBeVisible();
  await expect(history.getByRole("img", { name: /Point-in-time P\/E by month/ })).toBeVisible();
  await expect(history).toContainText("FY26");
  await expect(history).toContainText("median");
  expect(asked).toEqual(["HEROMOTOCO"]);

  // Peers: a scored one switches the drawer; one outside the screen can't be opened. Its history fails: the error says so, with Retry.
  const peers = drawer.getByRole("table", { name: "HEROMOTOCO's peers" });
  const scoredPeer = row.peers.find((symbol: string) => screen.rows.some((r: { symbol: string }) => r.symbol === symbol));
  const missingPeer = row.peers.find((symbol: string) => !screen.rows.some((r: { symbol: string }) => r.symbol === symbol));
  if (missingPeer) await expect(peers.locator("tr", { hasText: missingPeer })).toContainText("not in this screen");
  await peers.locator(`tr[data-symbol="${scoredPeer}"]`).click();
  await expect(drawer.locator(".tx-val-dsym")).toContainText(scoredPeer);
  await expect(drawer.getByTestId("value-history-error")).toContainText("Hub timed out");
  await expect(drawer.getByRole("button", { name: "Retry" })).toBeVisible();
});

test("compare: pin stocks from the drawer and see them side by side", async ({ page }) => {
  await serveValue(page, () => ready);
  await serveCompany(page, () => ({ status: 200, body: { status: "unavailable", reason: "not in the test" } }));
  await openTerminal(page);
  await openValue(page);
  await tab(page, "Compare").click();
  await expect(page.getByTestId("value-compare-empty")).toBeVisible();

  await tab(page, "Explore").click();
  const rows = panel(page).getByRole("table", { name: "Every scored company" }).locator("tbody tr[data-symbol]");
  const picked: string[] = [];
  for (const i of [0, 1]) {
    picked.push((await rows.nth(i).getAttribute("data-symbol"))!);
    await rows.nth(i).click();
    await page.getByTestId("value-drawer").getByRole("button", { name: "Compare" }).click();
    await expect(page.getByTestId("value-drawer").getByRole("button", { name: "Pinned" })).toHaveAttribute("aria-pressed", "true");
  }
  await page.keyboard.press("Escape");
  await expect(tab(page, "Compare")).toContainText("2");
  await tab(page, "Compare").click();
  const table = panel(page).getByRole("table", { name: "Compare pinned stocks" });
  for (const symbol of picked) await expect(table.locator(`th[data-symbol="${symbol}"]`)).toBeVisible();
  await expect(table.getByRole("rowheader", { name: "P/E", exact: true })).toBeVisible();
  // Add one by symbol, then unpin.
  await panel(page).getByLabel("Add a stock to compare").fill("TCS");
  await panel(page).getByRole("button", { name: "Add" }).click();
  await expect(table.locator('th[data-symbol="TCS"]')).toBeVisible();
  await table.getByRole("button", { name: `Unpin ${picked[0]}` }).click();
  await expect(table.locator(`th[data-symbol="${picked[0]}"]`)).toHaveCount(0);
});

test("the plan copies the buy-now orders and downloads the holdings as CSV", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await serveValue(page, () => ready);
  await openTerminal(page);
  await openValue(page);
  await tab(page, "Plan").click();
  await panel(page).getByRole("button", { name: "Copy buy-now orders" }).click();
  await expect(page.getByTestId("value-copy-status")).toContainText("Copied Tranche 1 (buy now)");
  const text = await page.evaluate(() => navigator.clipboard.readText());
  const lines = text.split("\n");
  expect(lines[0]).toMatch(/^Tranche 1 \(buy now\): \d+ orders, ₹[\d,]+ at the 2026-12-02 closes$/);
  expect(lines.filter((line) => /^BUY [A-Z0-9&-]+ \d+ @ ≈[\d,.]+ CNC$/.test(line)).length).toBe(Number(lines[0].match(/: (\d+) orders/)![1]));

  const [download] = await Promise.all([page.waitForEvent("download"), panel(page).getByRole("button", { name: "Download CSV" }).click()]);
  expect(download.suggestedFilename()).toBe("tradex-value-plan-balanced-2026-12-02.csv");
  const csv = readFileSync((await download.path())!, "utf8").trim().split("\n");
  expect(csv[0]).toMatch(/^symbol,name,bucket,sector,weight,target_inr,price,tranche_1_2026-12-02,/);
  expect(csv).toHaveLength(31);
});

test("when the browser refuses the clipboard, the orders are shown to copy by hand", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", { value: { writeText: () => Promise.reject(new Error("denied")) }, configurable: true });
  });
  await serveValue(page, () => ready);
  await openTerminal(page);
  await openValue(page);
  await tab(page, "Plan").click();
  await panel(page).getByRole("button", { name: "Copy tranche 2 orders" }).click();
  const fallback = page.getByTestId("value-copy-fallback");
  await expect(fallback).toContainText("didn't allow copying");
  await expect(fallback.getByRole("textbox")).toHaveValue(/^Tranche 2 \(after Q3 FY27 results\)/);
});

test("Explore never scrolls sideways with the drawer open, from a narrow window to a wide one", async ({ page }) => {
  await serveValue(page, () => ready);
  await serveCompany(page, () => ({ status: 200, body: { status: "unavailable", reason: "not in the test" } }));
  await openTerminal(page);
  await openValue(page);
  const maximize = panel(page).getByTitle(/Maximize panel/);
  if (await maximize.count()) await maximize.click();
  await tab(page, "Explore").click();
  await panel(page).locator("tbody tr[data-symbol]").first().click();
  const overflow = () =>
    panel(page)
      .getByRole("table", { name: "Every scored company" })
      .locator("..")
      .evaluate((el) => el.scrollWidth - el.clientWidth);
  for (const width of [1000, 1280, 1440, 1920]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(page.getByTestId("value-drawer")).toBeVisible();
    expect(await overflow(), `sideways scroll at ${width}px with the drawer`).toBeLessThanOrEqual(1);
  }
  await page.keyboard.press("Escape");
  for (const width of [1920, 1440, 1280, 1000]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(page.getByTestId("value-drawer")).toHaveCount(0);
    expect(await overflow(), `sideways scroll at ${width}px`).toBeLessThanOrEqual(1);
  }
});
