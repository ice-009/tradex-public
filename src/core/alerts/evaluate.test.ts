import { describe, expect, it } from "vitest";
import { evaluateAlerts, ideaKey, moveRuleKey, priceRuleKey, tradeStopKey, watchedSymbols, type AlertQuote, type MoveRule, type PriceRule, type WatchedIdea, type WatchedTrade } from "./evaluate";

// 2026-12-07 (a Monday) 10:30 IST.
const NOW = Date.UTC(2026, 11, 7, 5, 0);
const DAY = Date.UTC(2026, 11, 7);

const price = (over: Partial<PriceRule> = {}): PriceRule => ({ id: "p1", kind: "price", symbol: "SBIN", level: 800, direction: "above", label: "SBIN above 800", tag: null, armedAt: 1, triggeredAt: null, ...over });
const move = (over: Partial<MoveRule> = {}): MoveRule => ({ id: "m1", kind: "move", symbol: "INFY", level: 3, direction: "either", label: "INFY 3%", tag: null, armedAt: 1, triggeredAt: null, ...over });
const quote = (symbol: string, ltp: number, prevClose = 100, delayed = false): AlertQuote => ({ symbol, ltp, prevClose, delayed });

describe("evaluateAlerts", () => {
  it("fires a price alert when its level is crossed in its direction", () => {
    expect(evaluateAlerts({ rules: [price()], quotes: [quote("SBIN", 799.95, 790)], now: NOW })).toEqual([]);
    const [fired] = evaluateAlerts({ rules: [price()], quotes: [quote("SBIN", 800, 790)], now: NOW });
    expect(fired).toMatchObject({ key: priceRuleKey(price()), kind: "price", ruleId: "p1", symbol: "SBIN", price: 800, tone: "above" });
    expect(fired.title).toBe("SBIN crossed above 800.00");
    const below = evaluateAlerts({ rules: [price({ direction: "below", level: 780 })], quotes: [quote("SBIN", 779, 790)], now: NOW });
    expect(below[0]).toMatchObject({ tone: "below" });
    expect(below[0].title).toContain("fell below 780.00");
  });

  it("de-duplicates: a fired key, a triggered one-shot rule and repeats in one batch fire nothing", () => {
    const rule = price();
    expect(evaluateAlerts({ rules: [rule], quotes: [quote("SBIN", 810)], now: NOW, fired: new Set([priceRuleKey(rule)]) })).toEqual([]);
    expect(evaluateAlerts({ rules: [price({ triggeredAt: 5 })], quotes: [quote("SBIN", 810)], now: NOW })).toEqual([]);
    // The same rule twice (e.g. read twice) fires once.
    expect(evaluateAlerts({ rules: [rule, rule], quotes: [quote("SBIN", 810)], now: NOW })).toHaveLength(1);
    // Re-armed (a new armedAt) it has a new key and can fire again.
    expect(evaluateAlerts({ rules: [price({ armedAt: 2 })], quotes: [quote("SBIN", 810)], now: NOW, fired: new Set([priceRuleKey(rule)]) })).toHaveLength(1);
  });

  it("never fires on a delayed (stored) quote or a missing price", () => {
    expect(evaluateAlerts({ rules: [price()], quotes: [quote("SBIN", 900, 790, true)], now: NOW })).toEqual([]);
    expect(evaluateAlerts({ rules: [price()], quotes: [quote("SBIN", 0)], now: NOW })).toEqual([]);
    expect(evaluateAlerts({ rules: [price()], quotes: [], now: NOW })).toEqual([]);
  });

  it("fires a % move once a session, in the asked direction", () => {
    expect(evaluateAlerts({ rules: [move()], quotes: [quote("INFY", 102.9)], now: NOW })).toEqual([]);
    const down = evaluateAlerts({ rules: [move()], quotes: [quote("INFY", 96.5)], now: NOW });
    expect(down[0]).toMatchObject({ key: moveRuleKey(move(), DAY), kind: "move", tone: "below" });
    expect(down[0].title).toBe("INFY down 3.50% today");
    expect(evaluateAlerts({ rules: [move({ direction: "up" })], quotes: [quote("INFY", 96)], now: NOW })).toEqual([]);
    expect(evaluateAlerts({ rules: [move({ direction: "up" })], quotes: [quote("INFY", 103)], now: NOW })).toHaveLength(1);
    // Already fired today: nothing; tomorrow it may fire again (another key).
    expect(evaluateAlerts({ rules: [move()], quotes: [quote("INFY", 96)], now: NOW, fired: new Set([moveRuleKey(move(), DAY)]) })).toEqual([]);
    expect(evaluateAlerts({ rules: [move({ triggeredAt: NOW - 86_400_000 })], quotes: [quote("INFY", 96)], now: NOW + 86_400_000, fired: new Set([moveRuleKey(move(), DAY)]) })).toHaveLength(1);
  });

  it("fires a sealed buy-stop idea's entry once, today only, and not below its stop", () => {
    const idea: WatchedIdea = { day: DAY, symbol: "TCS", screenId: "breakout", screenName: "Breakout", entry: 4000, stop: 3900 };
    expect(evaluateAlerts({ rules: [], ideas: [idea], quotes: [quote("TCS", 3999)], now: NOW })).toEqual([]);
    const [fired] = evaluateAlerts({ rules: [], ideas: [idea], quotes: [quote("TCS", 4001)], now: NOW });
    expect(fired).toMatchObject({ key: ideaKey(idea), kind: "plan-entry", ruleId: null, tone: "setup" });
    expect(fired.detail).toContain("2.5% risk");
    expect(evaluateAlerts({ rules: [], ideas: [{ ...idea, day: DAY - 86_400_000 }], quotes: [quote("TCS", 4001)], now: NOW })).toEqual([]);
    expect(evaluateAlerts({ rules: [], ideas: [idea], quotes: [quote("TCS", 4001)], now: NOW, fired: new Set([ideaKey(idea)]) })).toEqual([]);
  });

  it("fires an open trade's stop and target, once per level", () => {
    const trade: WatchedTrade = { id: "t1", symbol: "LT", entryPrice: 100, stop: 95, target: 110 };
    const [stop] = evaluateAlerts({ rules: [], trades: [trade], quotes: [quote("LT", 94)], now: NOW });
    expect(stop).toMatchObject({ key: tradeStopKey(trade), kind: "trade-stop", tone: "problem" });
    expect(stop.detail).toContain("-1.20R");
    expect(evaluateAlerts({ rules: [], trades: [trade], quotes: [quote("LT", 111)], now: NOW })[0]).toMatchObject({ key: "target:t1:110", kind: "trade-target" });
    expect(evaluateAlerts({ rules: [], trades: [trade], quotes: [quote("LT", 100)], now: NOW })).toEqual([]);
    // Moving the stop up arms it again.
    expect(evaluateAlerts({ rules: [], trades: [{ ...trade, stop: 99 }], quotes: [quote("LT", 98)], now: NOW, fired: new Set([tradeStopKey(trade)]) })).toHaveLength(1);
  });

  it("mirrors the stop and target for a short trade from a Flow setup", () => {
    const short: WatchedTrade = { id: "s1", symbol: "LT", entryPrice: 100, stop: 105, target: 90, side: "short" };
    expect(evaluateAlerts({ rules: [], trades: [short], quotes: [quote("LT", 100)], now: NOW })).toEqual([]);
    const [stop] = evaluateAlerts({ rules: [], trades: [short], quotes: [quote("LT", 106)], now: NOW });
    expect(stop).toMatchObject({ kind: "trade-stop", tone: "problem" });
    expect(stop.detail).toContain("-1.20R");
    expect(evaluateAlerts({ rules: [], trades: [short], quotes: [quote("LT", 89)], now: NOW })[0]).toMatchObject({ kind: "trade-target", tone: "below" });
  });

  it("lists the symbols it needs quotes for", () => {
    expect(
      watchedSymbols({
        rules: [price(), price({ id: "p2", symbol: "ITC", triggeredAt: 3 }), move()],
        ideas: [{ day: DAY, symbol: "TCS", screenId: "s", screenName: "S", entry: 1, stop: 0.5 }, { day: DAY - 86_400_000, symbol: "OLD", screenId: "s", screenName: "S", entry: 1, stop: 0.5 }],
        trades: [{ id: "t", symbol: "LT", entryPrice: 1, stop: 0.5, target: null }],
        now: NOW,
      }),
    ).toEqual(["INFY", "LT", "SBIN", "TCS"]);
  });
});
