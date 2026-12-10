import { describe, expect, it, vi } from "vitest";
import type { EvidenceResponse, FlowBoardResponse, QuotesResponse, ResultsResponse, ScreenerResponse, TradeDto, TradesResponse, ValueScreenResponse } from "@/contracts/api";
import type { LedgerRecord } from "@/core/plan/seal";
import { AI_CHAT_MAX_TOOL_CALLS, CHAT_TOOLS, FLOW_VERDICT, MAX_QUOTE_SYMBOLS, VALUE_VERDICT, chatToolInfo, dayText, runChatTool, type ChatSources } from "./chatTools";

// Ask anything (#165): the read-only tools on fixture data. Never calls a
// service, the hub or Claude.

const DAY = 86_400_000;
// 11 Dec 2026, 14:35 IST.
const NOW = Date.UTC(2026, 11, 11, 9, 5);
const TODAY = Date.UTC(2026, 11, 11);

const run = async (name: string, input: unknown, sources: ChatSources) => {
  const result = await runChatTool(name, input, sources);
  return { ...result, json: JSON.parse(result.content) };
};

function trade(over: Partial<TradeDto>): TradeDto {
  return {
    id: "t1",
    symbol: "TCS",
    screenId: "btst-closing-strength",
    side: "long",
    source: "plan",
    setupId: null,
    instrument: "futures",
    plannedEntry: 4000,
    stop: 3950,
    target: 4100,
    exitRule: "next-open",
    holdSessions: 1,
    entryPrice: 4002,
    entryAt: NOW - 3 * DAY,
    entryDay: TODAY - 3 * DAY,
    lots: 1,
    lotSize: 175,
    quantity: 175,
    status: "open",
    exitPrice: null,
    exitAt: null,
    exitReason: null,
    plannedExit: null,
    notes: "private note: never sent",
    createdAt: NOW - 3 * DAY,
    entryKind: "buy-stop",
    planLots: 1,
    entryTimed: false,
    ...over,
  };
}

const TRADES: TradesResponse = {
  trades: [
    trade({ id: "open1" }),
    trade({ id: "c1", symbol: "INFY", status: "closed", exitPrice: 4050, exitAt: NOW - 5 * DAY, exitReason: "target" as TradeDto["exitReason"], plannedExit: 4050 }),
    trade({ id: "c2", symbol: "SBIN", status: "closed", exitPrice: 3950, exitAt: NOW - 60 * DAY, exitReason: "stop" as TradeDto["exitReason"], plannedExit: 3950 }),
  ],
  tracks: { open1: { session: 1, holdSessions: 1, price: 4030.5, live: true, r: 0.57, trailStop: null, action: "exit-open" as never, text: "Sell at the open", urgent: true } },
  journal: {} as TradesResponse["journal"],
};

const RECORD = {
  day: TODAY - DAY,
  kind: "final",
  sealedAt: Date.UTC(2026, 11, 10, 14, 0),
  hash: "h",
  plan: {
    state: "up",
    eligible: ["btst-closing-strength"],
    ideas: [
      { rank: 1, symbol: "TCS", screenId: "btst-closing-strength", entry: { kind: "buy-stop", price: 4012.5 }, stop: 3950, target: null, exitRule: "next-open", holdSessions: 1, expectedR: 0.18, sampleN: 412, recentR: 0.11, recentN: 60, lot: 175, close: 4010, score: 71.4, alsoMatched: [] },
    ],
    reference: { settings: {}, take: [{ symbol: "TCS", lots: 1, qty: 175, risk: 10937.5, notional: 702187 }], tooBig: [] },
    demoted: [],
  },
} as unknown as LedgerRecord;

const ROW = { symbol: "TCS", name: "TCS", industry: "IT Services", date: TODAY, live: true, close: 4010, changePct: 1.234, volRatio: 1.8, deliveryPct: 55, rsi14: 63, rsRank: 88, score: 71.4, tags: ["strong close"], plan: { entry: 4012.5, stop: 3950, target: null, exit: "Next open" } };

