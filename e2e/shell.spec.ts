import { expect, openTerminal, test } from "./fixtures";

// The terminal's shell (#146): the ⌘K command palette, the Live / Replay pill,
// the dock's two groups, the collapsible symbol card and the shortcuts list.

test("⌘K finds a side panel and a dock tab; ? lists the shortcuts", async ({ page }) => {
  await openTerminal(page);
  await page.keyboard.press("Control+k");
  const palette = page.getByRole("dialog", { name: "Command palette" });
  await expect(palette).toBeVisible();
  await palette.getByRole("combobox", { name: "Command" }).fill("sectors");
  await palette.getByRole("option", { name: "Sectors", exact: true }).click();
  await expect(palette).toHaveCount(0);
  await expect(page.locator(".tx-side-head")).toContainText("Sectors");

  // Initials find a tab: "dhl" → Day High/Low.
  await page.getByRole("button", { name: "Command palette" }).click();
  await page.getByRole("combobox", { name: "Command" }).fill("dhl");
  await page.getByRole("option", { name: /Day High\/Low/ }).click();
  await expect(page.locator(".tx-dock-tab.is-active")).toContainText("Day High/Low");

  await page.keyboard.press("?");
  await expect(page.getByRole("dialog", { name: "Keyboard shortcuts" })).toContainText("Next idea");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog", { name: "Keyboard shortcuts" })).toHaveCount(0);
});

test("the Live pill opens Replay a day; the Replaying chip goes back to live", async ({ page }) => {
  await openTerminal(page);
  const pill = page.getByTestId("replay-pill");
  await expect(pill).toContainText(/Live|Delayed|End-of-day|Offline|Connecting/);
  await pill.getByRole("button", { name: /replay a past day/ }).click();
  const popover = page.getByRole("dialog", { name: "Replay a day" });
  await popover.getByLabel("Replay day").fill("2025-06-13");
  await popover.getByRole("button", { name: "Replay" }).click();
  await expect(page).toHaveURL(/asOf=2025-06-13/);
  await expect(pill).toContainText("Replaying 13 Jun 2025");
  await pill.getByRole("button", { name: "Back to live" }).click();
  await expect(page).not.toHaveURL(/asOf=/);
  await expect(pill).not.toContainText("Replaying");
});

test("the dock groups its tabs and the symbol card starts as a strip, remembered", async ({ page }) => {
  await openTerminal(page);
  await expect(page.getByRole("group", { name: "Trade" })).toContainText("Plan");
  await expect(page.getByRole("group", { name: "Research" })).toContainText("Backtest");
  await expect(page.locator(".tx-dock")).not.toContainText("previous / next idea");

  const strip = page.locator(".tx-symstrip");
  await expect(strip).toHaveAttribute("aria-expanded", "false");
  await expect(page.locator(".tx-symcard")).toHaveCount(0);
  await strip.click();
  await expect(page.locator(".tx-symcard")).toBeVisible();
  await page.reload();
  await expect(page.locator(".tx-symstrip")).toHaveAttribute("aria-expanded", "true");
  await page.locator(".tx-symstrip").click();
  await expect(page.locator(".tx-symcard")).toHaveCount(0);
});

test.describe("tablet (820 px)", () => {
  test.use({ viewport: { width: 820, height: 1180 } });

  test("the top bar keeps the account menu on screen while replaying", async ({ page }) => {
    await page.goto("/?asOf=2025-06-13");
    await expect(page.getByTestId("replay-pill")).toContainText("13 Jun 2025");
    const avatar = (await page.locator(".tx-avatar").boundingBox())!;
    expect(avatar.x + avatar.width).toBeLessThanOrEqual(820.5);
    await expect(page.getByTestId("replay-pill").getByRole("button", { name: "Back to live" })).toBeVisible();
  });
});
