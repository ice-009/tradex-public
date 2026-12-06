import type { Page } from "@playwright/test";
import { chartCell, chartReady, expect, openTerminal, test } from "./fixtures";

// Light and dark themes (#109): the top-bar switcher, <html data-theme>, the
// colours it changes (CSS tokens and the chart canvas), persistence across a
// reload, and "System" following the OS colour scheme. The project emulates a
// dark OS (playwright.config.ts), so "System" starts out dark. Each test gets a
// fresh browser context, so a theme picked here doesn't leak into other specs.

const DARK = { frame: "rgb(11, 13, 16)", canvas: [15, 18, 22] };
const LIGHT = { frame: "rgb(228, 226, 220)", canvas: [253, 252, 250] };

const theme = (page: Page) => page.locator("html");
const themeButton = (page: Page) => page.getByRole("button", { name: /^Theme:/ });

/** The canvas colour seen most often: the chart background. */
async function canvasBackground(page: Page): Promise<number[]> {
  await chartReady(page);
  return chartCell(page)
    .locator("canvas")
    .first()
    .evaluate((canvas: HTMLCanvasElement) => {
      const { data } = canvas.getContext("2d")!.getImageData(0, 0, canvas.width, canvas.height);
      const counts = new Map<number, number>();
      for (let i = 0; i < data.length; i += 4 * 13) {
        const key = (data[i] << 16) | (data[i + 1] << 8) | data[i + 2];
        counts.set(key, (counts.get(key) ?? 0) + 1);
      }
      const [top] = [...counts.entries()].sort((a, b) => b[1] - a[1])[0];
      return [(top >> 16) & 255, (top >> 8) & 255, top & 255];
    });
}

const bodyBackground = (page: Page) => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
const token = (page: Page, name: string) => page.evaluate((n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim(), name);

test("switch to light and back from the top bar, with the keyboard", async ({ page }) => {
  await openTerminal(page);
  await expect(theme(page)).toHaveAttribute("data-theme", "dark");
  await expect(theme(page)).toHaveAttribute("data-theme-choice", "system");
  await expect(themeButton(page)).toHaveAccessibleName("Theme: System");
  expect(await bodyBackground(page)).toBe(DARK.frame);
  expect(await canvasBackground(page)).toEqual(DARK.canvas);
  const darkPos = await token(page, "--pos");

  // Keyboard only: open, arrow to Light (a radio group picks as it moves), Enter closes.
  await themeButton(page).focus();
  await page.keyboard.press("Enter");
  const system = page.getByRole("radio", { name: "System" });
  await expect(system).toBeFocused();
  await expect(system).toHaveAttribute("aria-checked", "true");
  await page.keyboard.press("ArrowDown");
  const light = page.getByRole("radio", { name: "Light" });
  await expect(light).toBeFocused();
  await expect(light).toHaveAttribute("aria-checked", "true");
  await expect(theme(page)).toHaveAttribute("data-theme", "light");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("radiogroup")).toHaveCount(0);
  await expect(themeButton(page)).toBeFocused();
  await expect(themeButton(page)).toHaveAccessibleName("Theme: Light");

  // Tokens, page and the canvas all changed.
  expect(await bodyBackground(page)).toBe(LIGHT.frame);
  expect(await token(page, "--pos")).not.toBe(darkPos);
  expect(await page.evaluate(() => getComputedStyle(document.documentElement).colorScheme)).toBe("light");
  await expect.poll(() => canvasBackground(page)).toEqual(LIGHT.canvas);

  // Survives a reload, and is set before the body is parsed (no flash of dark).
  await page.addInitScript(() => {
    new MutationObserver((_, observer) => {
      if (!document.body) return;
      (window as unknown as { __themeAtBody: string | null }).__themeAtBody = document.documentElement.getAttribute("data-theme");
      observer.disconnect();
    }).observe(document, { childList: true, subtree: true });
  });
  await page.reload();
  await expect(page.locator(".tx-root")).toBeVisible();
  expect(await page.evaluate(() => (window as unknown as { __themeAtBody: string | null }).__themeAtBody)).toBe("light");
  await expect(theme(page)).toHaveAttribute("data-theme", "light");
  await expect(theme(page)).toHaveAttribute("data-theme-choice", "light");
  expect(await canvasBackground(page)).toEqual(LIGHT.canvas);

  // The other pages follow the same choice.
  await page.goto("/health");
  await expect(theme(page)).toHaveAttribute("data-theme", "light");
  expect(await bodyBackground(page)).toBe(LIGHT.frame);

  // Back to dark with the mouse.
  await openTerminal(page);
  await themeButton(page).click();
  await page.getByRole("radio", { name: "Dark" }).click();
  await expect(theme(page)).toHaveAttribute("data-theme", "dark");
  expect(await bodyBackground(page)).toBe(DARK.frame);
  await expect.poll(() => canvasBackground(page)).toEqual(DARK.canvas);
});

test("System follows the OS colour scheme, live", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "light" });
  await openTerminal(page);
  await expect(theme(page)).toHaveAttribute("data-theme-choice", "system");
  await expect(theme(page)).toHaveAttribute("data-theme", "light");
  expect(await canvasBackground(page)).toEqual(LIGHT.canvas);

  await page.emulateMedia({ colorScheme: "dark" });
  await expect(theme(page)).toHaveAttribute("data-theme", "dark");
  expect(await bodyBackground(page)).toBe(DARK.frame);
  await expect.poll(() => canvasBackground(page)).toEqual(DARK.canvas);

  // An explicit choice wins over the OS.
  await themeButton(page).click();
  await page.getByRole("radio", { name: "Light" }).click();
  await page.emulateMedia({ colorScheme: "dark" });
  await expect(theme(page)).toHaveAttribute("data-theme", "light");
});
