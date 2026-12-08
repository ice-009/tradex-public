import { NextRequest, NextResponse } from "next/server";
import type { ValueScreenResponse } from "@/contracts/api";
import { authed } from "@/server/http";
import { pastDay } from "@/server/services/timeMachine";
import { valueScreen } from "@/server/services/valueScreen";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** The value screen (issue #105); ?asOf=YYYY-MM-DD uses only statements public by that day and prices up to its close. */
export const GET = authed(
  "Value screen",
  "Unable to build the value screen right now.",
  async (_email, request: NextRequest) => NextResponse.json<ValueScreenResponse>(await valueScreen(await pastDay(request.nextUrl.searchParams.get("asOf")))),
  (): ValueScreenResponse => ({ status: "error", error: "Unable to build the value screen right now." }),
);
