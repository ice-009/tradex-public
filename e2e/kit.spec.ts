import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";

// The UI kit (#145) on its gallery page (/kit), in both themes: components take
// their colours from the theme's tokens, tabs follow the keyboard, an InfoTip
// opens and closes, icon-only buttons have names, and a phone gets no sideways scroll.

const token = (page: Page, name: string) => page.evaluate((n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim(), name);
/** A token's colour as the browser computes it (rgb(…)), for comparing with a computed style. */
const tokenColor = (page: Page, name: string) =>
  page.evaluate((n) => {
    const probe = document.createElement("span");
    probe.style.color = `var(${n})`;
    document.body.append(probe);
    const color = getComputedStyle(probe).color;
    probe.remove();
    return color;
  }, name);

for (const scheme of ["dark", "light"] as const) {
  test.describe(`${scheme} theme`, () => {
    test.use({ colorScheme: scheme });

    test("kit components follow the theme and the keyboard", async ({ page }) => {
      await page.goto("/kit");
      await expect(page.locator("html")).toHaveAttribute("data-theme", scheme);
      const panel = page.getByRole("region", { name: "Kit panel" });
      await expect(panel.getByRole("heading", { name: "Panel" })).toBeVisible();

      // Colours come from the active theme's tokens.
      const primary = panel.getByRole("button", { name: "Primary", exact: true });
      expect(await primary.evaluate((el) => getComputedStyle(el).backgroundColor)).toBe(await tokenColor(page, "--accent"));
      const pass = panel.locator(".tx-checks li.is-pass .tx-check-icon").first();
      expect(await pass.evaluate((el) => getComputedStyle(el).color)).toBe(await tokenColor(page, "--pos"));
      expect(await token(page, "--surface")).not.toBe("");

      // Tabs: arrow keys move the selection; only the selected tab is in the Tab order.
      const overview = panel.getByRole("tab", { name: "Overview" });
      await expect(overview).toHaveAttribute("aria-selected", "true");
      await overview.focus();
      await page.keyboard.press("ArrowRight");
      const rankings = panel.getByRole("tab", { name: /^Rankings/ });
      await expect(rankings).toBeFocused();
      await expect(rankings).toHaveAttribute("aria-selected", "true");
      await expect(overview).toHaveAttribute("tabindex", "-1");
      await expect(panel.getByRole("tabpanel")).toHaveAttribute("aria-labelledby", (await rankings.getAttribute("id"))!);
      await page.keyboard.press("End");
      await expect(panel.getByRole("tab", { name: "Evidence" })).toHaveAttribute("aria-selected", "true");

      // Segmented and toggle buttons report their state.
      await panel.getByRole("group", { name: "Range" }).getByRole("button", { name: "1W" }).click();
      await expect(panel.getByRole("group", { name: "Range" }).getByRole("button", { name: "1W" })).toHaveAttribute("aria-pressed", "true");
      const toggle = panel.getByRole("button", { name: "Toggle" });
      await toggle.click();
      await expect(toggle).toHaveAttribute("aria-pressed", "true");

      // Select keeps a native select with its label as the accessible name.
      await panel.getByLabel("Sector").selectOption("IT");
      await expect(panel.getByLabel("Sector")).toHaveValue("IT");
      await expect(panel.getByLabel("Minimum R:R")).toBeVisible();

      // InfoTip: opens a popover under its button, Escape closes it.
      const tip = panel.getByRole("button", { name: "Why unproven" });
      await tip.click();
      // data-side is set once the popover has been placed under its button.
      const pop = page.locator(".tx-infotip-pop:popover-open[data-side=\"below\"]");
      await expect(pop).toContainText("The research gate has not passed");
      const [button, popover] = [await tip.boundingBox(), await pop.boundingBox()];
      expect(popover!.y).toBeGreaterThan(button!.y);
      await page.keyboard.press("Escape");
      await expect(page.locator(".tx-infotip-pop:popover-open")).toHaveCount(0);

      // Icon-only buttons have names; the error state offers Retry; regions are labelled.
      await expect(panel.getByRole("button", { name: "Refresh" })).toBeVisible();
      await expect(panel.getByRole("alert")).toContainText("Couldn’t load");
      await expect(panel.getByRole("alert").getByRole("button", { name: "Retry" })).toBeVisible();
      await expect(panel.getByRole("region", { name: "Table" }).getByRole("table", { name: "Example table" })).toBeVisible();
      await expect(panel.getByRole("note")).toHaveCount(3);
    });
  });
}

test.describe("phone", () => {
  test.use({ viewport: { width: 390, height: 860 }, colorScheme: "light" });

  test("the kit fits a phone without sideways scroll", async ({ page }) => {
    await page.goto("/kit");
    await expect(page.getByRole("heading", { name: "Panel" })).toBeVisible();
    const widths = await page.evaluate(() => ({ page: document.documentElement.scrollWidth, window: window.innerWidth }));
    expect(widths.page).toBeLessThanOrEqual(widths.window);
    // The header's tabs drop to their own row; the actions stay on screen.
    const replay = await page.getByRole("button", { name: "Replay", exact: true }).boundingBox();
    expect(replay!.x + replay!.width).toBeLessThanOrEqual(390);
  });
});
