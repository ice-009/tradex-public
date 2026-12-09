import { authed, RequestError } from "@/server/http";
import { setupFor } from "@/server/services/flow";
import { flowInstrument, flowAt } from "@/server/services/flowParams";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
async function read(query: URLSearchParams) {
  const instrument = flowInstrument(query);
  const symbol = (query.get("symbol") ?? "").toUpperCase();
  if (!/^[A-Z0-9&_.-]{1,40}$/.test(symbol))
    throw new RequestError("Invalid symbol.");
  return setupFor(instrument, symbol, flowAt(query.get("at")));
}
export const GET = authed(
  "Flow setup",
  "Flow setup unavailable.",
  async (_email, request: Request) =>
    Response.json(await read(new URL(request.url).searchParams)),
  () => ({ status: "error", error: "Flow setup unavailable." }),
);
