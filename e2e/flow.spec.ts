import { FROZEN_NOW, expect, openTerminal, test } from "./fixtures";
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

test("Log in journal records a short Flow setup in the real journal and carries the old browser note (#131)", async ({ page }) => {
  // The browser's "today" (its clock is frozen at FROZEN_NOW): the journal only takes setups from today's board.
  const ist = new Date(FROZEN_NOW.getTime() + 330 * 60_000);
  const today = Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate());
  const at = today + (4 * 60 + 50) * 60_000; // 10:20 IST
  const zone = {
    id: "TCS:bear:1",
    side: "bear" as const,
    top: 3412,
    bottom: 3400,
    candleTime: at - 1_800_000,
    formedAt: at - 1_500_000,
    broke: { kind: "or_low" as const, price: 3405 },
    displacement: "fvg" as const,
    legVolumeRatio: null,
    state: "fresh" as const,
    testedAt: null,
    brokenAt: null,
  };
  const bear: FlowRow = {
    ...row,
    symbol: "TCS",
    side: "bear",
    sector: "IT",
    strength: { ...row.strength, symbol: "TCS", side: "bear" },
    status: { kind: "watch", reasons: [{ code: "outside_top", text: "Outside the top 3" }] },
    setup: {
      symbol: "TCS",
      asOf: at,
      atr: 6,
      vwap: null,
      openingRange: null,
      blocks: [zone],
      active: zone,
      liquidity: [],
      sweeps: [],
      ladder: { side: "bear", z: 3400, s1: 3412.6, targets: [{ price: 3370, kind: "prev_low", label: "PDL" }], rr1: 2.1, rr2: null, costPct: 0.001 },
    },
    distToZAtr: 1,
    distToZPct: 0.002,
  };
  const live: FlowBoard = { ...board, asOf: at, day: today, bull: [], bear: [bear], freshness: { stale: false, quotesAt: at, missingMinutes: 0 } };
  const reference = [today, "cash", "TCS", zone.id].join("-");
  const request = page.request;
  const clear = async () => {
    for (const trade of (await (await request.get("/api/trades")).json()).trades as Array<{ id: string }>) await request.delete(`/api/trades/${trade.id}`);
  };
  await clear();

  await page.route("**/api/flow/board?*", (route) => route.fulfill({ json: { status: "ready", board: live } }));
  await page.route("**/api/flow/setup?*", (route) => route.fulfill({ json: { status: "unavailable", reason: "No completed bars" } }));
  // A note kept only in this browser before #131.
  await page.addInitScript(([key]) => localStorage.setItem(key, "Waited for the retest of the opening low"), [`tradex.flow.note.e2e@tradex.test.${reference}`]);
  await openTerminal(page);
  await page.getByRole("button", { name: "Flow", exact: true }).click();
  await page.getByRole("region", { name: "Intraday Flow" }).getByRole("button", { name: "TCS" }).click();
  const sheet = page.getByRole("dialog", { name: "TCS setup" });
  const journal = sheet.getByRole("region", { name: "Trade journal" });
  await expect(journal).toContainText("Earlier note saved only in this browser");
  await expect(journal.getByLabel("Note")).toHaveValue("Waited for the retest of the opening low");
  await expect(journal.getByLabel("Your fill ₹")).toHaveValue("3400");
  await expect(journal).toContainText("short cash shares");
  await journal.getByRole("button", { name: "Log in journal" }).click();
  await expect(journal.getByRole("status")).toContainText("Logged in your journal");
  await expect(journal).toContainText("In your journal: short");
  await expect(journal).not.toContainText("Earlier note saved only in this browser");

  const trades = (await (await request.get("/api/trades")).json()).trades as Array<Record<string, unknown>>;
  expect(trades).toHaveLength(1);
  expect(trades[0]).toMatchObject({
    symbol: "TCS",
    screenId: "flow",
    source: "flow",
    setupId: reference,
    side: "short",
    instrument: "cash",
    plannedEntry: 3400,
    stop: 3412.6,
    target: 3370,
    entryPrice: 3400,
    exitRule: "intraday",
    lotSize: 1,
    notes: "Waited for the retest of the opening low",
    status: "open",
  });
  // The legacy copy was removed once the note was in the journal.
  expect(await page.evaluate((key) => localStorage.getItem(key), `tradex.flow.note.e2e@tradex.test.${reference}`)).toBeNull();
  // One entry per setup.
  const again = await request.post("/api/trades", { data: { symbol: "TCS", source: "flow", setupId: reference, side: "short", instrument: "cash", plannedEntry: 3400, stop: 3412.6, target: 3370, entryPrice: 3400, lots: 1, lotSize: 1, exitRule: "intraday", holdSessions: 1 } });
  expect(again.status()).toBe(400);
  await clear();
});

