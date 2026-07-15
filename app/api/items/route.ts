import { NextResponse, type NextRequest } from "next/server";

import { requireModuleApiSession } from "@/lib/server/module-guard";
import { handleRouteError, readJsonBody } from "@/lib/server/http";
import { createItem, fetchItems } from "@/lib/server/monura-service";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest): Promise<NextResponse> {
  try {
    const authResult = await requireModuleApiSession(request, "pantry");
    if ("response" in authResult) {
      return authResult.response;
    }

    const { searchParams } = request.nextUrl;
    return NextResponse.json({
      items: await fetchItems({
        search: searchParams.get("search") || "",
        category: searchParams.get("category") || "all",
        location: searchParams.get("location") || "all",
        status: searchParams.get("status") || "all"
      })
    });
  } catch (error) {
    return handleRouteError(error);
  }
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  try {
    const authResult = await requireModuleApiSession(request, "pantry");
    if ("response" in authResult) {
      return authResult.response;
    }

    const item = await createItem(await readJsonBody(request));
    return NextResponse.json({ item }, { status: 201 });
  } catch (error) {
    return handleRouteError(error);
  }
}
