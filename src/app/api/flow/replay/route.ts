import { authed, RequestError } from "@/server/http";
import { replayBoard } from "@/server/services/flow";
import { flowInstrument, flowDate, flowAt } from "@/server/services/flowParams";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
async function read(query: URLSearchParams) {
  const instrument = flowInstrument(query);
  const day = flowDate(query.get("day"));
  if (day === undefined) throw new RequestError("Choose a replay day.");
  return replayBoard(
    instrument,
    day,
    flowAt(query.get("at")) ?? day + 86400000 - 1,
  );
}
export const GET = authed(
  "Flow replay",
  "Flow replay unavailable.",
  async (_email, request: Request) =>
    Response.json(await read(new URL(request.url).searchParams)),
  () => ({ status: "error", error: "Flow replay unavailable." }),
);
