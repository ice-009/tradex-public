import { chartCell, chartOverlays, expect, openDockTab, openSymbol, openTerminal, pickInterval, test } from "./fixtures";

// The terminal's main flows against the stub hub: if one of these breaks, CI fails.

test.beforeEach(async ({ page }) => {
  await openTerminal(page);
});

test("the hub is connected and the chart shows its data", async ({ page }) => {
  await expect(page.locator(".tx-hub-banner"), "no 'Connect a Market Data Hub' banner").toHaveCount(0);
  const status = await page.request.get("/api/broker/status");
  expect(status.ok()).toBe(true);
  expect(JSON.stringify(await status.json())).toContain("0.0.0-e2e-stub");
});

test("open a chart: symbol search, interval, legend", async ({ page }) => {
  const chart = page.waitForResponse((response) => response.url().includes("/api/chart") && response.url().includes("RELIANCE"));
  await openSymbol(page, "RELIANCE");
  const body = await (await chart).json();
  expect(body.source, "candles from the hub").toBe("broker");
  expect(body.priceSeries.length).toBeGreaterThan(100);

  await pickInterval(page, "D");
  const cell = chartCell(page);
  await expect(cell.locator(".tx-legend-dim")).toContainText("· D ·");
  // The stub's last daily bar for RELIANCE is in the legend.
  await expect(cell.locator(".tx-legend-ohlc")).toContainText("O");
  // The canvas really drew something (not a blank plot).
  const inked = await cell.locator("canvas").first().evaluate((canvas: HTMLCanvasElement) => {
    const ctx = canvas.getContext("2d")!;
    const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const colours = new Set<number>();
    for (let i = 0; i < data.length; i += 4 * 97) colours.add((data[i] << 16) | (data[i + 1] << 8) | data[i + 2]);
    return colours.size;
  });
  expect(inked).toBeGreaterThan(10);
});

test("run a screen: the screener lists ideas and opens one on the chart", async ({ page }) => {
  await openDockTab(page, "Setups");
  const rows = page.getByRole("table", { name: "Trade ideas" }).locator("tbody tr");
  await expect(rows.first()).toBeVisible();
  expect(await rows.count()).toBeGreaterThan(3);

  // Narrow to one horizon, then open the first idea.
  const swing = page.getByRole("tab", { name: /^Swing/ });
  await swing.click();
  await expect(swing).toHaveAttribute("aria-selected", "true");
  await expect(rows.first()).toBeVisible();
  const symbol = (await rows.first().locator(".tx-scr-symbol").textContent())!.trim();
  await rows.first().click();
  await expect(chartCell(page).locator(".tx-legend-symbol")).toHaveText(symbol);
  // The plan's switch in the chart's Overlays menu (#160) is on and counts the stock's setups.
  const plan = (await chartOverlays(page)).getByTestId("plan-toggle");
  await expect(plan).toHaveAttribute("aria-checked", "true");
  await expect(plan.locator(".tx-overlays-count")).toHaveText(/^[1-9]\d*$/);
});

test("run a backtest", async ({ page }) => {
  await openDockTab(page, "Backtest");
  const run = page.getByRole("button", { name: /^Run backtest/ });
  await expect(run).toBeEnabled();
  await run.click();
  const results = page.locator(".tx-bt-results");
  await expect(results).toBeVisible({ timeout: 60_000 });
  await expect(results.locator(".tx-bt-kpis")).toContainText("Total return");
  await expect(results.locator(".tx-bt-kpis")).toContainText("Trades");
  await expect(results.getByRole("heading", { name: "By strategy" })).toBeVisible();
});

test("test a signal in the Signal Lab (#22)", async ({ page }) => {
  await openDockTab(page, "Lab");
  const run = page.getByRole("button", { name: /^Run signal test/ });
  await expect(run).toBeEnabled();
  await page.getByLabel("Signal", { exact: true }).selectOption("reversal-1m");
  await run.click();
  const results = page.locator(".tx-lab-results");
  await expect(results).toBeVisible({ timeout: 90_000 });
  await expect(results.getByRole("heading", { name: /Long–short spread/ })).toBeVisible();
  await expect(results.getByRole("heading", { name: /Decay/ })).toBeVisible();
  await expect(results.getByRole("heading", { name: /Turnover/ })).toBeVisible();
  await expect(results.locator(".tx-stamp")).toContainText("Stamp");
  await expect(results.getByRole("link", { name: /Open report card/ })).toHaveAttribute("href", /^\/lab\/reversal-1m\?variant=/);
});

