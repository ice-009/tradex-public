import type { FiredAlert } from "../alerts/evaluate";
import { formatPrice } from "../format";
import { istParts } from "../market/session";
import { nseTickSize } from "../market/ticks";
import type { Bar } from "../types";
import {
  FLOW_DEFAULTS,
  FLOW_ENGINE_VERSION,
  FLOW_SESSION,
  type FlowBoard,
  type FlowGateVerdict,
  type FlowPickRecord,
  type FlowRow,
} from "./types";

// Which Flow alerts a board (or the day's scored picks) should send (issue #132).
// Pure: src/server/services/flowAlerts.ts stores and delivers what these choose.
//
// Alerts exist only in "picks" mode: the cash board, the research gate passing
// for the running engine version, fresh quotes, and the user's opt-in (checked
// by the server). Engine v1's gate is inconclusive, so today none of this fires.
//
//   first_board  09:30: the picks on each side with their ladder, once a day
//   pick         a new pick (entry, stop, T1)
//   zone         price within atZoneAtr × ATR of a pick's entry
//   reclaim      a liquidity sweep reclaimed on a pick's side
//   invalidated  a pick's block broke, or event risk appeared on its row
//   exit         15:15: close open picks, cancel unfilled entries
//   recap        15:35: each pick's scored result and the day's total
//
// A user gets at most FLOW_ALERT_CAP a day; the last FLOW_ALERT_RESERVED are kept
// for the exit window and the recap, which are the only alerts in the last
// 15 minutes of the session (15:15–15:30) and after it.

export type FlowAlertKind = "first_board" | "pick" | "zone" | "reclaim" | "invalidated" | "exit" | "recap";

export interface FlowAlertCandidate {
  kind: FlowAlertKind;
  alert: FiredAlert;
}

export const FLOW_ALERT_CAP = 12;
export const FLOW_ALERT_RESERVED = 2;

/** True when the board may send alerts at all: picks mode on the cash board, behind a passing gate for this engine. */
export function flowAlertsOn(board: Pick<FlowBoard, "instrument" | "mode" | "freshness" | "engineVersion">, gate: FlowGateVerdict | null): boolean {
  return (
    board.instrument === "cash" &&
    board.mode === "picks" &&
    !board.freshness.stale &&
    gate?.verdict === "pass" &&
    gate.engineVersion === FLOW_ENGINE_VERSION &&
    board.engineVersion === FLOW_ENGINE_VERSION
  );
}

/** May one more alert of this kind go out when `sent` Flow alerts already went today? */
export function withinCap(kind: FlowAlertKind, sent: number, cap = FLOW_ALERT_CAP, reserved = FLOW_ALERT_RESERVED): boolean {
  return kind === "exit" || kind === "recap" ? sent < cap : sent < cap - reserved;
}

const sideWord = (side: "bull" | "bear") => (side === "bull" ? "long" : "short");
const signedR = (r: number) => (r >= 0 ? "+" : "−") + Math.abs(r).toFixed(2) + "R";
const summary = (key: string, title: string, detail: string): FiredAlert => ({ key, kind: "flow", ruleId: null, symbol: "", price: 0, title, detail, tone: "setup" });
const pickKey = (day: number, p: { symbol: string; side: string; blockId: string }) => "flow:" + day + ":" + p.symbol + ":" + p.side + ":" + p.blockId;
const ladderText = (z: number, s1: number, t1: number | null) => "entry " + formatPrice(z) + ", stop " + formatPrice(s1) + ", T1 " + (t1 === null ? "unknown" : formatPrice(t1));

export type PickState = { state: "unfilled" | "open" | "t1" | "stop" | "unknown"; r: number | null };

/**
 * Where a pick stands from the completed 5-minute bars since it was made (the forward
 * record's rules: filled when a bar trades one tick through Z; then the stop or T1,
 * the stop first when one bar touches both). `r` is at the last completed close for
 * an open pick, gross of costs. "unknown" without bars.
 */