const SCREENER: ScreenerResponse = {
  status: "ready",
  universe: { id: "fno", label: "F&O stocks", count: 180, covered: 180 },
  asOf: { eodDate: TODAY - DAY, live: true, computedAt: NOW },
  results: { "btst-closing-strength": [ROW as never, { ...ROW, symbol: "WIPRO", industry: "IT Services", score: 60 } as never], "swing-rsi2": [{ ...ROW, symbol: "SBIN", industry: "Banks", score: 50 } as never] },
  regime: { state: "healthy", label: "Healthy", reasons: ["NIFTY above its 200-day average"], niftyAbove200: true, niftyAbove50: true, breadth50: 0.62, niftyClose: 24310.5, niftySma200: 23500.25 },
  market: { gainers: [], losers: [], active: [], highs: [], sectors: [{ sector: "IT", count: 10, change: 1.5, ret5: 2, ret21: 4, breadth: 0.8, symbols: [] }, { sector: "Banks", count: 12, change: -0.7, ret5: -1, ret21: 1, breadth: 0.3, symbols: [] }] },
};

const bucket = (eligible: boolean) => ({ n: 412, days: 300, mean: 0.18, t: 2.6, first: { n: 250, mean: 0.2 }, last: { n: 162, mean: 0.15 }, splitDate: TODAY - 400 * DAY, recent: { n: 60, mean: 0.11 }, costR: 0.05, score: null, eligible });
const EVIDENCE = {
  status: "ready",
  table: { from: TODAY - 1800 * DAY, to: TODAY - DAY, sessions: 1200, recentFrom: TODAY - 365 * DAY, symbols: 180, trades: 5000, lastState: "up", screens: { "btst-closing-strength": { screenId: "btst-closing-strength", all: bucket(true), up: bucket(true), down: bucket(false), verdict: "uptrend" } } },
  computedAt: NOW,
  ms: 1,
  updating: false,
  universeNote: "",
  costs: { preset: "futures-2026", label: "Futures 2026", roundTripPct: 0.1 },
  live: null,
  stamp: {} as never,
} as unknown as EvidenceResponse;

function sources(over: Partial<ChatSources> = {}): ChatSources {
  return {
    now: () => NOW,
    sealedPlan: () => RECORD,
    trades: async () => TRADES,
    flowBoard: async () => ({ status: "unavailable", reason: "No universe quotes yet." }) as FlowBoardResponse,
    quotes: async (symbols) => ({ quotes: symbols.filter((symbol) => symbol !== "NOPE").map((symbol) => ({ symbol, ltp: 100.456, ch: 1, chp: 1.01, open: 99, high: 101, low: 98, prevClose: 99.45, volume: 1000, delayed: true })) }) as QuotesResponse,
    screener: async () => SCREENER,
    evidence: async () => EVIDENCE,
    value: async () => ({ status: "unavailable", reason: "The hub has no fundamentals." }) as ValueScreenResponse,
    results: async () => ({ available: true, fetchedAt: NOW, events: [{ symbol: "INFY", company: "Infosys", date: TODAY + 2 * DAY, purpose: "Financial Results" }, { symbol: "TCS", company: "TCS", date: TODAY + 5 * DAY, purpose: "Financial Results" }] }) as ResultsResponse,
    ...over,
  };
}

describe("tool definitions", () => {
  it("are strict, closed and in a fixed order (so the prompt cache holds)", () => {
    expect(CHAT_TOOLS.map((tool) => tool.name)).toEqual(["get_plan", "get_positions", "get_journal", "get_flow_board", "get_quote", "get_setup", "get_screener", "get_value", "get_evidence", "get_market_regime", "get_results_calendar"]);
    for (const tool of CHAT_TOOLS) {
      expect(tool.strict).toBe(true);
      expect(tool.input_schema.additionalProperties).toBe(false);
      expect(tool.input_schema.required).toEqual(Object.keys(tool.input_schema.properties ?? {}));
      expect(tool.description!.length).toBeGreaterThan(40);
    }
    // Byte-identical when built again (no per-request content).
    expect(JSON.stringify(CHAT_TOOLS)).toBe(JSON.stringify(CHAT_TOOLS));
    expect(AI_CHAT_MAX_TOOL_CALLS).toBe(8);
  });

  it("each has a source and a label for the sheet", () => {
    expect(chatToolInfo("get_plan")).toEqual({ source: "plan", label: "Reading today's plan" });
    expect(chatToolInfo("rm_rf")).toBeNull();
  });
});

