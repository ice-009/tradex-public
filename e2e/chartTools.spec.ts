import { chartCell, chartReady, expect, openSymbol, openTerminal, pickInterval, test } from "./fixtures";

// More chart tools (#164), all off until asked for: the Indicators dialog's
// search and favourites, the new drawings (callout, anchored VWAP), the chart
// grid in the Layouts menu with symbol link, and the compare overlay.

const canvasHost = (page: Parameters<typeof chartCell>[0]) => chartCell(page).locator(".tx-canvas-host");

test("the default chart has none of the new tools", async ({ page }) => {
  await openTerminal(page);
  const cell = chartCell(page);
  await expect(page.locator(".tx-cell")).toHaveCount(1);
  await expect(cell.getByTestId("compare-legend")).toHaveCount(0);
  await expect(cell.locator(".tx-legend-row", { hasText: "Vol profile" })).toHaveCount(0);
});

test("indicators: search, star a favourite, add two new ones", async ({ page }) => {
  await openTerminal(page);
  await page.getByRole("button", { name: "Indicators", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Indicators" });
  const search = dialog.getByRole("textbox", { name: "Search indicators" });
  await search.fill("relative strength");
  const rsi = dialog.locator('[data-indicator="rsi"]');
  await expect(rsi).toBeVisible();
  await expect(dialog.locator("[data-indicator]")).toHaveCount(1);

  // Star it: it moves to Favourites, and stays there after a reload.
  await rsi.getByRole("button", { name: /to favourites/ }).click();
  await search.fill("");
  await expect(dialog.getByRole("group", { name: "Favourites" }).locator("[data-indicator]")).toHaveCount(1);
  await page.waitForTimeout(400);
  await page.reload();
  await chartReady(page);
  await page.getByRole("button", { name: "Indicators", exact: true }).click();
  const favourites = page.getByRole("dialog", { name: "Indicators" }).getByRole("group", { name: "Favourites" });
  await expect(favourites.locator('[data-indicator="rsi"]')).toBeVisible();

  // Add RSI from Favourites and the volume profile from a search.
  await favourites.locator('[data-indicator="rsi"] .tx-search-row').click();
  await page.getByRole("textbox", { name: "Search indicators" }).fill("volume profile");
  await page.locator('[data-indicator="vprofile"] .tx-search-row').click();
  await expect(page.locator('[data-indicator="vprofile"] .tx-tag')).toHaveText("1 on chart");
  await page.keyboard.press("Escape");

  const cell = chartCell(page);
  await expect(cell.locator(".tx-legend-row", { hasText: "RSI 14" })).toBeVisible();
  await expect(cell.locator(".tx-legend-row", { hasText: "Vol profile" })).toBeVisible();
});

test("drawings: a callout and an anchored VWAP", async ({ page }) => {
  await openTerminal(page);
  await openSymbol(page, "SBIN");
  await pickInterval(page, "D");
  const box = (await canvasHost(page).boundingBox())!;
  const at = (x: number, y: number) => ({ x: box.x + box.width * x, y: box.y + box.height * y });
  const tools = page.getByRole("navigation", { name: "Drawing tools" });

  // Callout: from the Text flyout, two clicks (the point, then the bubble); it opens with its text selected.
  await tools.getByRole("button", { name: "More text" }).click();
  await tools.getByRole("menuitem", { name: "Callout" }).click();
  for (const point of [at(0.5, 0.5), at(0.3, 0.25)]) await page.mouse.click(point.x, point.y);
  const text = chartCell(page).locator(".tx-dprops-text");
  await expect(text).toHaveValue("Note");
  await text.fill("Results day");
  await page.keyboard.press("Escape");

  // Anchored VWAP: from the Lines flyout, one click on a bar.
  await tools.getByRole("button", { name: "More lines" }).click();
  await tools.getByRole("menuitem", { name: "Anchored VWAP" }).click();
  await page.mouse.click(at(0.35, 0.5).x, at(0.35, 0.5).y);
  await page.keyboard.press("Escape");

  // Both are kept with the symbol.
  await page.waitForTimeout(400);
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem("tradex.terminal.v1") ?? "{}").drawings?.SBIN ?? []);
  expect(saved.map((drawing: { type: string }) => drawing.type)).toEqual(["callout", "avwap"]);
  expect(saved[0].text).toBe("Results day");
});

test("layouts: two charts side by side with the symbol linked, and a compare line", async ({ page }) => {
  await openTerminal(page);
  await page.getByRole("button", { name: /^Layouts/ }).click();
  await page.getByRole("button", { name: "2 charts side by side" }).click();
  await expect(page.locator(".tx-cell")).toHaveCount(2);

  // Link the symbol: both charts follow the active one.
  await page.getByRole("button", { name: /^Layouts/ }).click();
  const link = page.getByRole("menuitemcheckbox", { name: "Link symbol" });
  await expect(link).toHaveAttribute("aria-checked", "false");
  await link.click();
  await expect(link).toHaveAttribute("aria-checked", "true");
  await page.keyboard.press("Escape");
  await openSymbol(page, "SBIN");
  await expect(page.locator(".tx-cell").nth(1).locator(".tx-legend-symbol")).toHaveText("SBIN");

  // Compare from ⌘K: the legend reads both returns since the first bar in view.
  await page.keyboard.press("ControlOrMeta+k");
  await page.getByRole("combobox").fill("compare");
  await page.getByRole("option", { name: /Compare with symbol/ }).click();
  await page.getByPlaceholder("Symbol or company, e.g. RELIANCE, Nifty Bank").fill("NIFTY");
  await page.locator(".tx-search-row", { has: page.locator(".tx-search-symbol", { hasText: /^NIFTY$/ }) }).first().click();
  const compare = chartCell(page).getByTestId("compare-legend");
  await expect(compare).toContainText("vs NIFTY");
  await expect(compare).toContainText("%");
  await compare.hover();
  await compare.getByRole("button", { name: "Remove compare NIFTY" }).click();
  await expect(compare).toHaveCount(0);
});
