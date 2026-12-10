import { NextRequest } from "next/server";
import { chatResponse } from "@/server/ai/chat";
import { authed } from "@/server/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Ask anything (#165): an AiChatRequest in, the answer out as Server-Sent Events (AiChatEvent), grounded in Tradex's own data through read-only tools. */
export const POST = authed("AI chat", "Unable to answer right now.", async (email, request: NextRequest) => chatResponse(email, await request.json().catch(() => null)));
