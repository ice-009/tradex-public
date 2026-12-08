import { describe, expect, it } from "vitest";
import { allowance, alertTelegramText, escapeMarkdownV2, fitToAllowance, groupForDelivery } from "./delivery";
import type { FiredAlert } from "./evaluate";

const alert = (i: number): FiredAlert => ({ key: `k${i}`, kind: "price", ruleId: `r${i}`, symbol: `S${i}`, price: 100 + i, title: `S${i} crossed above 1,0${i}.00`, detail: `now 1,0${i}.50 (+1.2%)`, tone: "above" });

describe("delivery", () => {
  it("escapes MarkdownV2", () => {
    expect(escapeMarkdownV2("M&M (+1.5%) [x] a_b*c!")).toBe("M&M \\(\\+1\\.5%\\) \\[x\\] a\\_b\\*c\\!");
    expect(alertTelegramText(alert(1))).toBe("🔼 *S1 crossed above 1,01\\.00*\nnow 1,01\\.50 \\(\\+1\\.2%\\)");
  });

  it("sends the first few one by one and sums up the rest", () => {
    const messages = groupForDelivery([1, 2, 3, 4, 5].map(alert));
    expect(messages).toHaveLength(4);
    expect(messages[3].keys).toEqual(["k4", "k5"]);
    expect(messages[3].telegram).toContain("*2 alerts*");
    expect(messages[3].push.title).toBe("2 more alerts");
    expect(groupForDelivery([alert(1)])).toHaveLength(1);
  });

  it("rate-limits per chat with a sliding window and folds what doesn't fit into a summary", () => {
    const now = 1_000_000;
    expect(allowance([], now, 3)).toBe(3);
    expect(allowance(Array.from({ length: 11 }, (_, i) => now - i * 1000), now, 3)).toBe(1);
    expect(allowance(Array.from({ length: 12 }, () => now - 1000), now, 3)).toBe(0);
    expect(allowance(Array.from({ length: 12 }, () => now - 61_000), now, 3)).toBe(3);

    const alerts = [1, 2, 3, 4].map(alert);
    const messages = groupForDelivery(alerts);
    const two = fitToAllowance(messages, alerts, 2);
    expect(two.send.map((message) => message.keys)).toEqual([["k1"], ["k2", "k3", "k4"]]);
    expect(two.dropped).toEqual([]);
    expect(fitToAllowance(messages, alerts, 0)).toEqual({ send: [], dropped: ["k1", "k2", "k3", "k4"] });
    expect(fitToAllowance(messages, alerts, 9).send).toHaveLength(messages.length);
  });
});
