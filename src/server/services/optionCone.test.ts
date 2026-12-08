import { beforeEach, describe, expect, it, vi } from "vitest";
import type { OptionDay, OptionLeg } from "@/core/options/summary";
import { HubClient } from "@/server/providers/hub/client";

// The chart's expected-move cones on the server (issue #37), against a
// scripted Market Data Hub (the real HubClient over a fake fetch):
//
//  - Live: the newest option day's IV per expiry, the trading days to the last
//    expiry from the hub's calendar (a holiday has no session), and the
//    results move for results due before the last expiry, from that stock's
//    results dates (asked with `symbol=`) and its daily closes.
//  - Point in time: as of a past day D the answer is the same from two hubs
//    that differ after D — one also ignoring `to` and sending later option
//    days, later results dates and later bars — and no upcoming results are
//    shown (when a date was announced isn't stored).

const DAY = 86_400_000;
const day = (iso: string) => Date.parse(`${iso}T00:00:00Z`);
const iso = (t: number) => new Date(t).toISOString().slice(0, 10);
const TODAY = day("2026-11-13");
const D = day("2025-06-13");
const PAST = { day: D, requested: D, snapped: false, note: null };
const HOLIDAY = day("2026-11-24");

const SESSIONS = (() => {
  const out: number[] = [];
  for (let t = day("2022-01-03"); t <= day("2027-03-31"); t += DAY) if (new Date(t).getUTCDay() % 6 !== 0 && t !== HOLIDAY) out.push(t);
  return out;
})();
/** Results dates of SBIN: quarterly, the last on 15 Oct 2026, one coming on 4 Dec 2026 (and one after D). */
const RESULTS = ["2023-11-03", "2024-02-02", "2024-05-10", "2024-08-02", "2024-11-08", "2025-02-07", "2025-05-09", "2025-08-08", "2025-11-07", "2026-02-06", "2026-05-08", "2026-08-07", "2026-10-15", "2026-12-04"];

type Variant = "A" | "B";

function leg(t: number, expiry: number, iv: number): OptionLeg {
  const days = Math.round((expiry - t) / DAY);
  return {
    expiry: iso(expiry),
    expiryDay: expiry,
    days,
    forward: 1000,
    atmStrike: 1000,
    straddle: 0.8 * iv * Math.sqrt(days / 365) * 1000,
    expectedMovePct: 80 * iv * Math.sqrt(days / 365),
    atmIv: iv,
    callIv: iv,
    putIv: iv,
    cpSpread: null,
    iv25Put: null,
    iv25Call: null,
    skew25: null,
    maxPain: null,
    callWall: null,
    callWallOi: null,
    putWall: null,
    putWallOi: null,
    callOi: 1,
    putOi: 1,
    pcrOi: 1,
    strikes: 30,
    liquidStrikes: 25,
    flags: [],
  };
}

/** Last Thursday of the month after `t`'s, and of the one after that (the stub's monthlies). */
function expiries(t: number): [number, number] {
  const out: number[] = [];
  const date = new Date(t);
  for (let k = 0; out.length < 2; k += 1) {
    let e = Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + k + 1, 0);
    while (new Date(e).getUTCDay() !== 4) e -= DAY;
    if (e > t) out.push(e);
  }
  return out as [number, number];
}

function summary(symbol: string, t: number, variant: Variant): OptionDay {
  const after = t > D && variant === "B";
  const [near, next] = expiries(t);
  // SBIN's next expiry carries a results premium when results fall between near and next.
  const results = RESULTS.map(day).find((r) => r > near && r < next && r > t);
  const nextIv = results !== undefined ? Math.sqrt(0.3 ** 2 + (0.06 ** 2 * 365) / ((next - t) / DAY)) : 0.3;
  return {
    date: iso(t),
    day: t,
    ticker: symbol,
    kind: symbol === "NIFTY" ? "index" : "stock",
    spot: 1000,
    lot: 500,
    lotEstimated: false,
    expiries: 3,
    callOi: 1,
    putOi: 1,
    callChgOi: 0,
    putChgOi: 0,
    callVolume: 1,
    putVolume: 1,
    pcrOi: 1,
    pcrVolume: 1,
    optionShares: null,
    stockVolume: null,
    optionToStock: null,
    iv30: 0.3,
    ivPercentile: 50,
    flags: [],
    near: leg(t, near, after ? 0.9 : 0.3),
    next: leg(t, next, after ? 0.9 : nextIv),
  };
}

