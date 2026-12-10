import { chartCell, chartOverlays, chartReady, expect, openTerminal, test } from "./fixtures";

// The chart's Overlays menu (#160): a clean chart by default (the nearest S/R zones,
// one moving average, volume; no chart patterns), one menu in the legend that turns
// each overlay on and off, remembered across reloads, and usable from the keyboard.

test("the Overlays menu starts clean, toggles overlays and remembers them", async ({ page }) => {
  await openTerminal(page);
  const cell = chartCell(page);
  // The toolbar keeps only the snapshot (link and sync join it with several charts).
  await expect(cell.locator(".tx-cell-action")).toHaveCount(1);

  let menu = await chartOverlays(page);
  const item = (name: string) => menu.getByRole("menuitemcheckbox", { name });
  await expect(item("S/R zones")).toHaveAttribute("aria-checked", "true");
  await expect(item("Moving averages")).toHaveAttribute("aria-checked", "true");
  await expect(item("Volume")).toHaveAttribute("aria-checked", "true");
  await expect(item("Chart patterns")).toHaveAttribute("aria-checked", "false");

  // Moving averages off: the EMA stays in the layout, its legend row reads as hidden.
  const emaRow = cell.locator(".tx-legend-row", { hasText: "EMA 20" });
  await expect(emaRow).not.toHaveClass(/is-hidden/);
  await item("Moving averages").click();
  await expect(item("Moving averages")).toHaveAttribute("aria-checked", "false");
  await expect(emaRow).toHaveClass(/is-hidden/);

  // Volume off drops the legend's volume readout.
  await item("Volume").click();
  await expect(cell.locator(".tx-legend-vol")).toHaveCount(0);
  await item("S/R zones").click();
  await item("Chart patterns").click();
  await expect(item("Chart patterns")).toHaveAttribute("aria-checked", "true");

  // The layout (volume) saves 300 ms after a change.
  await page.waitForTimeout(500);
  await page.reload();
  await chartReady(page);
  menu = await chartOverlays(page);
  await expect(item("S/R zones")).toHaveAttribute("aria-checked", "false");
  await expect(item("Moving averages")).toHaveAttribute("aria-checked", "false");
  await expect(item("Volume")).toHaveAttribute("aria-checked", "false");
  await expect(item("Chart patterns")).toHaveAttribute("aria-checked", "true");

  // The eye on a row hidden by the switch turns the moving averages back on.
  await page.keyboard.press("Escape");
  await emaRow.hover();
  await emaRow.getByTitle("Show").click();
  await expect(emaRow).not.toHaveClass(/is-hidden/);
});

test("the Overlays menu works from the keyboard", async ({ page }) => {
  await openTerminal(page);
  const button = chartCell(page).getByRole("button", { name: "Overlays" });
  await button.focus();
  await page.keyboard.press("Enter");
  const menu = chartCell(page).getByRole("menu", { name: "Overlays" });
  await expect(menu).toBeVisible();
  // Focus lands on the first switch; arrows move, Space flips, Escape closes back to the button.
  await expect(menu.getByRole("menuitemcheckbox", { name: "S/R zones" })).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  const volume = menu.getByRole("menuitemcheckbox", { name: "Volume" });
  await expect(volume).toBeFocused();
  await page.keyboard.press("Space");
  await expect(volume).toHaveAttribute("aria-checked", "false");
  await page.keyboard.press("End");
  await expect(menu.getByRole("menuitemcheckbox", { name: "Expected move" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  await expect(button).toBeFocused();
});
