import { describe, expect, it } from "vitest";
import type { OptionConeResponse } from "@/contracts/api";
import type { ExpiryVol } from "@/core/options/expectedMove";
import { CONE_INTERVALS_ONLY, coneChart } from "./coneOverlay";

const day = (iso: string) => Date.parse(`${iso}T00:00:00Z`);
const vol = (expiry: string, iv: number): ExpiryVol => ({ expiry, expiryDay: day(expiry), days: (day(expiry) - day("2026-11-13")) / 86_400_000, iv, source: "atm_iv", straddlePct: null, flags: [] });

const READY: OptionConeResponse = {
  status: "ready",
  symbol: "SBIN",
  kind: "stock",
  day: day("2026-11-13"),
  date: "2026-11-13",
  spot: 1000,
  expiries: [vol("2026-11-26", 0.3), vol("2026-12-31", 0.25)],
  sessions: [],
  calendar: false,
  results: { day: day("2026-12-04"), purpose: "Financial Results", implied: { pct: 5, method: "term", expiry: "2026-12-31", baseIv: 0.24 }, past: [], stats: null, text: "…" },
  notes: [],
};
const DAILY = { anchorTime: day("2026-11-13"), intraday: false, daily: true, barMinutes: 0 };

describe("the chart's expected-move toggle", () => {
  it("builds the cones from the chart's last bar, labelled per expiry", () => {
    const chart = coneChart(READY, DAILY);
    expect(chart.status).toBe("ready");
    if (chart.status !== "ready") return;
    expect(chart.overlay.anchorTime).toBe(day("2026-11-13"));
    expect(chart.overlay.cones.map((cone) => [cone.label, cone.offset, cone.fillFrom])).toEqual([
      ["26 Nov", 9, 0],
      ["31 Dec", 34, 9],
    ]);
    // 13 calendar days at 30%: ±5.7%; 48 days at 25%: ±9.1%.
    expect(chart.labels.map((label) => label.text)).toEqual(["26 Nov ±5.7%", "31 Dec ±9.1%"]);
    expect(chart.optionDate).toBe("13 Nov 2026");
    expect(chart.results?.day).toBe(day("2026-12-04"));
  });

  it("is off, with the reason, on weekly charts, while loading and without options", () => {
    expect(coneChart(READY, { ...DAILY, daily: false })).toEqual({ status: "off", reason: CONE_INTERVALS_ONLY });
    expect(coneChart({ status: "loading" }, DAILY).status).toBe("off");
    expect(coneChart({ status: "empty", symbol: "IRCTC", message: "IRCTC has no NSE options." }, DAILY)).toEqual({ status: "off", reason: "IRCTC has no NSE options." });
    expect(coneChart({ status: "unavailable", symbol: "TCS", reason: "not_ready", message: "Nothing stored yet." }, DAILY)).toEqual({ status: "off", reason: "Nothing stored yet." });
  });

  it("won't draw from an option day after the chart's last bar, or more than a week before it", () => {
    expect(coneChart(READY, { ...DAILY, anchorTime: day("2026-11-12") })).toMatchObject({ status: "off", reason: expect.stringMatching(/after the chart's last bar/) });
    expect(coneChart(READY, { ...DAILY, anchorTime: day("2026-11-23") })).toMatchObject({ status: "off", reason: expect.stringMatching(/more than a week before/) });
    expect(coneChart(READY, { ...DAILY, anchorTime: day("2026-11-20") }).status).toBe("ready");
  });

  it("drops results the chart's last bar is already past", () => {
    const chart = coneChart({ ...READY, day: day("2026-11-13") }, { ...DAILY, anchorTime: day("2026-11-19") });
    expect(chart.status === "ready" && chart.results).toBeTruthy();
    const late = coneChart({ ...READY, results: { ...READY.results!, day: day("2026-11-16") } }, { ...DAILY, anchorTime: day("2026-11-19") });
    expect(late.status === "ready" && late.results).toBeNull();
  });

  it("intraday: an IST bar time anchors the cone on its day", () => {
    const chart = coneChart(READY, { anchorTime: Date.parse("2026-11-13T15:15:00+05:30"), intraday: true, daily: false, barMinutes: 15 });
    expect(chart.status).toBe("ready");
    if (chart.status === "ready") expect(chart.overlay.cones[0].offset).toBe(9 * 25);
  });
});
