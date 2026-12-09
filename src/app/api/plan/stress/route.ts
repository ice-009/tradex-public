import { NextRequest, NextResponse } from "next/server";
import type { StressPathsResponse } from "@/contracts/api";
import { authed, symbolList } from "@/server/http";
import { MAX_STRESS_SYMBOLS, stressPaths } from "@/server/services/stressPaths";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** The past crashes' daily paths of ?symbols=A,B, their sectors and NIFTY, for the stress test; "syncing" while the hub is read. */
export const GET = authed(
  "Plan stress",
  "Unable to load the crash history right now.",
  async (_email, request: NextRequest) => NextResponse.json<StressPathsResponse>(await stressPaths(symbolList(request.nextUrl.searchParams.get("symbols"), MAX_STRESS_SYMBOLS))),
  (): StressPathsResponse => ({ status: "error", error: "Unable to load the crash history right now." }),
);
