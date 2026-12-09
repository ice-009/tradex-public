import "server-only";
import { gzipSync, gunzipSync } from "node:zlib";
import { prisma } from "@/server/db/prisma";
import {
  FLOW_ENGINE_VERSION,
  type FlowBoard,
  type FlowInstrument,
  type FlowPickRecord,
} from "@/core/flow/types";

export async function saveBoard(board: FlowBoard) {
  const instrument = board.instrument;
  const day = new Date(board.day);
  const at = new Date(board.asOf);
  await prisma.$transaction([
    ...board.picksToday.map((pick) =>
      prisma.flowPick.upsert({
        where: { id: instrument + ":" + pick.engineVersion + ":" + pick.id },
        update: {},
        create: {
          id: instrument + ":" + pick.engineVersion + ":" + pick.id,
          day,
          instrument,
          version: board.engineVersion,
          record: JSON.stringify(pick),
        },
      }),
    ),
    prisma.flowMinute.upsert({
      where: { instrument_at: { instrument, at } },
      update: {},
      create: { instrument, day, at, board: gzipSync(JSON.stringify(board)) },
    }),
  ]);
}

export async function storedBoard(
  instrument: FlowInstrument,
  day?: number,
  at?: number,
) {
  const row = await prisma.flowMinute.findFirst({
    where: {
      instrument,
      day: day === undefined ? undefined : new Date(day),
      at: at === undefined ? undefined : { lte: new Date(at) },
    },
    orderBy: { at: "desc" },
  });
  return row
    ? (JSON.parse(gunzipSync(row.board).toString()) as FlowBoard)
    : null;
}

export async function storedPicks(
  instrument: FlowInstrument,
  from: number,
  to: number,
) {
  const rows = await prisma.flowPick.findMany({
    where: {
      instrument,
      version: FLOW_ENGINE_VERSION,
      day: { gte: new Date(from), lte: new Date(to) },
    },
    orderBy: { day: "asc" },
  });
  return rows
    .map((row) => JSON.parse(row.record) as FlowPickRecord)
    .sort((a, b) => a.pickedAt - b.pickedAt);
}

/** A minute board is ~30 KB gzipped; ×375 minutes × 2 instruments ≈ 22 MB a day, so keep 15 days (~340 MB). Older days replay from stored bars. */
export async function pruneBoards(before: number) {
  await prisma.flowMinute.deleteMany({ where: { day: { lt: new Date(before) } } });
}
