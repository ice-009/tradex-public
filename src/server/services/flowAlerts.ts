import "server-only";
import { FLOW_GATE } from "@/core/flow/gate";
import {
  FLOW_DEFAULTS,
  FLOW_ENGINE_VERSION,
  FLOW_SESSION,
  type FlowBoard,
} from "@/core/flow/types";
import type { FiredAlert } from "@/core/alerts/evaluate";
import { istParts } from "@/core/market/session";
import { prisma } from "@/server/db/prisma";
import { deliverAlerts } from "./alertDelivery";

/** Opted-in users share the existing delivery channels and durable trigger keys. */
export async function deliverFlowBoard(board: FlowBoard) {
  if (
    board.instrument !== "cash" ||
    board.mode !== "picks" ||
    board.freshness.stale ||
    FLOW_GATE?.verdict !== "pass" ||
    FLOW_GATE.engineVersion !== FLOW_ENGINE_VERSION
  )
    return;
  const minutes = istParts(board.asOf).minutes;
  if (
    minutes < FLOW_SESSION.openingRangeEnd ||
    minutes >= FLOW_SESSION.lastEntry
  )
    return;
  const alerts: FiredAlert[] = [];
  for (const row of [...board.bull, ...board.bear]) {
    if (row.status.kind !== "pick" || !row.setup?.active || !row.setup.ladder)
      continue;
    const base = {
      kind: "flow" as const,
      ruleId: null,
      symbol: row.symbol,
      price: row.setup.ladder.z,
      tone: "setup" as const,
    };
    const key =
      "flow:" +
      board.day +
      ":" +
      row.symbol +
      ":" +
      row.side +
      ":" +
      row.setup.active.id;
    alerts.push({
      ...base,
      key: key + ":pick",
      title: row.symbol + " Flow setup",
      detail:
        "Entry " +
        row.setup.ladder.z +
        ", stop " +
        row.setup.ladder.s1 +
        ", T1 " +
        (row.setup.ladder.targets[0]?.price ?? "unknown"),
    });
    if (
      row.distToZAtr !== null &&
      Math.abs(row.distToZAtr) <= FLOW_DEFAULTS.atZoneAtr
    )
      alerts.push({
        ...base,
        key: key + ":zone",
        title: row.symbol + " at entry zone",
        detail:
          "Price is within " + FLOW_DEFAULTS.atZoneAtr + " ATR of the entry.",
      });
    for (const sweep of row.setup.sweeps.filter((s) => s.reclaimed))
      alerts.push({
        ...base,
        key: key + ":reclaim:" + sweep.t,
        title: row.symbol + " sweep reclaimed",
        detail: sweep.level.label + " swept and reclaimed.",
      });
  }
  const users = await prisma.alertSettings.findMany({
    where: { flowAlerts: true },
    select: { userId: true },
  });
  for (const { userId } of users) {
    const used = await prisma.alertEvent.count({
      where: {
        userId,
        kind: "flow",
        firedAt: { gte: new Date(board.day - 19800000) },
      },
    });
    const fresh: FiredAlert[] = [];
    for (const alert of alerts) {
      if (used + fresh.length >= 12) break;
      try {
        await prisma.alertEvent.create({
          data: { ...alert, userId, firedAt: new Date(board.asOf) },
        });
        fresh.push(alert);
      } catch (error) {
        if ((error as { code?: string }).code !== "P2002") throw error;
      }
    }
    const statuses = await deliverAlerts(userId, fresh, board.asOf);
    for (const alert of fresh)
      await prisma.alertEvent.updateMany({
        where: { userId, key: alert.key },
        data: { delivery: JSON.stringify(statuses.get(alert.key) ?? {}) },
      });
  }
}
