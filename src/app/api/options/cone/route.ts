import { NextRequest, NextResponse } from "next/server";
import type { OptionConeResponse } from "@/contracts/api";
import { authed } from "@/server/http";
import { coneFor } from "@/server/services/optionCone";
import { pastDay } from "@/server/services/timeMachine";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** The chart's expected-move cones for an underlying (IV per expiry, sessions to expiry, the results move); ?asOf=YYYY-MM-DD: as of that day. */
export const GET = authed("Option cone", "Unable to load the expected move right now.", async (_email, request: NextRequest) => {
  const params = request.nextUrl.searchParams;
  const past = await pastDay(params.get("asOf"));
  return NextResponse.json<OptionConeResponse>(await coneFor(params.get("symbol") ?? "", past));
});