test("Flow replays a day without recorded boards from its rebuilt 5-minute boards", async ({ page }) => {
  const replayDay = Date.UTC(2026, 5, 12);
  const boundary = (hhmm: string) => replayDay - 19_800_000 + (Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3))) * 60_000;
  const minutes = [boundary("09:20"), boundary("09:25"), boundary("09:30")];
  const requested: string[] = [];
  await page.route("**/api/flow/board?*", (route) => route.fulfill({ json: { status: "closed", board: null, nextOpen: null } }));
  await page.route("**/api/flow/replay?*", (route) => {
    const url = new URL(route.request().url());
    requested.push(url.searchParams.get("day")!);
    const at = Number(url.searchParams.get("at"));
    const asOf = [...minutes].reverse().find((m) => m <= at);
    if (!asOf) return route.fulfill({ json: { status: "unavailable", reason: "A rebuilt day starts at 09:20: no board before this time." } });
    return route.fulfill({
      json: {
        status: "ready",
        board: { ...board, day: replayDay, asOf, freshness: { stale: false, quotesAt: asOf, missingMinutes: 0 } },
        minutes,
        source: "rebuilt",
        note: "Rebuilt from 5-minute bars: a board every 5 minutes, not every minute; NIFTY unknown (no stored 5-minute bars).",
      },
    });
  });
  await openTerminal(page);
  await page.getByRole("button", { name: "Flow", exact: true }).click();
  const flow = page.getByRole("region", { name: "Intraday Flow" });
  await flow.getByRole("button", { name: "Replay", exact: true }).click();
  await flow.getByLabel("Replay day").fill("2026-06-12");
  await expect(flow).toContainText("12 Jun 2026 · 09:30 IST");
  await expect(flow).toContainText("Rebuilt from 5-minute bars");
  await expect(flow.getByRole("note")).toContainText("a board every 5 minutes");
  expect(requested).toContain("2026-06-12");
  await flow.getByRole("button", { name: "Previous", exact: true }).click();
  await expect(flow).toContainText("09:25 IST");
  await flow.getByRole("button", { name: "Previous", exact: true }).click();
  await expect(flow).toContainText("09:20 IST");
  await expect(flow.getByRole("button", { name: "Previous", exact: true })).toBeDisabled();
  // 300× real time: a 5-minute step every second.
  await flow.getByLabel("Replay speed").selectOption("300");
  await flow.getByRole("button", { name: "Play", exact: true }).click();
  await expect(flow).toContainText("09:25 IST", { timeout: 5000 });
  await expect(flow).toContainText("09:30 IST", { timeout: 5000 });
  await expect(flow.getByRole("button", { name: "Next", exact: true })).toBeDisabled();
});

test("Flow evidence shows the gate verdict and says a small forward record proves nothing", async ({ page }) => {
  const pickDay = Date.UTC(2026, 11, 8);
  const pick = (id: string, r: number | null, twinR: number | null) => ({
    id, day: pickDay, symbol: id, side: "bull", pickedAt: pickDay + 14_400_000, rank: 1, strength: 1, percentile: 100,
    z: 100, s1: 99, t1: 103, t2: null, t3: null, blockId: "b", tags: row.tags, engineVersion: 1, instrument: "cash",
    outcome: { filled: r !== null, filledAt: null, result: r === null ? "no_fill" : "stop", exitPrice: null, exitAt: null, r, twinR },
  });
  const gate = {
    engineVersion: 1, verdict: "inconclusive", summary: "No proven edge — the board stays a watch list.", decidedOn: "2026-12-09",
    report: "docs/research/flow-gate-report.md",
    hypotheses: [{ id: "H1", question: "≥ +0.10R per filled pick", avgR: -0.393, t: -4.14, twinDiff: 0.114, pass: false }],
  };
  await page.route("**/api/flow/board?*", (route) => route.fulfill({ json: { status: "ready", board } }));
  await page.route("**/api/flow/picks?*", (route) =>
    route.fulfill({ json: { status: "ready", picks: [pick("AAA", -1, -0.5), pick("BBB", null, null)], stats: {}, gate } }),
  );
  await openTerminal(page);
  await page.getByRole("button", { name: "Flow", exact: true }).click();
  const flow = page.getByRole("region", { name: "Intraday Flow" });
  await flow.getByRole("tab", { name: "Evidence" }).click();
  const gateCard = flow.getByRole("region", { name: "Research gate" });
  await expect(gateCard).toContainText("Inconclusive · engine v1 · 2026-12-09");
  await expect(gateCard.getByRole("row", { name: /H1/ })).toContainText("−0.39");
  await expect(gateCard.getByRole("link", { name: "docs/research/flow-gate-report.md" })).toHaveAttribute("href", /tradex-public\/blob\/main\/docs\/research\/flow-gate-report\.md$/);
  const record = flow.getByRole("region", { name: "Forward record" });
  await expect(record).toContainText("Filled1");
  await expect(record).toContainText("50% of 2 scored");
  await expect(record).toContainText("too few to conclude anything");
});