test("open a signal's report card (#23)", async ({ page }) => {
  await page.goto("/lab");
  const row = page.locator("tr", { has: page.getByRole("link", { name: "1-month reversal", exact: true }) });
  await expect(row).toBeVisible();
  await row.getByRole("link", { name: "1-month reversal", exact: true }).click();
  await expect(page).toHaveURL(/\/lab\/reversal-1m/);
  // Stored by the Lab test above; run here when this test runs alone.
  const runNow = page.getByRole("button", { name: "Run it now" });
  const verdict = page.locator(".tx-card-verdict");
  await expect(runNow.or(verdict)).toBeVisible();
  if (await runNow.isVisible()) await runNow.click();
  await expect(verdict).toBeVisible({ timeout: 90_000 });
  await expect(verdict.locator(".tx-card-badge")).toHaveText(/Works|No edge|Too little data/);
  await expect(page.getByRole("heading", { name: /Equity curve of the long–short spread/ })).toBeVisible();
  await expect(page.getByRole("img", { name: /Cumulative net spread at \d+ sessions/ }).or(page.getByText(/Too few non-overlapping/))).toBeVisible();
  await expect(page.getByRole("img", { name: /Net spread by horizon/ })).toBeVisible();
  await expect(page.getByRole("heading", { name: /By market regime/ })).toBeVisible();
  await expect(page.locator(".tx-stamp")).toContainText("Stamp");
  await expect(page.locator(".tx-trials")).toBeVisible();
  await page.getByRole("group", { name: "Horizon" }).getByRole("button", { name: "1d", exact: true }).click();
  await expect(verdict).toContainText("at 1 session");
  await page.getByRole("link", { name: "Report cards" }).click();
  await expect(page.locator("tr", { has: page.getByRole("link", { name: "1-month reversal", exact: true }) }).locator(".tx-card-badge")).toBeVisible();
});

test("open the plan", async ({ page }) => {
  await openDockTab(page, "Today");
  const plan = page.locator(".tx-plan-section").first();
  await expect(plan).toContainText("Today's plan");
  await expect(plan).toContainText(/slots free/);
  // The evidence (every screen replayed over the stored history) is computed, and the plan lists ideas.
  await expect(plan.locator(".tx-plan-ideas li").first()).toBeVisible({ timeout: 60_000 });
  await expect(plan).not.toContainText("couldn't be computed");
  await expect(page.getByText("How setups are picked")).toBeVisible();
  // Exposure, the sealed plan and the graded record live in one "Record & risk" disclosure (#147), closed by default.
  await page.getByText("Record & risk").click();
  // The sealed plan (#33): its section reads the ledger (the job is off in these runs and says so; serve-app seeds
  // nine seals on the stub's bars, e2e/seed-ledger.ts), and the chain verifies.
  const sealed = page.locator(".tx-ledger");
  await expect(sealed).toContainText("Sealed plan");
  await expect(sealed).toContainText("Sealing is switched off");
  await sealed.getByRole("button", { name: "Verify the chain" }).click();
  await expect(sealed.locator(".tx-ledger-verify")).toContainText("All 9 seals verify end to end");
  // The graded plan (#34): every seeded idea settled on the stub's bars, and each setup judged — too few to say yet.
  const graded = page.locator(".tx-grades");
  await expect(graded).toContainText("Graded");
  await expect(graded.getByRole("img", { name: /^\d+ of 16 sealed ideas closed$/ })).toBeVisible({ timeout: 60_000 });
  await expect(graded).toContainText(/since \d+ \w+/);
  await expect(graded).toContainText("too few to judge");
  await expect(graded.locator(".tx-stat", { hasText: "Default book" })).toContainText(/\d+ trades?/);
  await expect(graded.locator(".tx-stat", { hasText: "Slippage vs plan" })).toContainText(/[+−]\d\.\d\dR.*close seals/);
  await expect(graded.locator(".tx-grades-setups tr", { hasText: "Pullback to 25 EMA in uptrend" })).toContainText(/Too few|No backtest to compare/);
  await graded.getByRole("button", { name: /Graded ideas/ }).click();
  await expect(graded.locator(".tx-grades-ideas tbody tr").first()).toBeVisible();
  await expect(graded.locator(".tx-grades-ideas")).toContainText(/target|stop|time exit/);
  // The same through the API: the default book and no demotions on so few trades.
  const grades = await (await page.request.get("/api/plan/grades")).json();
  expect(grades.status).toBe("ready");
  expect(grades.seals).toBe(9);
  expect(grades.summary.ideas).toBe(16);
  expect(grades.demoted).toEqual({});
  // Every idea carries its receipt (#29): the tested period and expectancy, and a link to its screen's report card.
  // Since #147 it sits behind the idea's ⓘ ("Evidence for …").
  const first = plan.locator(".tx-plan-ideas li").first();
  const receipt = first.locator(".tx-receipt");
  await expect(receipt).toContainText(/R\/trade/);
  await first.getByRole("button", { name: /^Evidence for / }).click();
  await expect(receipt.getByRole("link", { name: /^Report card: / })).toHaveAttribute("href", /^\/lab\/screen%3A/);
  await page.keyboard.press("Escape");

  // Capital too small for any lot: no ideas, and the plan says what would fit the closest one.
  await page.getByTitle("Capital, risk per trade, most open trades").click();
  const capital = page.locator(".tx-plan-settings input").first();
  await capital.fill("10000");
  await expect(plan.locator(".tx-plan-toobig")).toContainText(/Closest: one lot of \S+ risks ₹[\d,]+ — needs ≥ ₹[\d.]+(L|Cr) capital at 1% risk/);
  await expect(plan.locator(".tx-plan-ideas")).toHaveCount(0);
  await expect(plan.locator(".tx-plan-leftout")).toBeVisible();
  await expect(plan.getByRole("button", { name: "Sizing settings" })).toBeVisible();
  await capital.fill("500000");
  await expect(plan.locator(".tx-plan-ideas li").first()).toBeVisible();
});

