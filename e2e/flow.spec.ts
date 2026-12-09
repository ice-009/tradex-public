import { expect, openTerminal, test } from "./fixtures";
import type { FlowBoard, FlowRow } from "../src/core/flow/types";

const day = Date.UTC(2026, 10, 12);
const asOf = day + (4 * 60 + 20) * 60_000;
const row: FlowRow = {
  symbol: "TESTBANK",
  side: "bull",
  sector: "Banks",
  strength: { symbol: "TESTBANK", side: "bull", strength: 1.1, movePct: 0.02, upPct: 0.025, downPct: 0.002, rank: 1, of: 1, percentile: 100 },
  status: { kind: "watch", reasons: [{ code: "no_zone", text: "No confirmed zone" }] },
  setup: null,
  tags: {
    dailyTrend: { above20: true, above50: null, above200: null },
    niftyAgrees: true,
    sectorAgrees: null,
    relVolume: null,
    oi: null,
    vwapSide: null,
    vwapDistAtr: null,
  },
  spark: [100, 101, 102],
  distToZAtr: null,
  distToZPct: null,
};
const board: FlowBoard = {
  asOf,
  day,
  mode: "watch",
  engineVersion: 1,
  instrument: "cash",
  market: { nifty: null, bank: null, vix: null, breadth: { up: 1, down: 0, oneSidedUp: 1, oneSidedDown: 0, total: 1 }, phase: "prime" },
  bull: [row],
  bear: [],
  sectors: [],
  dots: [],
  picksToday: [],
  freshness: { stale: false, quotesAt: asOf, missingMinutes: 0 },
};

test("Flow board explains a watch row and handles an unavailable setup", async ({ page }) => {
  await page.route("**/api/flow/board?*", (route) => route.fulfill({ json: { status: "ready", board } }));
  await page.route("**/api/flow/setup?*", (route) => route.fulfill({ json: { status: "unavailable", reason: "No completed bars" } }));
  await openTerminal(page);
  await page.getByRole("button", { name: "Flow", exact: true }).click();
  const flow = page.getByRole("region", { name: "Intraday Flow" });
  await expect(flow).toContainText("No proven edge");
  await expect(flow).toContainText("No confirmed zone");
  await flow.getByRole("button", { name: "TESTBANK" }).click();
  const sheet = page.getByRole("dialog", { name: "TESTBANK setup" });
  await expect(sheet).toContainText("No completed bars");
  await page.keyboard.press("Escape");
  await expect(sheet).toBeHidden();
  await flow.getByLabel("Minimum R:R").selectOption("1.5");
  await expect(flow.getByRole("button", { name: "TESTBANK" })).toBeHidden();
});
