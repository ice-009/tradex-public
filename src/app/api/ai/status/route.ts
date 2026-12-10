import { NextResponse } from "next/server";
import type { AiStatusResponse } from "@/contracts/api";
import { aiStatus } from "@/server/ai/explain";
import { authed } from "@/server/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Whether AI is on (ANTHROPIC_API_KEY set), and your tokens today against the daily cap. The terminal hides every AI control when it is off. */
export const GET = authed("AI status", "Unable to read the AI status right now.", async (email) => NextResponse.json<AiStatusResponse>(await aiStatus(email)));