test("see the plan's exposure, and size it by correlation (#40)", async ({ page }) => {
  await openDockTab(page, "Today");
  const ideas = page.locator(".tx-plan-section").first().locator(".tx-plan-ideas li");
  await expect(ideas.first()).toBeVisible({ timeout: 60_000 });
  await page.getByText("Record & risk").click();
  const exposure = page.locator(".tx-exposure");
  await expect(exposure).toContainText("Exposure");
  // Every planned idea is a row; the risk model is built from the stored daily returns.
  await expect(exposure.locator(".tx-exposure-table tbody tr")).toHaveCount(await ideas.count());
  await expect(exposure.locator(".tx-exposure-totals")).toContainText(/Correlated₹[\d,]+ · [\d.]+R/);
  await expect(exposure).toContainText(/Correlations of daily returns over 120 sessions/);
  // What-if: untick the first idea and the gross risk at the stops drops.
  const atStops = exposure.locator(".tx-exposure-totals .tx-stat-value").nth(1);
  const before = await atStops.textContent();
  await exposure.locator(".tx-exposure-table input[type=checkbox]").first().uncheck();
  await expect(atStops).not.toHaveText(before ?? "");
  await exposure.locator(".tx-exposure-table input[type=checkbox]").first().check();

  // Correlation sizing is off by default. On, it only touches ideas linked to each other: the stub's
  // stocks move independently (no shared industry among the ideas, ρ ≈ 0), so even a 1× budget leaves the plan alone.
  // (The cuts themselves are unit-tested: src/core/risk/sizing.test.ts, src/core/plan/builder.test.ts.)
  const sizes = await ideas.locator(".tx-trade-size").allTextContents();
  await page.getByTitle("Capital, risk per trade, most open trades").click();
  const settings = page.locator(".tx-plan-settings");
  const toggle = settings.getByLabel("Correlation sizing");
  await expect(toggle).not.toBeChecked();
  await expect(settings.getByLabel("Cluster budget ×")).toBeDisabled();
  await toggle.check();
  await settings.getByLabel("Cluster budget ×").fill("1");
  await expect(exposure).toContainText("Sizing holds each cluster to 1× the risk per trade");
  expect(await ideas.locator(".tx-trade-size").allTextContents()).toEqual(sizes);
  await toggle.uncheck();
  await expect(exposure).toContainText("Correlation-aware sizing is off");
});

test("scroll a daily chart back past the stored 5 years: older bars load, a renamed stock's history joined (#18, #16)", async ({ page }) => {
  await openSymbol(page, "INFY");
  await pickInterval(page, "D");
  const canvas = chartCell(page).locator("canvas").first();
  await canvas.hover();
  // Zoom all the way out: the whole 5 years fit, the left edge is in view, and the chart asks for the bars before it.
  const older = page.waitForResponse((response) => response.url().includes("/api/chart") && response.url().includes("INFY") && response.url().includes("from="));
  for (let i = 0; i < 12; i += 1) await page.keyboard.press("Shift+ArrowDown");
  const body = await (await older).json();
  expect(body.source).toBe("broker");
  // Ten years before the first stored bar, through 2011 when INFOSYSTCH became INFY: one series, no break.
  expect(body.priceSeries.length).toBeGreaterThan(2000);
  const days: number[] = body.priceSeries.map((point: { date: string }) => Date.parse(point.date));
  const gaps = days.slice(1).filter((day, i) => day - days[i] > 5 * 86_400_000);
  expect(gaps, "no stretch of missing sessions").toEqual([]);
  expect(body.hasOlder, "and more before that, back to 1994").toBe(true);
});
