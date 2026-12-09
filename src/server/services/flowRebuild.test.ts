import { describe, expect, it, vi } from "vitest";
import { replaySessionStart } from "@/core/flow/replay";
import type { HubClient } from "@/server/providers/hub";

// Replay of an unrecorded day (issue #133): the cache, the eligibility rule, and a rebuild from a
// fake hub, which must use point-in-time facts and never let a board see a later bar.

vi.mock("@/server/providers/referenceHistory", () => ({
  calendarBetween: async () => [Date.UTC(2026, 5, 11), Date.UTC(2026, 5, 12), Date.UTC(2026, 5, 15)],
  banHistory: async () => ({ byDay: new Map([[Date.UTC(2026, 5, 12), ["OLDB"]]]), knownFrom: Date.UTC(2026, 0, 1) }),
  lotHistory: async () => ({ changes: new Map([["A", [{ day: Date.UTC(2026, 0, 1), lot: 500 }, { day: Date.UTC(2026, 6, 1), lot: 250 }]]]), knownFrom: null, lastDay: null }),
  renames: async () => [{ day: Date.UTC(2026, 8, 1), oldSymbol: "OLDB", newSymbol: "B" }],
}));
vi.mock("@/server/providers/universe", () => ({
  getUniverse: async () => [{ symbol: "A", name: "A", industry: "Banks" }, { symbol: "B", name: "B", industry: "IT" }, { symbol: "NEW", name: "N", industry: "IT" }],
}));

const { RebuildCache, rebuildBlocked, minuteIndexAt, lotOn, withLaterNames, rebuildDay, rebuiltBoardAt, RebuildUnavailable } = await import("./flowRebuild");

const DAY = 86_400_000;
const day = Date.UTC(2026, 5, 12);
const start = replaySessionStart(day);
const at = (hhmm: string) => start + (Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3)) - 555) * 60_000;
const ist = (iso: string, hhmm: string) => Date.parse(`${iso}T${hhmm}:00+05:30`);

