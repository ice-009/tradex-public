import { NextRequest, NextResponse } from "next/server";
import type { AiExplainResponse } from "@/contracts/api";
import { explainTrade } from "@/server/ai/explain";
import { authed } from "@/server/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** "Explain this trade": Claude on the trade's own Tradex numbers (an AiExplainRequest), cached per trade and as-of for the day. */
export const POST = authed(
  "AI explain",
  "Unable to explain this trade right now.",
  async (email, request: NextRequest) => NextResponse.json<AiExplainResponse>(await explainTrade(email, await request.json().catch(() => null))),
  () => ({ status: "error" }),
);
