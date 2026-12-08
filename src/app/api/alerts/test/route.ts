import { NextRequest, NextResponse } from "next/server";
import type { AlertTestResponse } from "@/contracts/api";
import { authed } from "@/server/http";
import { sendTestMessage } from "@/server/services/alertDelivery";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** "Send test message": `?channel=telegram|push` (default both). */
export const POST = authed("Alert test", "Unable to send a test message right now.", async (email, request: NextRequest) => {
  const channel = request.nextUrl.searchParams.get("channel");
  return NextResponse.json<AlertTestResponse>(await sendTestMessage(email, channel === "telegram" || channel === "push" ? channel : "all"));
});
