import "server-only";
import { boardAlerts, flowAlertsOn, recapAlert, withinCap, type FlowAlertCandidate } from "@/core/flow/alerts";
import { FLOW_GATE } from "@/core/flow/gate";
import { FLOW_ENGINE_VERSION, FLOW_SESSION, type FlowBoard, type FlowPickRecord } from "@/core/flow/types";
import type { FiredAlert } from "@/core/alerts/evaluate";
import { istParts } from "@/core/market/session";
import type { Bar } from "@/core/types";
import { prisma } from "@/server/db/prisma";
import { log } from "@/server/log";
import { deliverAlerts } from "./alertDelivery";

// Flow alerts (issue #132) on the server's delivery channels (Telegram, push).
// The choice of what to send is pure (src/core/flow/alerts.ts); this file stores
// each alert once per user (unique key), applies the daily cap and delivers.
// Off unless the board is in picks mode behind a passing research gate AND the
// user turned "Flow setups" on: engine v1's gate is inconclusive, so nothing is sent.

const IST_OFFSET_MS = 19_800_000;

/** Store new alerts for every opted-in user within the daily cap, then deliver them. */
async function send(candidates: FlowAlertCandidate[], day: number, now: number) {
  if (!candidates.length) return;
  const users = await prisma.alertSettings.findMany({ where: { flowAlerts: true }, select: { userId: true } });
  for (const { userId } of users) {
    const sent = await prisma.alertEvent.count({ where: { userId, kind: "flow", firedAt: { gte: new Date(day - IST_OFFSET_MS) } } });
    const fresh: FiredAlert[] = [];
    for (const { kind, alert } of candidates) {
      if (!withinCap(kind, sent + fresh.length)) continue;
      try {
        await prisma.alertEvent.create({ data: { ...alert, price: alert.symbol ? alert.price : null, userId, firedAt: new Date(now) } });
        fresh.push(alert);
      } catch (error) {
        // Unique (userId, key): it already went out.
        if ((error as { code?: string }).code !== "P2002") throw error;
      }
    }
    if (!fresh.length) continue;
    const statuses = await deliverAlerts(userId, fresh, now).catch((error) => {
      log.warn("Flow alerts: delivery failed", { userId, error });
      return new Map<string, Record<string, string>>();
    });
    for (const alert of fresh) await prisma.alertEvent.updateMany({ where: { userId, key: alert.key }, data: { delivery: JSON.stringify(statuses.get(alert.key) ?? {}) } });
  }
}

/** Each minute's board: first board, picks, zone, reclaim, invalidated, and the 15:15 exit window. */
export async function deliverFlowBoard(board: FlowBoard, bars: Readonly<Record<string, readonly Bar[]>> = {}) {
  if (!flowAlertsOn(board, FLOW_GATE)) return;
  await send(boardAlerts(board, bars), board.day, board.asOf);
}

/**
 * The 15:35 recap, after the day's picks are scored. It waits for every pick to be scored
 * until 16:30 IST, then sends what is scored. Picks are the cash board's forward record.
 */
export async function deliverFlowRecap(picks: FlowPickRecord[], now: number) {
  if (FLOW_GATE?.verdict !== "pass" || FLOW_GATE.engineVersion !== FLOW_ENGINE_VERSION) return;
  const { day, minutes } = istParts(now);
  if (minutes < FLOW_SESSION.recap) return;
  const alert = recapAlert(day, picks.filter((p) => p.instrument === "cash" && p.engineVersion === FLOW_ENGINE_VERSION), minutes >= 16 * 60 + 30);
  if (alert) await send([{ kind: "recap", alert }], day, now);
}
