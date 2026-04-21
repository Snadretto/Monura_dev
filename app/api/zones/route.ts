import { NextResponse, type NextRequest } from "next/server";

import { requireApiSession } from "@/lib/server/auth";
import { handleRouteError, readJsonBody } from "@/lib/server/http";
import { createZone, fetchZones } from "@/lib/server/monura-service";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest): Promise<NextResponse> {
  try {
    const authResult = await requireApiSession(request);
    if ("response" in authResult) {
      return authResult.response;
    }

    return NextResponse.json({ zones: await fetchZones() });
  } catch (error) {
    return handleRouteError(error);
  }
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  try {
    const authResult = await requireApiSession(request);
    if ("response" in authResult) {
      return authResult.response;
    }

    const zone = await createZone(await readJsonBody(request));
    return NextResponse.json({ zone }, { status: 201 });
  } catch (error) {
    return handleRouteError(error);
  }
}
