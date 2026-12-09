import { istParts } from "../market/session";
import { nseTickSize } from "../market/ticks";
import type { Bar } from "../types";
import {
  FLOW_DEFAULTS,
  FLOW_SESSION,
  type FlowOutcome,
  type FlowPickRecord,
  type FlowStats,
} from "./types";

const mean = (values: number[]) =>
  values.length ? values.reduce((a, b) => a + b, 0) / values.length : null;
const returns = (rows: FlowPickRecord[]) =>
  rows.flatMap((row) => (row.outcome?.r == null ? [] : [row.outcome.r]));

/** Null when an incomplete path could hide a fill or a stop. */
export function scoreFlowPick(
  pick: FlowPickRecord,
  bars: Bar[],
  tick = nseTickSize(pick.z),
): FlowOutcome | null {
  const session = bars.filter((b) => istParts(b.time).day === pick.day);
  const end = session.find(
    (b) => istParts(b.time).minutes === FLOW_SESSION.lastEntry,
  );
  if (!end || !pick.t1) return null;
  const direction = pick.side === "bull" ? 1 : -1;
  const cost = pick.z * FLOW_DEFAULTS.costs[pick.instrument];
  const risk = direction * (pick.z - pick.s1);
  const reward = direction * (pick.t1 - pick.z);
  if (!(risk > 0 && reward > 0)) return null;
  const path = session.filter(
    (b) => b.time >= pick.pickedAt && b.time < end.time,
  );
  const barMs = 300_000;
  if (
    path.length !==
      (end.time - Math.ceil(pick.pickedAt / barMs) * barMs) / barMs ||
    path.some((b, i) => b.time !== end.time - (path.length - i) * barMs)
  )
    return null;
  function simulate(
    series: Bar[],
    entry: number,
    market: boolean,
  ): FlowOutcome {
    let filledAt: number | null = null;
    const result = (
      kind: FlowOutcome["result"],
      price: number | null,
      time: number | null,
    ): FlowOutcome => ({
      filled: filledAt !== null,
      filledAt,
      result: kind,
      exitPrice: price,
      exitAt: time,
      r:
        price === null
          ? null
          : ((price - entry) * direction - cost) / (risk + cost),
      twinR: null,
    });
    for (const bar of series) {
      const adverse = direction === 1 ? bar.low : bar.high;
      const favorable = direction === 1 ? bar.high : bar.low;
      if (filledAt === null) {
        if (!market && direction * (entry - adverse) < tick - 1e-8) continue;
        filledAt = bar.time;
      }
      if (direction * (entry - adverse) >= risk) {
        const stop = entry - direction * risk;
        return result(
          "stop",
          direction === 1 ? Math.min(stop, bar.open) : Math.max(stop, bar.open),
          bar.time,
        );
      }
      if (
        (market || filledAt !== bar.time) &&
        direction * (favorable - entry) >= reward
      )
        return result("t1", entry + direction * reward, bar.time);
    }
    return filledAt === null
      ? result("no_fill", null, null)
      : result("time", end!.open, end!.time);
  }
  const outcome = simulate(path, pick.z, false);
  const eligible = session.filter(
    (b) => istParts(b.time).minutes >= 600 && b.time < end.time,
  );
  if (
    outcome.filled &&
    eligible.length === (FLOW_SESSION.lastEntry - 600) / 5
  ) {
    let hash = 2166136261;
    for (const c of pick.id) hash = Math.imul(hash ^ c.charCodeAt(0), 16777619);
    const twin = eligible.slice((hash >>> 0) % eligible.length);
    outcome.twinR = simulate(twin, twin[0].open, true).r;
  }
  return outcome;
}

export function flowStats(picks: FlowPickRecord[]): FlowStats {
  const filled = picks.filter((p) => p.outcome?.r != null);
  const avgR = mean(returns(filled));
  const clusters = new Map<number, number>();
  const months = new Map<string, FlowPickRecord[]>();
  for (const pick of picks) {
    const month = new Date(pick.day).toISOString().slice(0, 7);
    if (!months.has(month)) months.set(month, []);
    months.get(month)!.push(pick);
    if (pick.outcome?.r != null)
      clusters.set(
        pick.day,
        (clusters.get(pick.day) ?? 0) + pick.outcome.r - (avgR ?? 0),
      );
  }
  const g = clusters.size;
  const se =
    g > 1
      ? Math.sqrt(
          (g / (g - 1)) *
            [...clusters.values()].reduce((sum, v) => sum + v * v, 0),
        ) / filled.length
      : 0;
  const group = (rows: FlowPickRecord[]) => ({
    picks: rows.length,
    avgR: mean(returns(rows)),
  });
  const count = (result: FlowOutcome["result"]) =>
    filled.filter((p) => p.outcome?.result === result).length;
  return {
    picks: picks.length,
    filled: filled.length,
    hitT1: count("t1"),
    stopped: count("stop"),
    timedOut: count("time"),
    avgR,
    avgTwinR: mean(
      filled.flatMap((p) =>
        p.outcome?.twinR == null ? [] : [p.outcome.twinR],
      ),
    ),
    t: se && avgR !== null ? avgR / se : null,
    bySide: {
      bull: group(picks.filter((p) => p.side === "bull")),
      bear: group(picks.filter((p) => p.side === "bear")),
    },
    byMonth: [...months]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([month, rows]) => ({ month, ...group(rows) })),
  };
}
