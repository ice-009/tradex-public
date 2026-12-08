import { NextRequest, NextResponse } from "next/server";
import type { AlertSettingsDto } from "@/contracts/api";
import { authed } from "@/server/http";
import { getAlertSettings, updateAlertSettings } from "@/server/services/alerts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Delivery settings (Telegram, web push, plan alerts, the brief). The bot token is never returned. */
export const GET = authed("Alert settings", "Unable to load the alert settings right now.", async (email) => NextResponse.json<AlertSettingsDto>(await getAlertSettings(email)));

/** Change them (an AlertSettingsUpdate). */
export const PUT = authed("Alert settings update", "Unable to save the alert settings right now.", async (email, request: NextRequest) =>
  NextResponse.json<AlertSettingsDto>(await updateAlertSettings(email, await request.json().catch(() => null))),
);
