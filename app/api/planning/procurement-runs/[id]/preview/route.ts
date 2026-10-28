import { NextResponse, type NextRequest } from "next/server";
import { privateJson } from "@/lib/server/households/http";
import { withPantryPlanningIntegration } from "@/lib/server/integrations/pantry-planning";
import { loadPantryBackend, loadPlanningBackend } from "@/lib/server/module-backend-loader";
import { handleRouteError, readJsonBody } from "@/lib/server/http";
export const dynamic = "force-dynamic";
type RouteContext = { params: Promise<{ id: string }> };
export async function POST(request: NextRequest, route: RouteContext): Promise<NextResponse> {
  try {
    return await withPantryPlanningIntegration(request, async steps => {
      const first = await steps.planning(async context => {
        const { prepareProcurementPreview } = await loadPlanningBackend();
        return await prepareProcurementPreview(context, (await route.params).id, await readJsonBody(request)) ?? privateJson({ error: "Procurement run not found." }, 404);
      });
      if (first instanceof NextResponse) return first;
      const stock = await steps.pantry(async context => { const { readPantryStock } = await loadPantryBackend(); return readPantryStock(context); });
      if (stock instanceof NextResponse) return stock;
      return steps.planning(async context => {
        const { saveProcurementPreview } = await loadPlanningBackend();
        return privateJson({ preview: await saveProcurementPreview(context, first.input, stock, first.decisions) }, 201);
      });
    });
  } catch (error) { return handleRouteError(error); }
}
