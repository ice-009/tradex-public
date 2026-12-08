import { NextResponse } from "next/server";
import type { BriefResponse } from "@/contracts/api";
import { authed } from "@/server/http";
import { todaysBrief } from "@/server/services/brief";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Today's pre-market brief, built now (issue #35). */
export const GET = authed("Brief", "Unable to build today's brief right now.", async (email) => NextResponse.json<BriefResponse>({ brief: await todaysBrief(email) }));
