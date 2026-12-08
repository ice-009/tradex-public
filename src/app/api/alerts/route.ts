import { NextRequest, NextResponse } from "next/server";
import type { AlertRuleDto, AlertsResponse } from "@/contracts/api";
import { RequestError, authed } from "@/server/http";
import { createAlerts, listAlerts, parseAlert } from "@/server/services/alerts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Your server-side alerts and the newest that fired (issue #35). */
export const GET = authed("Alerts", "Unable to load your alerts right now.", async (email) => NextResponse.json<AlertsResponse>(await listAlerts(email)));

/** Create one alert (an AlertCreateRequest). 409 when the same alert is already armed. */
export const POST = authed("Alert create", "Unable to save the alert right now.", async (email, request: NextRequest) => {
  const [made] = await createAlerts(email, [parseAlert(await request.json().catch(() => null))]);
  if (!made) throw new RequestError("That alert is already set.", 409);
  return NextResponse.json<AlertRuleDto>(made);
});
