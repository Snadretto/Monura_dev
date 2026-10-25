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
        const { prepareProcurementConfirmation } = await loadPlanningBackend();
        return await prepareProcurementConfirmation(context, (await route.params).id, await readJsonBody(request)) ?? privateJson({ error: "Preview not found." }, 404);
      });
      if (first instanceof NextResponse) return first;
      // Authorized immutable receipt replay precedes expiry/revision and stock reads.
      if (first.replay) return privateJson({ confirmation: first.replay });
      const stock = await steps.pantry(async context => { const { readPantryStock } = await loadPantryBackend(); return readPantryStock(context); });
      if (stock instanceof NextResponse) return stock;
      return steps.planning(async context => {
        const { confirmProcurementPreview } = await loadPlanningBackend();
        return privateJson({ confirmation: await confirmProcurementPreview(context, first.input!, stock, first.payload) });
      });
    });
  } catch (error) { return handleRouteError(error); }
}