const hub = vi.hoisted(() => ({
  variant: "A" as "A" | "B",
  leaky: false,
  reply: null as null | ((url: URL) => { status: number; body: unknown } | null),
  requests: [] as URL[],
  client: null as unknown,
  bars: null as null | ((through: number, variant: "A" | "B", leaky: boolean) => Array<{ date: string; open: number; high: number; low: number; close: number; volume: number }>),
}));

/** Closes: 100, with a +4% step after each results date (−4% in variant B after D). */
function closes(through: number, variant: Variant, leaky: boolean) {
  const out: Array<{ date: string; open: number; high: number; low: number; close: number; volume: number }> = [];
  let price = 100;
  for (const t of SESSIONS) {
    if (!leaky && t > through) break;
    if (t > TODAY) break;
    const results = RESULTS.map(day).find((r) => r < t && r >= t - 3 * DAY && !out.some((bar) => Date.parse(bar.date) > r));
    if (results !== undefined) price *= t > D && variant === "B" ? 0.96 : 1.04;
    out.push({ date: new Date(t).toISOString(), open: price, high: price, low: price, close: price, volume: 1 });
  }
  return out;
}
hub.bars = closes;

function answer(url: URL): { status: number; body: unknown } {
  const scripted = hub.reply?.(url);
  if (scripted) return scripted;
  const to = hub.leaky ? TODAY + 200 * DAY : day(url.searchParams.get("to") ?? iso(TODAY));
  const from = day(url.searchParams.get("from") ?? "2022-01-03");
  if (url.pathname === "/v1/options/summary") {
    const symbol = url.searchParams.get("symbol")!;
    const days = ["SBIN", "NIFTY"].includes(symbol) ? SESSIONS.filter((t) => t >= from && t <= Math.min(to, TODAY)).map((t) => summary(symbol, t, hub.variant)) : [];
    return { status: 200, body: { symbol, from: iso(from), to: iso(to), knownFrom: "2022-01-03", knownFromDay: day("2022-01-03"), lastDate: iso(TODAY), lastDay: TODAY, days } };
  }
  if (url.pathname === "/v1/calendar") {
    return { status: 200, body: { from: iso(from), to: iso(to), tradingDays: SESSIONS.filter((t) => t >= from && t <= day(url.searchParams.get("to")!)).map(iso), holidays: [] } };
  }
  if (url.pathname === "/v1/results-calendar") {
    const symbol = url.searchParams.get("symbol");
    const listed = hub.variant === "B" ? [...RESULTS, "2025-07-11"] : RESULTS;
    const events = listed.filter((date) => day(date) >= from && day(date) <= to && (!symbol || symbol === "SBIN")).map((date) => ({ symbol: "SBIN", date, day: day(date), company: "State Bank of India", purpose: "Financial Results" }));
    return { status: 200, body: { from: iso(from), to: iso(to), fetchedAt: TODAY, events } };
  }
  return { status: 404, body: { error: "Not found.", code: "not_found" } };
}

vi.mock("@/server/providers/hub", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/server/providers/hub")>()), hubClient: () => hub.client }));
// Daily closes: the scripted ones (a leaky hub sends bars after the day too).
vi.mock("@/server/services/timeMachine", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/services/timeMachine")>()),
  dailyCandlesThrough: async (through: number) => hub.bars!(through, hub.variant, hub.leaky),
}));

function freshHub() {
  hub.requests = [];
  hub.client = new HubClient(
    { url: "http://hub.test", key: "mdh_test", timeoutMs: 5_000 },
    {
      sleep: async () => {},
      fetch: (async (input: RequestInfo | URL) => {
        const url = new URL(String(input));
        hub.requests.push(url);
        const { status, body } = answer(url);
        return new Response(JSON.stringify(body), { status });
      }) as typeof fetch,
    },
  );
}

async function service() {
  const global = globalThis as Record<string, unknown>;
  for (const key of ["hubOptions", "refCalendarSpans", "refSymbolResults"]) delete global[key];
  vi.resetModules();
  return import("./optionCone");
}

beforeEach(() => {
  hub.variant = "A";
  hub.leaky = false;
  hub.reply = null;
  freshHub();
});