export function pickState(pick: FlowPickRecord, bars: readonly Bar[] | undefined, now: number): PickState {
  if (!bars?.length) return { state: "unknown", r: null };
  const d = pick.side === "bull" ? 1 : -1;
  const risk = d * (pick.z - pick.s1);
  if (!(risk > 0)) return { state: "unknown", r: null };
  const tick = nseTickSize(pick.z);
  const path = bars.filter((b) => b.time >= pick.pickedAt && b.time + 300_000 <= now && istParts(b.time).day === pick.day);
  let filled = false;
  for (const bar of path) {
    const adverse = d === 1 ? bar.low : bar.high;
    const favorable = d === 1 ? bar.high : bar.low;
    if (!filled) {
      if (d * (pick.z - adverse) < tick - 1e-8) continue;
      filled = true;
    }
    if (d * (pick.z - adverse) >= risk) return { state: "stop", r: -1 };
    if (pick.t1 !== null && d * (favorable - pick.t1) >= 0) return { state: "t1", r: (d * (pick.t1 - pick.z)) / risk };
  }
  if (!filled) return { state: "unfilled", r: null };
  return { state: "open", r: (d * (path[path.length - 1].close - pick.z)) / risk };
}

/** The row a pick sits on now (same stock and side), if it is still on the board. */
const rowOf = (board: FlowBoard, pick: FlowPickRecord): FlowRow | undefined => (pick.side === "bull" ? board.bull : board.bear).find((r) => r.symbol === pick.symbol);

/** Why a pick no longer holds, or null: its block broke, or event risk appeared on its row. */
export function invalidation(board: FlowBoard, pick: FlowPickRecord): string | null {
  const row = rowOf(board, pick);
  if (!row) return null;
  const block = row.setup?.blocks.find((b) => b.id === pick.blockId);
  if (block?.state === "broken") return "its order block broke" + (block.brokenAt ? " at " + clock(block.brokenAt) : "");
  const event = row.status.kind === "watch" ? row.status.reasons.find((r) => r.code === "event") : undefined;
  return event ? "event risk: " + event.text : null;
}

const clock = (t: number) => {
  const m = istParts(t).minutes;
  return String(Math.floor(m / 60)).padStart(2, "0") + ":" + String(m % 60).padStart(2, "0");
};

/**
 * The alerts a board would send now, before de-duplication (each key fires once per user)
 * and the daily cap. `bars` (5-minute, by symbol) is used only for the exit window.
 */
