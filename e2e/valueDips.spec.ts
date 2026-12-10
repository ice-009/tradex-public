import { readFileSync } from "node:fs";
import path from "node:path";
import type { Page } from "@playwright/test";
import { chartCell, chartOverlays, expect, openDockTab, openTerminal, test } from "./fixtures";

// The Value panel's Dip finder (issue #113) against the real screen fixture
// (src/test/fixtures/valueScreen.json: the full market on 2 Dec 2026, trimmed,
// with every dip-list member). /api/value is answered here, so the panel is
// tested on its own.

type Row = { symbol: string; name: string; lists: string[]; dip: { state: string; supports: unknown[] } | null };
const screen = JSON.parse(readFileSync(path.join(__dirname, "../src/test/fixtures/valueScreen.json"), "utf8")) as { rows: Row[] };
const listed = screen.rows.filter((row) => row.lists.includes("dip"));
const turning = listed.find((row) => row.dip?.state === "turning")!;

async function openDips(page: Page) {
  await page.route(/\/api\/value(\?|$)/, (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ status: "ready", screen }) }));
  await openTerminal(page);
  await openDockTab(page, "Value");
  await page.getByTestId("value-panel").getByRole("tab", { name: "Dips" }).click();
  await expect(page.getByTestId("value-dips")).toBeVisible();
}

test("the Dips tab: the evidence first, then the dip list by state, broken supports and knives collapsed", async ({ page }) => {
  expect(turning, "the fixture has a turning dip on the list").toBeTruthy();
  await openDips(page);
  const dips = page.getByTestId("value-dips");

  const evidence = page.getByTestId("dip-evidence");
  await expect(evidence).not.toHaveAttribute("open", "");
  await evidence.locator("summary").click();
  await expect(evidence).toHaveAttribute("open", "");
  await expect(evidence).toContainText("no price-only dip rule beat picking stocks at random");
  await expect(evidence.getByRole("link", { name: /docs\/research\/dips\.md/ })).toHaveAttribute("href", /docs\/research\/dips\.md$/);
  await evidence.locator("summary").click();
  await expect(evidence).not.toHaveAttribute("open", "");

  // The top two groups are exactly the engine's dip list.
  const best = dips.locator('[data-state="turning"]');
  const atSupport = dips.locator('[data-state="at_support"]');
  await expect(best.getByRole("heading")).toContainText("Turning up at support");
  await expect(best.locator(`article[data-symbol="${turning.symbol}"]`)).toBeVisible();
  const cards = dips.locator('[data-state="turning"] article, [data-state="at_support"] article');
  await expect(cards).toHaveCount(listed.length);
  // At-support rows off the list are counted and lead to Explore, not mixed in.
  await expect(atSupport).toContainText(/more are at support but not on the Dip list/);

  // A card: off the high, days in the dip, the ladder, the nearest support, the note.
  const card = best.locator(`article[data-symbol="${turning.symbol}"]`);
  await expect(card).toContainText("Off high");
  await expect(card).toContainText("Sessions");
  await expect(card.getByRole("img", { name: /Support ladder: Price ₹/ })).toBeVisible();
  await expect(card).toContainText("Nearest support");
  await expect(card).toContainText("Turned up");

  // Awareness groups start collapsed.
  for (const state of ["broken", "knife"]) {
    const group = dips.locator(`details[data-state="${state}"]`);
    await expect(group).not.toHaveAttribute("open", "");
    await group.locator("summary").click();
    await expect(group).toHaveAttribute("open", "");
    await expect(group.locator("article").first()).toBeVisible();
  }

  // Compare and watchlist from the card.
  await card.getByRole("button", { name: "Compare" }).click();
  await expect(card.getByRole("button", { name: "Pinned" })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByTestId("value-panel").getByRole("tab", { name: /Compare/ })).toContainText("1");
});

