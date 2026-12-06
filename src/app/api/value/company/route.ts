import { NextRequest, NextResponse } from "next/server";
import type { ValueCompanyResponse } from "@/contracts/api";
import { authed } from "@/server/http";
import { pastDay } from "@/server/services/timeMachine";
import { valueCompany } from "@/server/services/valueCompany";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** One company's statement history and monthly P/E for the Value drawer (issue #105); ?asOf=YYYY-MM-DD: only what was public by that day. */
export const GET = authed(
  "Value company",
  "Unable to read the company's statements right now.",
  async (_email, request: NextRequest) => {
    const params = request.nextUrl.searchParams;
    return NextResponse.json<ValueCompanyResponse>(await valueCompany(params.get("symbol") ?? "", await pastDay(params.get("asOf"))));
  },
  (): ValueCompanyResponse => ({ status: "error", error: "Unable to read the company's statements right now." }),
);
