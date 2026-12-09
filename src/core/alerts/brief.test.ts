import { describe, expect, it } from "vitest";
import { briefDate, briefPushBody, briefTelegramText, composeBrief, type BriefInput } from "./brief";

const DAY = Date.UTC(2026, 11, 7);
const PREV = Date.UTC(2026, 11, 4);

const fixture = (over: Partial<BriefInput> = {}): BriefInput => ({
  now: DAY + 3 * 3_600_000,
  day: DAY,
  tradingDay: true,
  calendarKnown: true,
  previousTradingDay: PREV,
  plan: {
    day: PREV,
    kind: "final",
    sealedAt: PREV + 14 * 3_600_000,
    hash: "ab".repeat(32),
    state: "up",
    ideas: [
      { rank: 2, symbol: "TCS", screenName: "Pullback", entryKind: "close", entry: 4000, stop: 3880, target: null, expectedR: 0.21 },
      { rank: 1, symbol: "SBIN", screenName: "Breakout", entryKind: "buy-stop", entry: 812.5, stop: 790, target: 860, expectedR: 0.35 },
      { rank: 3, symbol: "VEDL", screenName: "Breakout", entryKind: "buy-stop", entry: 450, stop: 440, target: null, expectedR: 0.1 },
    ],
  },
  trades: [
    { symbol: "LT", entryPrice: 3500, stop: 3400, target: 3800, lastClose: 3550, action: "Hold · stop 3,400.00", urgent: false, r: 0.5 },
    { symbol: "ITC", entryPrice: 400, stop: 390, target: null, lastClose: 389, action: "Stop 390.00 was hit: exit", urgent: true, r: -1.1 },
  ],
  results: [
    { symbol: "TCS", company: "Tata Consultancy", date: DAY, purpose: "Financial Results" },
    { symbol: "INFY", company: "Infosys", date: DAY, purpose: "Financial Results" },
    { symbol: "WIPRO", company: "Wipro", date: DAY, purpose: "Financial Results" },
    { symbol: "LT", company: "L&T", date: DAY + 86_400_000, purpose: "Financial Results" },
  ],
  watchlist: ["infy", "HDFCBANK"],
  ban: { today: ["VEDL", "IDEA"], previous: ["IDEA", "SAIL"] },
  health: { verdict: "degraded", issues: [{ severity: "info", text: "Market closed" }, { severity: "warning", text: "Lots are a day old." }] },
  ...over,
});

describe("composeBrief", () => {
  it("puts the plan, trades, results, ban changes and health together", () => {
    const brief = composeBrief(fixture());
    expect(brief.plan).toMatchObject({ status: "ok", current: true, more: 0 });
    if (brief.plan.status !== "ok") throw new Error("plan");
    expect(brief.plan.ideas.map((idea) => idea.symbol)).toEqual(["SBIN", "TCS", "VEDL"]);
    // Urgent trades first, with stop and target against the last close.
    expect(brief.trades.map((trade) => trade.symbol)).toEqual(["ITC", "LT"]);
    expect(brief.trades[1].toStopPct).toBeCloseTo(-4.225, 2);
    expect(brief.trades[1].toTargetPct).toBeCloseTo(7.042, 2);
    // Only today's results for your stocks: TCS in the plan, INFY on the watchlist (case-insensitive); not WIPRO, not LT tomorrow.
    expect(brief.results).toEqual([
      { symbol: "INFY", company: "Infosys", purpose: "Financial Results", why: ["watchlist"] },
      { symbol: "TCS", company: "Tata Consultancy", purpose: "Financial Results", why: ["plan"] },
    ]);
    expect(brief.ban).toEqual({ known: true, current: ["IDEA", "VEDL"], added: ["VEDL"], removed: ["SAIL"], yours: ["VEDL"] });
    expect(brief.health).toEqual({ verdict: "degraded", issues: ["Lots are a day old."] });
  });

  it("caps the ideas, flags an old plan, and says what is unknown", () => {
    const brief = composeBrief(fixture({ maxIdeas: 1, previousTradingDay: Date.UTC(2026, 11, 5) }));
    expect(brief.plan).toMatchObject({ status: "ok", current: false, more: 2 });
    const empty = composeBrief(fixture({ plan: { missing: "No sealed plan yet." }, results: null, ban: { today: null, previous: null }, health: null, trades: [] }));
    expect(empty.plan).toEqual({ status: "missing", reason: "No sealed plan yet." });
    expect(empty.results).toBeNull();
    expect(empty.ban).toEqual({ known: false, current: [], added: [], removed: [], yours: [] });
    // Without the previous day's list: no changes claimed.
    expect(composeBrief(fixture({ ban: { today: ["VEDL"], previous: null } })).ban).toMatchObject({ known: true, added: [], removed: [] });
  });
});

describe("briefTelegramText", () => {
  it("is concise MarkdownV2 with every reserved character escaped", () => {
    const text = briefTelegramText(composeBrief(fixture()));
    expect(text).toContain("*Tradex brief · Mon 7 Dec 2026*");
    expect(text).toContain("*SBIN* buy\\-stop 812\\.50 · SL 790\\.00 · T 860\\.00 · \\+0\\.35R · Breakout");
    expect(text).toContain("❗ *ITC*");
    expect(text).toContain("IDEA, VEDL \\(in: VEDL · out: SAIL\\)");
    expect(text).toContain("❗ Yours in the ban: VEDL");
    expect(text).toContain("• *INFY* \\(watchlist\\) Financial Results");
    // Every reserved character outside an entity is escaped: strip the entities and escapes, nothing reserved is left bare.
    const bare = text.replace(/\\[_*[\]()~`>#+\-=|{}.!\\]/g, "").replace(/\*[^*\n]*\*/g, "");
    expect(bare).not.toMatch(/[_[\]()~`>#+\-=|{}.!]/);
  });

  it("carries no secrets: only market data and the user's plan and trades", () => {
    const text = briefTelegramText(composeBrief(fixture()));
    expect(text).not.toMatch(/token|mdh_|NEXTAUTH|chat id|@/i);
    expect(text.length).toBeLessThan(4096);
  });

  it("has a one-line push body and a readable date", () => {
    expect(briefPushBody(composeBrief(fixture()))).toBe("3 plan ideas · 2 open trades (1 to act on) · results: INFY, TCS");
    expect(briefDate(Date.UTC(2026, 0, 1))).toBe("Thu 1 Jan 2026");
  });
});

describe("the Flow line", () => {
  it("adds the previous session's Flow setups only when there were any", () => {
    const flow = { day: PREV, setups: 6, scored: 6, filled: 2, avgR: -0.4, proven: false };
    const brief = composeBrief(fixture({ flow }));
    expect(brief.flow).toBe("Flow (unproven): 6 setups, 2 filled, −0.40R avg");
    expect(briefTelegramText(brief)).toContain("Flow \\(unproven\\): 6 setups, 2 filled, −0\\.40R avg");
    expect(composeBrief(fixture()).flow).toBeNull();
    expect(briefTelegramText(composeBrief(fixture()))).not.toContain("Flow");
  });
});
