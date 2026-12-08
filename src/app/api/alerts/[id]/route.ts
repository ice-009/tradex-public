import { NextRequest, NextResponse } from "next/server";
import type { AlertRuleDto } from "@/contracts/api";
import { authed } from "@/server/http";
import { deleteAlert, rearmAlert } from "@/server/services/alerts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

/** Re-arm a fired alert (`{ currentPrice }` sets its direction from where the price is now). */
export const PATCH = authed("Alert re-arm", "Unable to re-arm the alert right now.", async (email, request: NextRequest, context: Context) =>
  NextResponse.json<AlertRuleDto>(await rearmAlert(email, (await context.params).id, await request.json().catch(() => null))),
);

/** Delete an alert. */
export const DELETE = authed("Alert delete", "Unable to delete the alert right now.", async (email, _request: NextRequest, context: Context) => {
  await deleteAlert(email, (await context.params).id);
  return NextResponse.json({ ok: true });
});
