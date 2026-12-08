import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CompanyStatements } from "@/core/value/inputs";
import golden from "@/test/fixtures/valueGolden.json";
import { HubClient } from "@/server/providers/hub/client";

// /api/value/company's service against a scripted Market Data Hub (the real
// HubClient over a fake fetch) holding the golden fixture's 10 real companies:
// a known symbol gives its history (asking /v1/fundamentals for that day and
// bars as traded), an unknown one says so, a hub without the endpoint says what
// to do, and answers are kept.

const g = golden as unknown as { asOf: number; companies: CompanyStatements[]; days: number[]; closes: Record<string, Array<number | null>> };
const iso = (t: number) => new Date(t).toISOString().slice(0, 10);
let withFundamentals = true;
const requests: URL[] = [];

function reply(url: URL): { status: number; body: unknown } {
  const q = url.searchParams;
  if (url.pathname === "/v1/fundamentals") {
    if (!withFundamentals) return { status: 404, body: { error: "not found", code: "not_found" } };
    const asOf = q.get("asOf") ?? iso(g.asOf);
    const asked = q.get("symbols")!.split(",");
    const found = g.companies.filter((c) => asked.includes(c.symbol));
    const periods = (list: CompanyStatements["annual"]) => list.filter((p) => iso(p.availableFrom) <= asOf).map((p) => ({ end: iso(p.end), availableFrom: iso(p.availableFrom), estimated: true, values: p.values }));
    return { status: 200, body: { asOf, companies: found.map((c) => ({ ...c, fetchedAt: iso(c.fetchedAt!), currency: "INR", reportedIn: "INR", annual: periods(c.annual), quarterly: periods(c.quarterly) })), missing: asked.filter((s) => !found.some((c) => c.symbol === s)) } };
  }
  if (url.pathname === "/v1/candles/batch") {
    const symbol = q.get("symbols")!;
    const candles = (g.closes[symbol] ?? []).flatMap((c, i) => (c === null ? [] : [{ t: g.days[i], o: c, h: c, l: c, c, v: 1, dp: 50 }]));
    return { status: 200, body: { tf: "1d", adjust: q.get("adjust"), from: 0, to: 0, series: { [symbol]: { complete: true, coverage: null, candles } }, queued: [], unknown: [] } };
  }
  if (url.pathname === "/v1/adjustments/batch") return { status: 200, body: { derivedAt: 0, series: { [q.get("symbols")!]: { current: q.get("symbols"), factors: [] } } } };
  return { status: 404, body: { error: "not found", code: "not_found" } };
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

const load = () => import("./valueCompany");
const past = { day: g.asOf, requested: g.asOf, snapped: false, note: null };

beforeEach(async () => {
  (await load()).resetValueCompany();
  requests.length = 0;
  withFundamentals = true;
});

describe("value company service", () => {
  it("gives a company's statements and monthly P/E as of a day, and keeps the answer", async () => {
    const { valueCompany } = await load();
    const answer = await valueCompany("tcs", past);
    expect(answer.status).toBe("ready");
    if (answer.status !== "ready") return;
    const company = answer.company;
    expect(company.symbol).toBe("TCS");
    expect(company.annual.length).toBeGreaterThanOrEqual(3);
    expect(company.annual.map((year) => year.end)).toEqual([...company.annual.map((year) => year.end)].sort((a, b) => a - b));
    expect(company.annual.at(-1)!.revenue).toBeGreaterThan(100_000);
    expect(company.annual.every((year) => year.estimated)).toBe(true);
    expect(company.peHistory.length).toBeGreaterThan(30);
    expect(company.peHistory.at(-1)!.pe).toBeGreaterThan(10);
    expect(company.peHistory.at(-1)!.pe).toBeLessThan(40);
    expect(requests.find((url) => url.pathname === "/v1/fundamentals")!.searchParams.get("asOf")).toBe(iso(g.asOf));
    expect(requests.find((url) => url.pathname === "/v1/candles/batch")!.searchParams.get("adjust")).toBe("none");
    requests.length = 0;
    expect(await valueCompany("TCS", past)).toEqual(answer);
    expect(requests).toEqual([]);
  });

  it("says when the hub has no statements for the symbol, or no such endpoint", async () => {
    const { valueCompany } = await load();
    expect(await valueCompany("NOPE", past)).toEqual({ status: "unavailable", reason: expect.stringMatching(/no statements for NOPE/) });
    expect(await valueCompany("bad symbol!", past)).toEqual({ status: "error", error: expect.any(String) });
    withFundamentals = false;
    expect(await valueCompany("INFY", past)).toEqual({ status: "unavailable", reason: expect.stringMatching(/hub data fundamentals import/) });
  });
});
