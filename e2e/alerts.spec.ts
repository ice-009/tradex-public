import { expect, openSymbol, openTerminal, test } from "./fixtures";

// Server-side alerts and the morning brief (#35): an alert made in the panel is
// kept and checked by the server (e2e/serve-app.mjs runs the job every second,
// whatever the clock), fires when the stub hub's quote crosses it, and shows in
// the panel's history and as a toast. No Telegram message is ever sent here.

const HUB = `http://127.0.0.1:${process.env.STUB_HUB_PORT || "8797"}`;
const HUB_AUTH = { Authorization: `Bearer ${process.env.STUB_HUB_KEY || "mdh_e2e"}` };

test.afterEach(async ({ page }) => {
  await page.request.delete(`${HUB}/__e2e/quotes`, { headers: HUB_AUTH });
  const { rules } = (await (await page.request.get("/api/alerts")).json()) as { rules: Array<{ id: string }> };
  for (const rule of rules) await page.request.delete(`/api/alerts/${rule.id}`);
  await page.request.delete("/api/alerts/history");
});

test("a server alert set in the panel fires from the hub's quotes", async ({ page }) => {
  await openTerminal(page);
  await openSymbol(page, "RELIANCE");
  const quotes = (await (await page.request.get("/api/quotes?symbols=RELIANCE")).json()) as { quotes: Array<{ ltp: number }> };
  const close = quotes.quotes[0].ltp;
  const level = Math.round(close * 1.01);

  await page.locator(".tx-widget-btn[title^='Alerts']").click();
  const form = page.locator(".tx-alert-form");
  await expect(form).toContainText("RELIANCE");
  await expect(form.locator(".tx-alert-job")).toContainText("Checking every 1 s");
  await form.getByLabel("Alert price").fill(String(level));
  await form.getByRole("button", { name: "Add", exact: true }).click();
  const list = page.getByLabel("Alerts", { exact: true });
  await expect(list.locator(".tx-alert-row").filter({ hasText: `RELIANCE above` })).toBeVisible();

  // Stored on the server, armed above the price.
  const { rules } = (await (await page.request.get("/api/alerts")).json()) as { rules: Array<{ symbol: string; level: number; direction: string; triggeredAt: number | null }> };
  expect(rules).toEqual([expect.objectContaining({ symbol: "RELIANCE", level, direction: "above", triggeredAt: null })]);

  // The hub's price crosses it: the server fires it once.
  const set = await page.request.post(`${HUB}/__e2e/quotes`, { headers: HUB_AUTH, data: { symbol: "RELIANCE", ltp: level + 5 } });
  expect(set.ok()).toBe(true);
  const history = page.getByLabel("Alert history");
  await expect(history.locator(".tx-alert-event").filter({ hasText: "RELIANCE crossed above" })).toBeVisible({ timeout: 30_000 });
  await expect(page.locator(".tx-alert-toast").filter({ hasText: "RELIANCE crossed above" })).toBeVisible();
  await expect(list).toContainText("Fired, not re-armed · 1");

  // One trigger, one event, however many ticks pass.
  await page.waitForTimeout(2_500);
  const after = (await (await page.request.get("/api/alerts")).json()) as { events: Array<{ title: string; kind: string; delivery: Record<string, string> | null }> };
  expect(after.events.filter((event) => event.kind === "price")).toHaveLength(1);
  expect(after.events[0].delivery).toEqual({ telegram: "off", push: "off" });
});

test("delivery settings keep the token on the server and say alerts are private", async ({ page }) => {
  await openTerminal(page);
  await page.locator(".tx-widget-btn[title^='Alerts']").click();
  await page.getByRole("button", { name: /Delivery: Telegram/ }).click();
  const settings = page.getByLabel("Alert delivery");
  await expect(settings).toContainText("Private to this install.");
  await expect(settings).toContainText("never sends your alerts, plan or signals to anyone else");
  await expect(settings.getByRole("button", { name: "Send test message" })).toBeDisabled();

  await settings.getByPlaceholder("123456789:AA…").fill("not-a-token");
  await settings.getByRole("button", { name: "Save" }).click();
  await expect(settings.locator(".tx-alert-error")).toContainText("doesn't look like a bot token");

  // A valid-looking token is stored, then only ever shown as a hint (never sent back).
  // Built at runtime and not in BotFather's "AA…" shape, so secret scanners don't mistake it for a real token.
  const secret = `${"e2e-fake-".padEnd(33, "x")}yz01`;
  const token = `123456789:${secret}`;
  await settings.getByPlaceholder("123456789:AA…").fill(token);
  await settings.getByPlaceholder("e.g. 123456789").fill("4242");
  await settings.getByRole("button", { name: "Save" }).click();
  await expect(settings).toContainText("saved 123456789:…yz01");
  const body = await (await page.request.get("/api/alerts/settings")).text();
  expect(body).not.toContain(secret);
  await expect(settings.getByRole("button", { name: "Send test message" })).toBeEnabled();
  await settings.getByRole("button", { name: "Remove" }).click();
  await expect(settings.getByRole("button", { name: "Send test message" })).toBeDisabled();
});

test("today's brief page", async ({ page }) => {
  await page.goto("/brief");
  await expect(page.getByRole("heading", { name: /^Today’s brief · / })).toBeVisible();
  await expect(page.getByLabel("Plan")).toContainText("No sealed plan yet");
  await expect(page.getByLabel("Open trades")).toBeVisible();
  await expect(page.getByLabel("Results today")).toBeVisible();
  // The stub's ban list.
  await expect(page.getByLabel("F&O ban list")).toContainText("VEDL");
  await expect(page.getByLabel("Data health")).toBeVisible();
});
