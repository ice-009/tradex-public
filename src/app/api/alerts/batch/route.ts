import { NextRequest, NextResponse } from "next/server";
import type { AlertBatchRequest, AlertRuleDto } from "@/contracts/api";
import { RequestError, authed } from "@/server/http";
import { createAlerts, parseAlert } from "@/server/services/alerts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Create several alerts at once (a plan's levels); armed duplicates are skipped. Returns the ones made. */
export const POST = authed("Alert batch", "Unable to save the alerts right now.", async (email, request: NextRequest) => {
  const body = (await request.json().catch(() => null)) as Partial<AlertBatchRequest> | null;
  if (!Array.isArray(body?.alerts) || body.alerts.length > 50) throw new RequestError("Send 1 to 50 alerts.");
  return NextResponse.json<{ rules: AlertRuleDto[] }>({ rules: await createAlerts(email, body.alerts.map(parseAlert)) });
});
