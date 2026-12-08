import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { CompanyStatements } from "@/core/value/inputs";
import golden from "@/test/fixtures/valueGolden.json";
import { HubClient } from "@/server/providers/hub/client";

// /api/value's service against a scripted Market Data Hub (the real HubClient
// over a fake fetch, answering with market-data-hub#66's shapes) built from
// the golden fixture's 10 real companies:
//
//  - a hub with the fundamentals endpoints gives a ready screen, and the
//    requests are the contract's (statements and liquidity as of the session,
//    bars as traded, 5 years);
//  - a hub without them (404) answers `unavailable` with what to do;
//  - a Time Machine day asks for that day only, and a finished screen is read
//    back from disk instead of being rebuilt.

const g = golden as unknown as { asOf: number; liquidity: Array<{ symbol: string }>; companies: CompanyStatements[]; days: number[]; closes: Record<string, Array<number | null>>; benchmark: Array<number | null> };
const iso = (t: number) => new Date(t).toISOString().slice(0, 10);
const SESSION = iso(g.asOf);
const candles = (values: Array<number | null>, from: number, to: number) => values.flatMap((c, i) => (c === null || g.days[i] < from || g.days[i] > to ? [] : [{ t: g.days[i], o: c, h: c, l: c, c, v: 1000 }]));

let withFundamentals = true;
const requests: URL[] = [];

function reply(url: URL): { status: number; body: unknown } {
  const p = url.pathname;
  const q = url.searchParams;
  if (!withFundamentals && (p.startsWith("/v1/fundamentals") || p === "/v1/market/liquidity")) return { status: 404, body: { error: "not found", code: "not_found" } };
  const asOf = q.get("asOf") ?? SESSION;
  switch (p) {
    case "/v1/market/liquidity":
      return { status: 200, body: { asOf: asOf > SESSION ? SESSION : asOf, rows: g.liquidity } };
    case "/v1/fundamentals/latest":
      return {
        status: 200,
        body: {
          asOf,
          companies: g.companies.map((c) => ({
            ...c,
            fetchedAt: iso(c.fetchedAt!),
            currency: "INR",
            reportedIn: "INR",
            annual: c.annual.map((period) => ({ ...period, end: iso(period.end), availableFrom: iso(period.availableFrom) })),
            quarterly: c.quarterly.map((period) => ({ ...period, end: iso(period.end), availableFrom: iso(period.availableFrom) })),
          })),
        },
      };
    case "/v1/candles/batch": {
      const from = Number(q.get("from"));
      const to = Number(q.get("to"));
      const series: Record<string, unknown> = {};
      for (const symbol of q.get("symbols")!.split(",")) {
        const values = symbol === "NIFTY500" ? g.benchmark : g.closes[symbol];
        if (values) series[symbol] = { complete: true, coverage: null, candles: candles(values, from, to) };
      }
      return { status: 200, body: { tf: "1d", adjust: q.get("adjust"), from, to, series, queued: [], unknown: [] } };
    }
    case "/v1/adjustments/batch":
      return { status: 200, body: { derivedAt: 0, series: Object.fromEntries(q.get("symbols")!.split(",").map((symbol) => [symbol, { current: symbol, factors: [] }])) } };
    case "/v1/corporate-actions":
      return { status: 200, body: { asOf: SESSION, actions: [{ symbol: "VEDL", exDate: "2026-05-01", exDay: Date.UTC(2026, 4, 1), purpose: "DEMERGER", kinds: ["demerger"], ratio: null }] } };
    case "/v1/indices/valuations":
      return { status: 200, body: { series: { "Nifty 50": { days: g.days.map(iso), pe: g.days.map((_, i) => 18 + (i % 7)), pb: g.days.map(() => 3.5), dy: g.days.map(() => 1.2) } } } };
    default:
      return { status: 404, body: { error: "not found", code: "not_found" } };
  }
}

const client = new HubClient(
  { url: "http://hub.test", key: "k", timeoutMs: 5_000 },
  {
    fetch: (async (input: RequestInfo | URL) => {
      const url = new URL(String(input));
      requests.push(url);
      const { status, body } = reply(url);
      return new Response(JSON.stringify(body), { status });
    }) as typeof fetch,
    sleep: async () => undefined,
  },
);

