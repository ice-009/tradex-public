import type { ExpectedMoveOverlay } from "@/chart/types";
import type { OptionConeResponse } from "@/contracts/api";
import { MONTHS } from "@/core/format";
import { DAY_MS, IST_OFFSET_MS } from "@/core/market/session";
import { coneGeometry } from "@/core/options/expectedMove";
import type { ResultsMoveView } from "@/core/options/resultsMove";
import { dayLabel } from "@/core/reference/timeMachine";

// What the chart's expected-move toggle (issue #37) shows for one chart: the
// cones for the engine, built from /api/options/cone and the chart's last
// bar, or why there are none (the toggle is disabled with that reason).
// The cones start at the chart's last bar, so they're rebuilt when it changes.

/** An option day older than this before the chart's last bar is too stale to draw from. */
const STALE_DAYS = 7;

export type ConeChart =
  | { status: "off"; reason: string }
  | {
      status: "ready";
      overlay: ExpectedMoveOverlay;
      /** Per cone, for the legend: "26 Nov ±4.1%". */
      labels: Array<{ expiry: string; text: string; pct1: number; pct2: number }>;
      /** "13 Nov 2026": the option day the IVs are from. */
      optionDate: string;
      /** Results due before the last expiry and after the chart's last bar. */
      results: ResultsMoveView | null;
      notes: string[];
    };

type Loaded = { status: "loading" } | { status: "failed"; error: string } | OptionConeResponse;

const shortDay = (day: number) => `${new Date(day).getUTCDate()} ${MONTHS[new Date(day).getUTCMonth()]}`;
const dayOfTime = (time: number) => {
  const ist = new Date(time + IST_OFFSET_MS);
  return Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate());
};

export const CONE_INTERVALS_ONLY = "Expected-move cones are drawn on daily and intraday charts (pick D or an intraday timeframe).";

/**
 * The cones for a chart: `anchorTime` is its last bar's time (a day key on a
 * daily chart), `barMinutes` its intraday bar length (0 on a daily chart).
 */
export function coneChart(loaded: Loaded | null, chart: { anchorTime: number | null; intraday: boolean; daily: boolean; barMinutes: number }): ConeChart {
  if (!chart.intraday && !chart.daily) return { status: "off", reason: CONE_INTERVALS_ONLY };
  if (!loaded || loaded.status === "loading") return { status: "off", reason: "Loading the option summary…" };
  if (loaded.status === "failed") return { status: "off", reason: `Couldn't load the option summary: ${loaded.error}` };
  if (loaded.status !== "ready") return { status: "off", reason: loaded.message };
  if (chart.anchorTime === null) return { status: "off", reason: "The chart has no bars yet." };
  const anchorDay = dayOfTime(chart.anchorTime);
  if (loaded.day > anchorDay) return { status: "off", reason: `The option summary (${dayLabel(loaded.day)}) is after the chart's last bar.` };
  if (anchorDay - loaded.day > STALE_DAYS * DAY_MS) return { status: "off", reason: `The newest option summary (${dayLabel(loaded.day)}) is more than a week before the chart's last bar.` };
  const cones = coneGeometry({ anchorTime: chart.anchorTime, intraday: chart.intraday, barMinutes: chart.barMinutes, calendar: loaded.calendar ? loaded.sessions : null, expiries: loaded.expiries });
  if (!cones.length) return { status: "off", reason: `Every expiry in the newest option summary (${dayLabel(loaded.day)}) has passed.` };
  const overlay: ExpectedMoveOverlay = {
    anchorTime: chart.anchorTime,
    cones: cones.map((cone) => ({ label: shortDay(cone.expiryDay), offset: cone.offset, fillFrom: cone.fillFrom, k: cone.k, points: cone.points.map(({ offset, k }) => ({ offset, k })) })),
  };
  return {
    status: "ready",
    overlay,
    labels: cones.map((cone) => ({ expiry: cone.expiry, pct1: 100 * cone.k, pct2: 200 * cone.k, text: `${shortDay(cone.expiryDay)} ±${(100 * cone.k).toFixed(1)}%` })),
    optionDate: dayLabel(loaded.day),
    results: loaded.results && loaded.results.day >= anchorDay ? loaded.results : null,
    notes: loaded.notes,
  };
}