describe("rebuild eligibility and lookup", () => {
  it("rebuilds only completed sessions of the last year", () => {
    expect(rebuildBlocked(day, ist("2026-06-12", "15:00"))).toMatch(/isn't over/);
    expect(rebuildBlocked(day, ist("2026-06-12", "15:40"))).toBeNull();
    expect(rebuildBlocked(day + DAY, ist("2026-06-12", "15:40"))).toMatch(/isn't over/);
    expect(rebuildBlocked(day, ist("2027-06-11", "10:00"))).toBeNull();
    expect(rebuildBlocked(day, ist("2027-06-14", "10:00"))).toMatch(/one year/);
  });

  it("finds the board at or before a time", () => {
    expect(minuteIndexAt([10, 20, 30], 5)).toBe(-1);
    expect(minuteIndexAt([10, 20, 30], 20)).toBe(1);
    expect(minuteIndexAt([10, 20, 30], 29)).toBe(1);
    expect(minuteIndexAt([10, 20, 30], 99)).toBe(2);
  });

  it("reads the lot in force and joins later ticker names", () => {
    expect(lotOn([{ day: 1, lot: 500 }, { day: 10, lot: 250 }], 9)).toBe(500);
    expect(lotOn([{ day: 1, lot: 500 }, { day: 10, lot: 250 }], 10)).toBe(250);
    expect(lotOn(undefined, 10)).toBeNull();
    expect(withLaterNames(["X"], [{ oldSymbol: "X", newSymbol: "Y" }, { oldSymbol: "Y", newSymbol: "Z" }]).sort()).toEqual(["X", "Y", "Z"]);
  });
});

describe("RebuildCache", () => {
  const fake = (instrument: "cash" | "futures", d: number) => ({ instrument, day: d, minutes: [], boards: [], note: "" });

  it("builds a day once for concurrent requests and keeps the most recent days", async () => {
    const build = vi.fn(async (instrument: "cash" | "futures", d: number) => fake(instrument, d));
    const cache = new RebuildCache(build, 2);
    const [a, b] = await Promise.all([cache.get("cash", 1), cache.get("cash", 1)]);
    expect(a).toBe(b);
    expect(build).toHaveBeenCalledTimes(1);
    await cache.get("cash", 2);
    await cache.get("cash", 1); // 1 is now the most recent
    await cache.get("futures", 1); // evicts 2
    expect(cache.size).toBe(2);
    expect([cache.has("cash", 1), cache.has("cash", 2), cache.has("futures", 1)]).toEqual([true, false, true]);
    await cache.get("cash", 2);
    expect(build).toHaveBeenCalledTimes(4);
  });

  it("does not keep a failed build", async () => {
    let fail = true;
    const cache = new RebuildCache(async (instrument, d) => {
      if (fail) throw new Error("hub down");
      return fake(instrument, d);
    });
    await expect(cache.get("cash", 1)).rejects.toThrow("hub down");
    expect(cache.size).toBe(0);
    fail = false;
    await expect(cache.get("cash", 1)).resolves.toMatchObject({ day: 1 });
  });
});

// ── a rebuild from a fake hub ────────────────────────────────────────────────

const bar = (t: number, o: number, h: number, l: number, c: number, v = 1000) => ({ t, o, h, l, c, v });
const prevStart = replaySessionStart(day - DAY);
const prior = Array.from({ length: 75 }, (_, i) => bar(prevStart + i * 300_000, 100, 100.15, 99.95, 100));
const session = [
  bar(at("09:15"), 100, 100.3, 99.9, 100.2),
  bar(at("09:20"), 100.2, 100.4, 100.0, 100.1),
  bar(at("09:25"), 100.1, 100.5, 100.0, 100.4),
  bar(at("09:30"), 100.4, 101.6, 100.4, 101.5, 5000),
  ...Array.from({ length: 71 }, (_, i) => bar(at("09:35") + i * 300_000, 101.5, 101.55, 101.35, 101.45)),
];
const dailyBars = Array.from({ length: 60 }, (_, i) => ({ t: day - (60 - i) * DAY, o: 99, h: 101, l: 97, c: 100, v: 1e6, dp: null }));

function fakeHub(fiveMinute: Record<string, ReturnType<typeof bar>[]>, members: string[] | null = ["A", "B"]) {
  const calls: string[] = [];
  const hub = {
    foMembers: async () => ({ from: "", to: "", days: members ? [{ date: "2026-06-12", day, symbols: members }] : [] }),
    corporateActions: async () => ({ actions: [{ symbol: "A", exDate: "2026-06-12", exDay: day, purpose: "Dividend", kinds: [], ratio: null }] }),
    resultsCalendar: async (from: string, to: string) => {
      calls.push(`results ${from} ${to}`);
      return { from, to, fetchedAt: 0, events: [] };
    },
    candlesBatch: async (symbols: string[]) => ({ series: Object.fromEntries(symbols.map((s) => [s, { candles: s === "NIFTY" ? [] : dailyBars }])) }),
    get: async (path: string, query: { symbol: string; to: number; storedOnly?: number }) => {
      calls.push(`${path} ${query.symbol} storedOnly=${query.storedOnly}`);
      return { candles: (fiveMinute[query.symbol] ?? []).filter((b) => b.t <= query.to) };
    },
  };
  return { hub: hub as unknown as HubClient, calls };
}

describe("rebuildDay", () => {
  it("rebuilds every 5-minute boundary with the day's facts", async () => {
    const { hub, calls } = fakeHub({ A: [...prior, ...session], B: [...prior, ...session.slice(1)] });
    const rebuilt = await rebuildDay(hub, "cash", day);
    expect(rebuilt.minutes).toHaveLength(72);
    expect(rebuilt.minutes[0]).toBe(at("09:20"));
    expect(rebuilt.minutes.at(-1)).toBe(at("15:15"));
    // 5-minute bars only from the store, never the broker; results up to the next session.
    expect(calls.filter((c) => c.startsWith("/v1/candles")).every((c) => c.endsWith("storedOnly=1"))).toBe(true);
    expect(calls).toContain("results 2026-06-12 2026-06-15");
    expect(rebuilt.note).toMatch(/Rebuilt from 5-minute bars/);
    expect(rebuilt.note).toMatch(/1 of 2 F&O stocks had 5-minute bars/);
    expect(rebuilt.note).toMatch(/NIFTY unknown/);
    const last = rebuiltBoardAt(rebuilt, at("15:30"))!;
    expect(last.asOf).toBe(at("15:15"));
    expect(last.mode).toBe("watch");
    const row = last.bull.find((r) => r.symbol === "A");
    // The ex-date is known point in time, so A is held back as an event, and B (OLDB's ban, joined) has no open.
    expect(row?.status.kind === "watch" && row.status.reasons.some((r) => r.code === "event")).toBe(true);
    expect(rebuiltBoardAt(rebuilt, at("09:19"))).toBeNull();
  });

  it("never lets a board see a later bar", async () => {
    const full = await rebuildDay(fakeHub({ A: [...prior, ...session] }).hub, "cash", day);
    const cut = at("10:30");
    const truncated = await rebuildDay(fakeHub({ A: [...prior, ...session.filter((b) => b.t + 300_000 <= cut)] }).hub, "cash", day);
    const before = full.minutes.filter((t) => t <= cut);
    expect(before.length).toBe(15);
    for (const time of before) expect(rebuiltBoardAt(truncated, time)).toEqual(rebuiltBoardAt(full, time));
  });

  it("says so when the hub has no bars, and falls back to today's F&O list when that day's isn't stored", async () => {
    await expect(rebuildDay(fakeHub({}).hub, "cash", day)).rejects.toBeInstanceOf(RebuildUnavailable);
    const rebuilt = await rebuildDay(fakeHub({ NEW: [...prior, ...session] }, null).hub, "cash", day);
    expect(rebuilt.note).toMatch(/today's list was used/);
    await expect(rebuildDay(fakeHub({}).hub, "cash", Date.UTC(2026, 5, 13))).rejects.toThrow(/not an NSE trading day/);
  });
});
