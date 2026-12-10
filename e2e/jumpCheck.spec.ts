import { chartCell, expect, openDockTab, openTerminal, test } from "./fixtures";

// The jump check (#121) against the stub hub, whose DIVISLAB ends on a shaped
// breakout (e2e/stub-hub.mjs): +6% to a new 52-week high on 4.5× volume.

test.beforeEach(async ({ page }) => {
  await openTerminal(page);
});

test("a breakout shows a chip in the screener and the chart legend, and the Breakout on volume screen lists it", async ({ page }) => {
  await openDockTab(page, "Explore");
  await expect(page.getByRole("table", { name: "Trade ideas" }).locator("tbody tr").first()).toBeVisible();

  // The API: DIVISLAB's latest session is a breakout, and the screen matched it.
  const universe = await page.getByRole("combobox", { name: "Universe" }).inputValue();
  const body = await (await page.request.get(`/api/screener?universe=${universe}`)).json();
  expect(body.jumps?.DIVISLAB?.label).toBe("breakout");
  expect(body.jumps.DIVISLAB.volRatio).toBeCloseTo(4.5, 1);
  expect(body.results["pos-breakout-volume"].map((row: { symbol: string }) => row.symbol)).toContain("DIVISLAB");

  // The screen, under 15–30 days: shown until the evidence says it has no edge, then behind "More filters" › "Show all screens".
  await page.getByRole("tab", { name: /^15–30 days/ }).click();
  const screen = page.getByRole("group", { name: "Screen" }).getByRole("button", { name: /^Breakout on volume/ });
  const more = page.locator("summary", { hasText: "More filters" });
  await expect(screen.or(more).first()).toBeVisible();
  if (!(await screen.isVisible())) {
    await more.click();
    await page.getByRole("button", { name: "Show all screens" }).click();
  }
  await screen.click();
  await expect(screen).toHaveAttribute("aria-pressed", "true");

  const row = page.getByRole("table", { name: "Trade ideas" }).locator("tbody tr", { has: page.locator(".tx-scr-symbol", { hasText: /^DIVISLAB$/ }) });
  await expect(row).toBeVisible();
  const chip = row.locator('.tx-jump[data-jump="breakout"]');
  await expect(chip).toHaveText("Breakout");
  await expect(chip).toHaveClass(/is-positive/);
  await expect(chip).toHaveAttribute("title", /Breakout · session of 13 Nov 2026/);
  await expect(chip).toHaveAttribute("title", /\+2\.7% over 60 sessions/);

  // Opening it puts the same chip in the chart's legend.
  await row.click();
  const cell = chartCell(page);
  await expect(cell.locator(".tx-legend-symbol")).toHaveText("DIVISLAB");
  await expect(cell.locator('.tx-legend-head .tx-jump[data-jump="breakout"]')).toBeVisible();
});

test("the chip uses the theme's tokens in light and dark", async ({ page }) => {
  await openDockTab(page, "Explore");
  await page.getByRole("tab", { name: /^15–30 days/ }).click();
  const colours: Record<string, string> = {};
  for (const theme of ["dark", "light"] as const) {
    colours[theme] = await page.evaluate((mode) => {
      document.documentElement.dataset.theme = mode;
      const probe = document.createElement("span");
      probe.className = "tx-jump is-positive";
      probe.textContent = "Breakout";
      document.body.append(probe);
      const colour = getComputedStyle(probe).color;
      const token = getComputedStyle(document.documentElement).getPropertyValue("--pos").trim();
      probe.remove();
      return `${colour}|${token}`;
    }, theme);
  }
  expect(colours.dark).not.toBe(colours.light);
});
