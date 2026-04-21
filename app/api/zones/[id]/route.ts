import { NextResponse, type NextRequest } from "next/server";

import { requireApiSession } from "@/lib/server/auth";
import { handleRouteError, parsePositiveInteger, readJsonBody } from "@/lib/server/http";
import { deleteZone, updateZone } from "@/lib/server/monura-service";

export const dynamic = "force-dynamic";

type RouteContext = {
  params: Promise<{ id: string }>;
};

export async function PATCH(request: NextRequest, context: RouteContext): Promise<NextResponse> {
  try {
    const authResult = await requireApiSession(request);
    if ("response" in authResult) {
      return authResult.response;
    }

    const { id } = await context.params;
    const zone = await updateZone(parsePositiveInteger(id, "Zone id"), await readJsonBody(request));
    if (!zone) {
      return NextResponse.json({ error: "Zone not found." }, { status: 404 });
    }

    return NextResponse.json({ zone });
  } catch (error) {
    return handleRouteError(error);
  }
}

export { PATCH as PUT };

export async function DELETE(request: NextRequest, context: RouteContext): Promise<NextResponse> {
  try {
    const authResult = await requireApiSession(request);
    if ("response" in authResult) {
      return authResult.response;
    }

    const { id } = await context.params;
    const deleted = await deleteZone(parsePositiveInteger(id, "Zone id"));
    if (!deleted) {
      return NextResponse.json({ error: "Zone not found." }, { status: 404 });
    }

    return NextResponse.json({ deleted: true });
  } catch (error) {
    return handleRouteError(error);
  }
}
