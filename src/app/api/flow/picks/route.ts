import { authed, RequestError } from "@/server/http";
import { flowPicks } from "@/server/services/flow";
import { flowInstrument, flowDate } from "@/server/services/flowParams";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
async function read(query: URLSearchParams) {
  const instrument = flowInstrument(query);
  const from = flowDate(query.get("from")),
    to = flowDate(query.get("to"));
  if (from !== undefined && to !== undefined && from > to)
    throw new RequestError("Start date is after end date.");
  return flowPicks(instrument, from, to);
}
export const GET = authed(
  "Flow picks",
  "Flow picks unavailable.",
  async (_email, request: Request) =>
    Response.json(await read(new URL(request.url).searchParams)),
  () => ({ status: "error", error: "Flow picks unavailable." }),
);