export function boardAlerts(board: FlowBoard, bars: Readonly<Record<string, readonly Bar[]>> = {}, now = board.asOf): FlowAlertCandidate[] {
  const minutes = istParts(board.asOf).minutes;
  const out: FlowAlertCandidate[] = [];
  if (minutes < FLOW_SESSION.openingRangeEnd || minutes >= FLOW_SESSION.close) return out;
  const day = board.day;

  // The last 15 minutes: only the exit window.
  if (minutes >= FLOW_SESSION.lastEntry) {
    const close: string[] = [],
      cancel: string[] = [],
      check: string[] = [];
    for (const pick of board.picksToday) {
      const { state, r } = pickState(pick, bars[pick.symbol], now);
      const name = pick.symbol + " " + sideWord(pick.side);
      if (state === "open") close.push(name + (r === null ? "" : " (" + signedR(r) + ")"));
      else if (state === "unfilled") cancel.push(name + " at " + formatPrice(pick.z));
      else if (state === "unknown") check.push(name);
    }
    const parts = [
      close.length ? "Close: " + close.join(", ") + "." : "",
      cancel.length ? "Cancel unfilled entries: " + cancel.join(", ") + "." : "",
      check.length ? "No bars to check: " + check.join(", ") + "." : "",
    ].filter(Boolean);
    if (parts.length) out.push({ kind: "exit", alert: summary("flow:" + day + ":exit", "Flow exit window 15:15", parts.join(" ")) });
    return out;
  }

  const picks = (rows: FlowRow[]) => rows.filter((r) => r.status.kind === "pick" && r.setup?.ladder).slice(0, FLOW_DEFAULTS.picksPerSide);
  const listed = (rows: FlowRow[]) =>
    rows.map((r) => r.symbol + " " + ladderText(r.setup!.ladder!.z, r.setup!.ladder!.s1, r.setup!.ladder!.targets[0]?.price ?? null)).join("; ") || "none yet";
  out.push({
    kind: "first_board",
    alert: summary("flow:" + day + ":first", "Flow board " + clock(board.asOf), "Long: " + listed(picks(board.bull)) + ". Short: " + listed(picks(board.bear)) + "."),
  });

  for (const row of [...board.bull, ...board.bear]) {
    const ladder = row.setup?.ladder;
    if (row.status.kind !== "pick" || !row.setup?.active || !ladder) continue;
    const key = pickKey(day, { symbol: row.symbol, side: row.side, blockId: row.setup.active.id });
    const base = { kind: "flow" as const, ruleId: null, symbol: row.symbol, price: ladder.z, tone: "setup" as const };
    out.push({ kind: "pick", alert: { ...base, key: key + ":pick", title: row.symbol + " Flow setup (" + sideWord(row.side) + ")", detail: ladderText(ladder.z, ladder.s1, ladder.targets[0]?.price ?? null) } });
    if (row.distToZAtr !== null && Math.abs(row.distToZAtr) <= FLOW_DEFAULTS.atZoneAtr)
      out.push({ kind: "zone", alert: { ...base, key: key + ":zone", title: row.symbol + " at entry zone", detail: "Price is within " + FLOW_DEFAULTS.atZoneAtr + " ATR of the entry " + formatPrice(ladder.z) + "." } });
    for (const sweep of row.setup.sweeps.filter((s) => s.reclaimed && s.side === row.side))
      out.push({ kind: "reclaim", alert: { ...base, key: key + ":reclaim:" + sweep.t, title: row.symbol + " sweep reclaimed", detail: sweep.level.label + " swept and reclaimed." } });
  }

  for (const pick of board.picksToday) {
    const why = invalidation(board, pick);
    if (why)
      out.push({
        kind: "invalidated",
        alert: { key: pickKey(day, pick) + ":invalidated", kind: "flow", ruleId: null, symbol: pick.symbol, price: pick.z, tone: "problem", title: pick.symbol + " Flow pick invalidated", detail: "The " + sideWord(pick.side) + " pick at " + formatPrice(pick.z) + " no longer holds: " + why + "." },
      });
  }
  return out;
}

const RESULT_TEXT = { t1: "T1", stop: "stop", time: "15:15 exit", no_fill: "no fill" } as const;

/**
 * The 15:35 recap of a day's picks from the forward record's scores: one line per pick
 * and the day's total in R after costs. Null with no picks, or while any pick is still
 * unscored and `final` is false (the scorer retries until the bars are complete).
 */
export function recapAlert(day: number, picks: readonly FlowPickRecord[], final = false): FiredAlert | null {
  const today = picks.filter((p) => p.day === day);
  if (!today.length || (!final && today.some((p) => !p.outcome))) return null;
  const lines = today.map((p) => {
    const o = p.outcome;
    return p.symbol + " " + sideWord(p.side) + ": " + (o ? RESULT_TEXT[o.result] + (o.r === null ? "" : " " + signedR(o.r)) : "not scored");
  });
  const filled = today.filter((p) => p.outcome?.r != null);
  const total = filled.reduce((sum, p) => sum + p.outcome!.r!, 0);
  const totalText =
    today.length + " pick" + (today.length === 1 ? "" : "s") + ", " + filled.length + " filled" + (filled.length ? ", total " + signedR(total) + " after costs" : "");
  return summary("flow:" + day + ":recap", "Flow recap · " + totalText, lines.join(". ") + ".");
}