vi.mock("@/server/providers/hub", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/server/providers/hub")>()), hubClient: () => client }));

const cacheDir = mkdtempSync(path.join(tmpdir(), "tradex-value-"));
vi.stubEnv("VALUE_CACHE_DIR", cacheDir);
afterAll(() => {
  rmSync(cacheDir, { recursive: true, force: true });
  vi.unstubAllEnvs();
});

const load = () => import("./valueScreen");

/** Asks until the build is done (it runs in the background). */
async function settle(ask: () => Promise<import("@/contracts/api").ValueScreenResponse>) {
  for (let i = 0; i < 50; i += 1) {
    const answer = await ask();
    if (answer.status !== "syncing") return answer;
  }
  throw new Error("still syncing");
}

beforeEach(async () => {
  (await load()).resetValueScreen();
  requests.length = 0;
  withFundamentals = true;
});

describe("value screen service", () => {
  it("builds a ready screen from the hub, asking for what the contract says", async () => {
    const { valueScreen } = await load();
    const answer = await settle(() => valueScreen(null));
    expect(answer.status).toBe("ready");
    if (answer.status !== "ready") return;
    expect(answer.screen.asOf).toBe(g.asOf);
    expect(answer.screen.rows).toHaveLength(10);
    expect(answer.screen.rows.find((row) => row.symbol === "VEDL")!.flags).toContain("restructured");
    expect(answer.screen.indices.map((index) => index.name)).toEqual(["Nifty 50"]);
    expect(answer.screen.factors.map((factor) => factor.name)).toEqual(["Nifty 500"]);
    expect(answer.screen.notes.join(" ")).toMatch(/no price history for/);
    const paths = requests.map((url) => url.pathname);
    expect(paths.slice(0, 2)).toEqual(["/v1/market/liquidity", "/v1/fundamentals/latest"]);
    expect(requests.find((url) => url.pathname === "/v1/fundamentals/latest")!.searchParams.get("asOf")).toBe(SESSION);
    const batch = requests.find((url) => url.pathname === "/v1/candles/batch")!;
    expect(batch.searchParams.get("adjust")).toBe("none");
    expect((g.asOf - Number(batch.searchParams.get("from"))) / 86_400_000).toBeGreaterThan(5 * 365);
    expect(readdirSync(cacheDir)).toContain(`${SESSION}.json`);
  });

  it("reads a finished screen back from disk instead of rebuilding it", async () => {
    const { valueScreen, resetValueScreen } = await load();
    await settle(() => valueScreen(null));
    resetValueScreen();
    requests.length = 0;
    const again = await settle(() => valueScreen(null));
    expect(again.status).toBe("ready");
    expect(requests.map((url) => url.pathname)).toEqual(["/v1/market/liquidity"]);
  });

  it("asks for a Time Machine day's statements and bars only", async () => {
    const { valueScreen } = await load();
    const day = Date.UTC(2026, 5, 1);
    const answer = await settle(() => valueScreen({ day, requested: day, snapped: false, note: null }));
    expect(answer.status).toBe("ready");
    if (answer.status !== "ready") return;
    expect(answer.screen.asOf).toBeLessThanOrEqual(day);
    expect(answer.screen.notes[0]).toMatch(/^Time Machine/);
    expect(requests.find((url) => url.pathname === "/v1/fundamentals/latest")!.searchParams.get("asOf")).toBe("2026-06-01");
    for (const url of requests.filter((u) => u.pathname === "/v1/candles/batch")) expect(Number(url.searchParams.get("to"))).toBeLessThanOrEqual(day);
  });

  it("says what to do when the hub has no fundamentals", async () => {
    withFundamentals = false;
    const { valueScreen } = await load();
    const answer = await settle(() => valueScreen({ day: Date.UTC(2026, 0, 5), requested: Date.UTC(2026, 0, 5), snapped: false, note: null }));
    expect(answer).toEqual({ status: "unavailable", reason: expect.stringMatching(/update the hub.*hub data fundamentals import/) });
  });
});

describe("adjusted bars for the value screen", () => {
  it("scales prices by later split factors and volume by their inverse, keeping delivery % (the Dip finder reads highs, lows and volume)", async () => {
    const { adjustedCloses } = await load();
    const bars = [
      { t: 1, o: 200, h: 210, l: 190, c: 200, v: 1_000, dp: 40 },
      { t: 3, o: 100, h: 105, l: 95, c: 102, v: 2_000 },
    ];
    expect(adjustedCloses(bars, [{ day: 2, factor: 0.5 }])).toEqual([
      { t: 1, c: 100, h: 105, l: 95, v: 2_000, dp: 40 },
      { t: 3, c: 102, h: 105, l: 95, v: 2_000 },
    ]);
  });
});
