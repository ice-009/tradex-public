import { NextResponse } from "next/server";
import { authed } from "@/server/http";
import { clearFired } from "@/server/services/alerts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Clear the alert history and fired one-shot alerts. */
export const DELETE = authed("Alert history clear", "Unable to clear the history right now.", async (email) => {
  await clearFired(email);
  return NextResponse.json({ ok: true });
});