describe("live", () => {
  it("gives the newest day's IV per expiry, the sessions to the last expiry and the results move", async () => {
    const { coneFor } = await service();
    const cone = await coneFor("SBIN", null, TODAY);
    expect(cone.status).toBe("ready");
    if (cone.status !== "ready") return;
    expect(cone.day).toBe(TODAY);
    expect(cone.expiries.map((expiry) => expiry.expiry)).toEqual(["2026-11-26", "2026-12-31"]);
    expect(cone.calendar).toBe(true);
    expect(cone.sessions).not.toContain(HOLIDAY);
    expect(cone.sessions.at(-1)).toBe(day("2026-12-31"));
    // Results on 4 Dec, between the expiries: the next expiry's 6% results premium comes back out.
    expect(cone.results?.day).toBe(day("2026-12-04"));
    expect(cone.results?.implied?.method).toBe("term");
    expect(cone.results?.implied?.pct).toBeCloseTo(6, 6);
    // The last eight results each moved +4% (close before → close after).
    expect(cone.results?.past).toHaveLength(8);
    expect(cone.results?.past.every((move) => Math.abs(move.pct - 4) < 1e-9)).toBe(true);
    expect(cone.results?.text).toBe("Options imply ±6.0% for results on 4 Dec; the last 8 results moved 4.0–4.0% (median 4.0%).");
    const results = hub.requests.find((url) => url.pathname === "/v1/results-calendar")!;
    expect(results.searchParams.get("symbol")).toBe("SBIN");
    expect(results.searchParams.get("to")).toBe("2026-12-31");
  });

  it("an index has cones but no results; a symbol without options or with nothing stored says so", async () => {
    const { coneFor } = await service();
    const index = await coneFor("NSE:NIFTY50-INDEX", null, TODAY);
    expect(index).toMatchObject({ status: "ready", symbol: "NIFTY", kind: "index", results: null });
    expect(hub.requests.some((url) => url.pathname === "/v1/results-calendar")).toBe(false);
    expect(await coneFor("SENSEX", null, TODAY)).toMatchObject({ status: "empty", message: expect.stringMatching(/no NSE options/) });
    expect(await coneFor("TINYCO", null, TODAY)).toMatchObject({ status: "empty", message: expect.stringMatching(/No option summaries for TINYCO/) });
    hub.reply = (url) => (url.pathname === "/v1/options/summary" ? { status: 503, body: { error: "Nothing stored yet.", code: "not_ready" } } : null);
    expect(await (await service()).coneFor("SBIN", null, TODAY)).toMatchObject({ status: "unavailable", reason: "not_ready" });
  });

  it("without the hub's calendar, weekdays stand in and the answer says so", async () => {
    hub.reply = (url) => (url.pathname === "/v1/calendar" ? { status: 404, body: { error: "Not found.", code: "not_found" } } : null);
    const { coneFor } = await service();
    const cone = await coneFor("SBIN", null, TODAY);
    expect(cone.status === "ready" && cone.calendar).toBe(false);
    expect(cone.status === "ready" && cone.sessions).toContain(HOLIDAY);
    expect(cone.status === "ready" && cone.notes.join(" ")).toMatch(/holidays aren't skipped/);
  });
});

describe("as of a past day, nothing after it", () => {
  async function asOfD(variant: Variant, leaky: boolean) {
    hub.variant = variant;
    hub.leaky = leaky;
    freshHub();
    const { coneFor } = await service();
    return { cone: await coneFor("SBIN", PAST, TODAY), requests: hub.requests };
  }

  it("answers the same whatever happened after D, and shows no upcoming results", async () => {
    const a = await asOfD("A", false);
    const b = await asOfD("B", true);
    expect(a.cone.status).toBe("ready");
    if (a.cone.status !== "ready") return;
    expect(a.cone.day).toBe(D);
    expect(a.cone.expiries.map((expiry) => expiry.expiry)).toEqual(["2025-06-26", "2025-07-31"]);
    expect(a.cone.results).toBeNull();
    expect(a.cone.notes.join(" ")).toMatch(/Upcoming results dates aren't known as of a past day/);
    expect(a.cone.asOf?.day).toBe(D);
    expect(b.cone).toEqual(a.cone);
    // The option summaries and results dates are asked up to D; only the calendar reaches the last expiry (sessions, not data).
    for (const url of a.requests) {
      if (url.pathname === "/v1/calendar") expect(url.searchParams.get("to")).toBe("2025-07-31");
      else expect(url.searchParams.get("to"), url.toString()).toBe(iso(D));
    }
  });

  it("past results moves as of D use only results and bars up to D", async () => {
    const { pastResultsMoves } = await import("@/core/options/resultsMove");
    const moves = pastResultsMoves(RESULTS.map(day), closes(TODAY, "B", true).map((bar) => ({ t: Date.parse(bar.date), c: bar.close })), D);
    expect(moves.at(-1)!.day).toBe(day("2025-05-09"));
    expect(moves.every((move) => move.afterDay <= D)).toBe(true);
  });
});