test("Open on chart from a dip card draws its supports; the toggle hides them; another symbol clears them", async ({ page }) => {
  await openDips(page);
  const card = page.getByTestId("value-dips").locator(`article[data-symbol="${turning.symbol}"]`);
  await card.getByRole("button", { name: "Open on chart" }).click();
  await expect(chartCell(page).locator(".tx-legend-symbol")).toHaveText(turning.symbol);

  // The switch is in the chart's Overlays menu (#160).
  const toggle = (await chartOverlays(page)).getByTestId("chart-supports");
  await expect(toggle).toHaveAttribute("data-lines", String(turning.dip!.supports.length));
  await expect(toggle).toHaveAttribute("aria-checked", "true");
  await expect(toggle).toHaveAttribute("title", /200-day|50-day|Swing low|Old breakout/);
  await toggle.click();
  await expect(toggle).toHaveAttribute("data-lines", "0");
  await expect(toggle).toHaveAttribute("aria-checked", "false");
  await toggle.click();
  await expect(toggle).toHaveAttribute("data-lines", String(turning.dip!.supports.length));
  await page.keyboard.press("Escape");

  // The drawer shows the same dip, and its button knows the supports are on the chart.
  await card.getByRole("button", { name: turning.symbol }).click();
  const drawer = page.getByTestId("value-drawer");
  const section = drawer.getByTestId("drawer-dip");
  await expect(section).toContainText("Turning up");
  await expect(section.getByRole("table", { name: `${turning.symbol}'s support levels` }).locator("tr")).toHaveCount(turning.dip!.supports.length);
  await expect(drawer.getByRole("button", { name: "On the chart" })).toBeDisabled();

  // Another symbol through symbol search (the dock is open, so the chart's legend is cramped: wait for the symbol only).
  await page.locator(".tx-symbol-btn").click();
  await page.getByPlaceholder("Symbol or company, e.g. RELIANCE, Nifty Bank").fill("RELIANCE");
  await page.locator(".tx-search-row", { has: page.locator(".tx-search-symbol", { hasText: /^RELIANCE$/ }) }).first().click();
  await expect(chartCell(page).locator(".tx-legend-symbol")).toHaveText("RELIANCE");
  await expect((await chartOverlays(page)).getByTestId("chart-supports")).toHaveCount(0);
  await page.keyboard.press("Escape");
  // Back to the stock: the supports were forgotten; the drawer can draw them again
  // (a click on the chart's menu closed the drawer: open it from the card again).
  await card.getByRole("button", { name: turning.symbol }).click();
  await drawer.getByRole("button", { name: "Open on chart" }).click();
  await expect(chartCell(page).locator(".tx-legend-symbol")).toHaveText(turning.symbol);
  await expect((await chartOverlays(page)).getByTestId("chart-supports")).toHaveAttribute("data-lines", String(turning.dip!.supports.length));
});

test("Explore filters by dip state and shows the distance to support", async ({ page }) => {
  await openDips(page);
  const panel = page.getByTestId("value-panel");
  await panel.getByRole("tab", { name: "Explore" }).click();
  const table = panel.getByRole("table", { name: "Every scored company" });
  await panel.getByLabel("Hide red-flagged").uncheck();
  await panel.getByLabel("Dip state").selectOption("turning");
  const expected = screen.rows.filter((row) => row.dip?.state === "turning").length;
  await expect(table.locator("tbody tr[data-symbol]")).toHaveCount(expected);
  await expect(panel.locator(".tx-val-count")).toContainText(`${expected} of ${screen.rows.length}`);
  await expect(table.getByRole("columnheader", { name: "Support" })).toBeVisible();
  // Rows off the dip list are marked as such.
  const off = screen.rows.filter((row) => row.dip?.state === "turning" && !row.lists.includes("dip"));
  await expect(table.getByText("not on the list")).toHaveCount(off.length);
  await expect(table.locator(`tr[data-symbol="${turning.symbol}"]`)).not.toContainText("not on the list");

  // From the Dips tab, "See them in Explore" presets the filter.
  await panel.getByLabel("Dip state").selectOption("");
  await panel.getByRole("tab", { name: "Dips" }).click();
  await page.getByTestId("value-dips").locator('[data-state="at_support"]').getByRole("button", { name: /See them in Explore/ }).click();
  await expect(panel.getByLabel("Dip state")).toHaveValue("at_support");
  await expect(table.locator("tbody tr[data-symbol]")).toHaveCount(Math.min(100, screen.rows.filter((row) => row.dip?.state === "at_support").length));
});

test("the Overview's dips card leads to the Dips tab", async ({ page }) => {
  await page.route(/\/api\/value(\?|$)/, (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ status: "ready", screen }) }));
  await openTerminal(page);
  await openDockTab(page, "Value");
  const card = page.getByTestId("overview-dips");
  await expect(card.locator(".tx-scr-count")).toHaveText(String(listed.length));
  await expect(card.locator("li button")).toHaveCount(3);
  await card.getByRole("button", { name: /Dips at support/ }).click();
  await expect(page.getByTestId("value-panel").getByRole("tab", { name: "Dips" })).toHaveAttribute("aria-selected", "true");
});

test("no dips at a support today: the tab says that's normal", async ({ page }) => {
  const calm = { ...screen, rows: screen.rows.map((row) => ({ ...row, dip: null, lists: row.lists.filter((list) => list !== "dip") })) };
  await page.route(/\/api\/value(\?|$)/, (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ status: "ready", screen: calm }) }));
  await openTerminal(page);
  await openDockTab(page, "Value");
  await expect(page.getByTestId("overview-dips")).toContainText("None today");
  await page.getByTestId("value-panel").getByRole("tab", { name: "Dips" }).click();
  await expect(page.getByTestId("value-dips")).toContainText("That's normal in strong markets");
  await expect(page.getByTestId("value-dips").locator("article")).toHaveCount(0);
});
