import { authed } from "@/server/http";
import { liveBoard } from "@/server/services/flow";
import { flowInstrument } from "@/server/services/flowParams";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
async function read(query: URLSearchParams) {
  const instrument = flowInstrument(query);
  return liveBoard(instrument);
}
export const GET = authed(
  "Flow board",
  "Flow board unavailable.",
  async (_email, request: Request) =>
    Response.json(await read(new URL(request.url).searchParams)),
  () => ({ status: "error", error: "Flow board unavailable." }),
);
