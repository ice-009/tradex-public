import { NextRequest, NextResponse } from "next/server";
import type { AlertSettingsDto } from "@/contracts/api";
import { authed } from "@/server/http";
import { addPushSubscription, removePushSubscription } from "@/server/services/alerts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** This browser turned web push on: store its subscription (a PushSubscribeRequest). */
export const POST = authed("Push subscribe", "Unable to turn push on right now.", async (email, request: NextRequest) =>
  NextResponse.json<AlertSettingsDto>(await addPushSubscription(email, await request.json().catch(() => null))),
);

/** This browser turned push off (`{ endpoint }`). */
export const DELETE = authed("Push unsubscribe", "Unable to turn push off right now.", async (email, request: NextRequest) =>
  NextResponse.json<AlertSettingsDto>(await removePushSubscription(email, await request.json().catch(() => null))),
);