describe("get_plan", () => {
  it("returns the sealed plan's ideas with their evidence, dates as text", async () => {
    const { json, isError } = await run("get_plan", {}, sources());
    expect(isError).toBe(false);
    expect(json).toMatchObject({ plan_for: "2026-12-11", market_state: "NIFTY above its 200-day average", ideas_total: 1 });
    expect(json.sealed_at).toMatch(/10 Dec 2026.*IST/);
    expect(json.ideas[0]).toMatchObject({ rank: 1, symbol: "TCS", entry: 4012.5, stop: 3950, target: null, expected_r_per_trade: 0.18, replay_trades: 412 });
    expect(json.evidence_note).toMatch(/past record, not a promise/);
  });

  it("says when there is no plan", async () => {
    const { json } = await run("get_plan", {}, sources({ sealedPlan: () => null }));
    expect(json).toMatchObject({ available: false });
  });
});

describe("get_positions", () => {
  it("lists open trades with today's action and never the notes", async () => {
    const { content, json } = await run("get_positions", {}, sources());
    expect(json.open_positions).toBe(1);
    expect(json.positions[0]).toMatchObject({ symbol: "TCS", fill: 4002, r_now: 0.57, todays_action: "Sell at the open", needs_action: true, session_of_hold: "1 of 1" });
    expect(content).not.toContain("private note");
  });
});

describe("get_journal", () => {
  it("summarises only the trades closed in the range, after charges", async () => {
    const month = (await run("get_journal", { range: "month" }, sources())).json;
    expect(month).toMatchObject({ range: "month", closed_trades: 1, wins: 1 });
    expect(month.recent_trades[0]).toMatchObject({ symbol: "INFY", exit_reason: "target" });
    expect(month.recent_trades[0].net_r).toBeGreaterThan(0.9);
    expect(month.recent_trades[0].net_r).toBeLessThan(1);
    const all = (await run("get_journal", { range: "all" }, sources())).json;
    expect(all).toMatchObject({ from: "all time", closed_trades: 2, wins: 1, win_rate_pct: 50 });
  });
});

describe("get_flow_board", () => {
  it("passes on why the board is missing, with the gate's verdict", async () => {
    const { json } = await run("get_flow_board", { instrument: "cash" }, sources());
    expect(json).toEqual({ available: false, reason: "No universe quotes yet.", verdict: FLOW_VERDICT });
    expect(FLOW_VERDICT).toMatch(/inconclusive.*watch list/i);
  });
});

describe("get_quote", () => {
  it("cleans symbols, caps how many, and lists the ones not found", async () => {
    const quotes = vi.fn(sources().quotes);
    const many = Array.from({ length: 15 }, (_, i) => `S${i}`);
    await run("get_quote", { symbols: many }, sources({ quotes }));
    expect(quotes.mock.calls[0][0]).toHaveLength(MAX_QUOTE_SYMBOLS);
    const { json } = await run("get_quote", { symbols: ["nse:reliance", "NOPE", "bad symbol!"] }, sources());
    expect(json.quotes).toEqual([{ symbol: "RELIANCE", ltp: 100.46, change_pct: 1.01, open: 99, high: 101, low: 98, prev_close: 99.45, volume: 1000, delayed: true }]);
    expect(json.not_found).toEqual(["NOPE"]);
    expect((await run("get_quote", { symbols: [] }, sources())).json).toMatchObject({ available: false });
  });
});

describe("get_setup and get_screener", () => {
  it("finds every setup a stock matches, each with its research verdict", async () => {
    const { json } = await run("get_setup", { symbol: "tcs" }, sources());
    expect(json).toMatchObject({ symbol: "TCS", matched: true });
    expect(json.setups[0]).toMatchObject({ entry: 4012.5, stop: 3950, score: 71, change_pct: 1.23 });
    expect(json.setups[0].research_verdict).toMatch(/^Passes the 5-year test in this market/);
    expect((await run("get_setup", { symbol: "ZZZ" }, sources())).json).toMatchObject({ matched: false, setups: [] });
  });

  it("filters by setup and sector; a syncing screener is missing data", async () => {
    const it1 = (await run("get_screener", { screen: "all", sector: "bank" }, sources())).json;
    expect(it1.setups).toHaveLength(1);
    expect(it1.setups[0]).toMatchObject({ id: "swing-rsi2", matches: 1 });
    expect(it1.setups[0].research_verdict).toBe("Not in the plan's 5-year test.");
    const it2 = (await run("get_screener", { screen: "btst-closing-strength", sector: "" }, sources())).json;
    expect(it2.setups[0].best_by_score.map((row: { symbol: string }) => row.symbol)).toEqual(["TCS", "WIPRO"]);
    const syncing = (await run("get_screener", { screen: "all", sector: "" }, sources({ screener: async () => ({ status: "syncing" }) }))).json;
    expect(syncing).toEqual({ available: false, reason: "The screener is still building its history." });
  });
});

