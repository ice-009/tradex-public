import { expect, openDockTab, openTerminal, test } from "./fixtures";

// The terminal's shell (#146, #159): the ⌘K command palette, the Live / Replay
// pill, the dock's three tabs and their sub-views, the side rail's five panels
// and the shortcuts list.

test("⌘K finds a side panel's sub-tab and any dock sub-view; ? lists the shortcuts", async ({ page }) => {
  await openTerminal(page);
  await page.keyboard.press("Control+k");
  const palette = page.getByRole("dialog", { name: "Command palette" });
  await expect(palette).toBeVisible();
  await palette.getByRole("combobox", { name: "Command" }).fill("sectors");
  await palette.getByRole("option", { name: "Sectors", exact: true }).click();
  await expect(palette).toHaveCount(0);
  // Sectors is a sub-tab of the Market panel now.
  await expect(page.locator(".tx-side").getByRole("tab", { name: "Sectors" })).toHaveAttribute("aria-selected", "true");

  // Initials find a sub-view: "dhl" → Scan › Day high/low.
  await page.getByRole("button", { name: "Command palette" }).click();
  await page.getByRole("combobox", { name: "Command" }).fill("dhl");
  await page.getByRole("option", { name: "Scan › Day high/low" }).click();
  await expect(page.locator(".tx-dock-tab.is-active")).toContainText("Scan");
  await expect(page.locator(".tx-dock").getByRole("tab", { name: /^Day high\/low/ })).toHaveAttribute("aria-selected", "true");

  // The old tab names still find theirs: "plan" → Trade › Today.
  await page.getByRole("button", { name: "Command palette" }).click();
  await page.getByRole("combobox", { name: "Command" }).fill("plan");
  await expect(page.getByRole("option").first()).toHaveText(/Trade › Today/);
  await page.keyboard.press("Escape");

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

test("three dock tabs with sub-views; each tab reopens on its last one; five side panels", async ({ page }) => {
  await openTerminal(page);
  const dock = page.locator(".tx-dock");
  await expect(dock.locator(".tx-dock-tab")).toHaveText([/^Trade/, /^Scan/, /^Research/]);
  await expect(dock).not.toContainText("previous / next idea");

  // Trade opens on Today, with its four sub-views as tabs; the open panel is what they control.
  await openDockTab(page, "Today");
  const views = dock.getByRole("tablist", { name: "Trade views" });
  await expect(views.getByRole("tab")).toHaveText([/^Today/, /^Positions/, /^Intraday/, /^Journal/]);
  await expect(page.locator(`#${await views.getByRole("tab", { selected: true }).getAttribute("aria-controls")}`)).toBeVisible();

  // Pick Journal, go to Scan › Compare, come back: Trade reopens on Journal, and Scan on Compare.
  await openDockTab(page, "Journal");
  await expect(page.locator(".tx-coach")).toBeVisible();
  await openDockTab(page, "Compare");
  await dock.locator(".tx-dock-tab", { hasText: /^Trade/ }).click();
  await expect(dock.getByRole("tab", { name: /^Journal/ })).toHaveAttribute("aria-selected", "true");
  await dock.locator(".tx-dock-tab", { hasText: /^Scan/ }).click();
  await expect(dock.getByRole("tab", { name: /^Compare/ })).toHaveAttribute("aria-selected", "true");
  // Arrow keys move along the sub-views (kit Tabs).
  await dock.getByRole("tab", { name: /^Compare/ }).focus();
  await page.keyboard.press("ArrowRight");
  await expect(dock.getByRole("tab", { name: /^Day high\/low/ })).toHaveAttribute("aria-selected", "true");
  // Clicking the open tab closes the panel.
  await dock.locator(".tx-dock-tab", { hasText: /^Scan/ }).click();
  await expect(page.locator(".tx-center > .tx-scr")).toHaveCount(0);

  // The rail: five panels. Market holds movers, sectors and results; Setup the charted stock's card.
  const rail = page.getByRole("navigation", { name: "Side panels" });
  await expect(rail.getByRole("button")).toHaveCount(5);
  await rail.getByRole("button", { name: "Market panel" }).click();
  await expect(page.locator(".tx-side").getByRole("tablist", { name: "Market views" }).getByRole("tab")).toHaveText([/^Movers/, /^Sectors/, /^Results/]);
  await rail.getByRole("button", { name: "Setup panel" }).click();
  await expect(page.locator(".tx-symcard")).toBeVisible();
  await expect(page.locator(".tx-side-head")).toContainText("NIFTY");
});

test("a store from the eight-tab dock moves to its sub-view and panel", async ({ page }) => {
  // What the terminal saved before #159: the Paper tab open, the results calendar in the sidebar.
  await page.addInitScript(() => {
    if (window.sessionStorage.getItem("e2e-old-store")) return;
    window.sessionStorage.setItem("e2e-old-store", "1");
    const old = { fnoSeeded: true, futuresDefaults: true, planIntroduced: true, watchlistOpen: true, sidePanel: "results", screener: { open: true, view: "paper" } };
    window.localStorage.setItem("tradex.terminal.v1", JSON.stringify(old));
  });
  await openTerminal(page);
  // Paper (outside a replay) → Trade › Positions; the results panel → Market › Results.
  await expect(page.locator(".tx-dock").getByRole("tab", { name: /^Positions/ })).toHaveAttribute("aria-selected", "true");
  await expect(page.locator(".tx-side").getByRole("tab", { name: /^Results/ })).toHaveAttribute("aria-selected", "true");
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
