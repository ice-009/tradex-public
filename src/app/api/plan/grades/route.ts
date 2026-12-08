import { NextRequest, NextResponse } from "next/server";
import type { PlanGradesResponse } from "@/contracts/api";
import { authed } from "@/server/http";
import { planGrades } from "@/server/services/planGrades";
import { pastDay } from "@/server/services/timeMachine";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Every sealed idea graded on the stored bars, the default book, and each setup's live record
 * against its evidence, with the setups the plan holds back; with ?asOf=YYYY-MM-DD only seals
 * made by that day's close and bars up to it (the Time Machine).
 */
export const GET = authed(
  "Plan grades",
  "Unable to grade the sealed plan right now.",
  async (_email, request: NextRequest) => NextResponse.json<PlanGradesResponse>(await planGrades(await pastDay(request.nextUrl.searchParams.get("asOf")))),
  (): PlanGradesResponse => ({ status: "error", error: "Unable to grade the sealed plan right now." }),
);