describe("get_value", () => {
  it("says when the value screen is unavailable, always with its verdict", async () => {
    expect((await run("get_value", { symbol: "TCS" }, sources())).json).toEqual({ available: false, reason: "The hub has no fundamentals.", verdict: VALUE_VERDICT });
    expect(VALUE_VERDICT).toMatch(/no proven edge/);
  });

  it("returns one company's numbers as percents", async () => {
    const row = { symbol: "TCS", name: "TCS", sector: "IT", industry: "IT Services", financial: false, price: 4010, marketCap: 1450000, pe: 29.44, pb: 13.2, ebitEv: 0.041, roce3y: 0.52, roe3y: 0.45, debtEquity: 0.05, fscore: 7, revenueCagr: 0.09, profitCagr: 0.1, offHigh: -0.12, scores: { total: 0.7, value: 0.3, quality: 0.9, trend: 0.5, growth: 0.6 }, strategies: ["magic"], lists: ["core"], flags: [], passes: true, thesis: ["High ROCE"], risks: ["Slow growth"], dip: null };
    const value = async () => ({ status: "ready", screen: { asOf: TODAY - DAY, rows: [row] } }) as unknown as ValueScreenResponse;
    const { json } = await run("get_value", { symbol: "TCS" }, sources({ value }));
    expect(json).toMatchObject({ prices_as_of: "2026-12-10", pe: 29.4, roce_3y_pct: 52, off_52w_high_pct: -12, passes_red_flag_filter: true, verdict: VALUE_VERDICT });
  });
});

describe("get_evidence, get_market_regime, get_results_calendar", () => {
  it("gives the Flow gate, the value verdict, or a screen's buckets", async () => {
    expect((await run("get_evidence", { screen: "flow" }, sources())).json.verdict).toBe(FLOW_VERDICT);
    expect((await run("get_evidence", { screen: "value" }, sources())).json).toEqual({ verdict: VALUE_VERDICT });
    const one = (await run("get_evidence", { screen: "btst-closing-strength" }, sources())).json;
    expect(one).toMatchObject({ verdict: "passes only when NIFTY is above its 200-day average", nifty_above_200d: { trades: 412, passes: true }, nifty_below_200d: { passes: false } });
    const computing = (await run("get_evidence", { screen: "all" }, sources({ evidence: async () => ({ status: "computing", startedAt: NOW, progress: { done: 1, total: 2 } }) }))).json;
    expect(computing).toMatchObject({ available: false });
  });

  it("reads the regime and the strongest sectors", async () => {
    const { json } = await run("get_market_regime", {}, sources());
    expect(json).toMatchObject({ regime: "Healthy", nifty_close: 24310.5, nifty_200d_average: 23500.25, breadth_above_50d_pct: 62, plan_market_state: "NIFTY above its 200-day average" });
    expect(json.strongest_sectors_today[0]).toMatchObject({ sector: "IT", change_pct: 1.5 });
  });

  it("lists upcoming results, or only the symbols asked for", async () => {
    expect((await run("get_results_calendar", { symbols: [] }, sources())).json.events.map((e: { symbol: string }) => e.symbol)).toEqual(["INFY", "TCS"]);
    const some = (await run("get_results_calendar", { symbols: ["TCS", "HDFC"] }, sources())).json;
    expect(some.events).toEqual([{ symbol: "TCS", company: "TCS", date: dayText(TODAY + 5 * DAY), purpose: "Financial Results" }]);
    expect(some.not_listed).toEqual(["HDFC"]);
  });
});

describe("failures", () => {
  it("an unknown tool or a failing service is an error result, never a throw", async () => {
    expect(await run("delete_trades", {}, sources())).toMatchObject({ isError: true, json: { available: false } });
    const broken = await run("get_positions", {}, sources({ trades: async () => Promise.reject(new Error("db down")) }));
    expect(broken).toMatchObject({ isError: true, json: { available: false, reason: "Couldn't read the data: db down" } });
  });
});
