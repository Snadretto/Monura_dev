import { changeProcurementRun } from "@/lib/server/integrations/recipes-runs";
import type { NextRequest, NextResponse } from "next/server";
import { handleRouteError } from "@/lib/server/http";

export const dynamic = "force-dynamic";
type RouteContext = { params: Promise<{ id: string }> };

export async function PATCH(request: NextRequest, context: RouteContext): Promise<NextResponse> {
  try { return await changeProcurementRun(request,(await context.params).id); }
  catch (error) { return handleRouteError(error); }
}
