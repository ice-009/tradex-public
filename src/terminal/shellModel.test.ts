import { describe, expect, it } from "vitest";
import type { ApiUsageResponse } from "@/contracts/api";
import { commandScore, feedState, filterCommands, hubState, quickDays, shortDay, type Command } from "./shellModel";

describe("shortDay", () => {
  it("drops the year when it is this year", () => {
    expect(shortDay("2026-11-12", 2026)).toBe("12 Nov");
    expect(shortDay("2025-06-13", 2026)).toBe("13 Jun 2025");
    expect(shortDay("bad", 2026)).toBe("bad");
  });
});

describe("quickDays", () => {
  it("offers yesterday, a week, a month and a year back", () => {
    expect(quickDays("2026-03-31").map((pick) => pick.day)).toEqual(["2026-03-30", "2026-03-24", "2026-03-03", "2025-03-31"]);
  });
});

describe("feedState", () => {
  it("names the feed and colours it", () => {
    expect(feedState("live", false)).toEqual({ label: "Live", tone: "pos" });
    expect(feedState("offline", false).tone).toBe("neg");
    expect(feedState("live", true).label).toBe("End-of-day");
  });
});

describe("hubState", () => {
  const usage = (patch: Partial<ApiUsageResponse>, hub: Partial<ApiUsageResponse["hub"]> = {}) =>
    ({ usedToday: 100, dayCap: 1000, strikes: 0, ...patch, hub: { configured: true, reachable: true, healthy: true, brokerConnected: true, endOfDay: false, ...hub } }) as ApiUsageResponse;
  it("is green when the hub is fine", () => expect(hubState(usage({})).tone).toBe("pos"));
  it("is amber past 70 % of the day's budget", () => expect(hubState(usage({ usedToday: 750 })).tone).toBe("warn"));
  it("is red past 90 %, after a 429 or when the hub is down", () => {
    expect(hubState(usage({ usedToday: 950 })).tone).toBe("neg");
    expect(hubState(usage({ strikes: 1 })).tone).toBe("neg");
    expect(hubState(usage({}, { reachable: false })).tone).toBe("neg");
    expect(hubState(usage({}, { configured: false })).label).toMatch(/no hub/);
  });
  it("is neutral before the first answer", () => expect(hubState(null).tone).toBe("neutral"));
});

describe("command matching", () => {
  const commands: Command[] = [
    { id: "a", group: "Tabs", label: "Plan" },
    { id: "b", group: "Tabs", label: "Explore", keywords: "screener ideas" },
    { id: "c", group: "Tabs", label: "Day High/Low" },
    { id: "d", group: "Actions", label: "Replay a day", keywords: "time machine" },
  ];
  it("ranks a label prefix over a word over initials", () => {
    expect(commandScore("pl", commands[0])).toBeGreaterThan(commandScore("screen", commands[1]));
    expect(commandScore("dhl", commands[2])).toBeGreaterThan(0);
    expect(commandScore("zzz", commands[2])).toBe(0);
  });
  it("finds by keyword and keeps every command for an empty query", () => {
    expect(filterCommands(commands, "time").map((command) => command.id)).toEqual(["d"]);
    expect(filterCommands(commands, "").map((command) => command.id)).toEqual(["a", "b", "c", "d"]);
    expect(filterCommands(commands, "screener")[0].id).toBe("b");
  });
});
