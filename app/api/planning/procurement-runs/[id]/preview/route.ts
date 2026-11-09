import { NextResponse, type NextRequest } from "next/server";
import { privateJson } from "@/lib/server/households/http";
import { withRecipesIntegration } from "@/lib/server/integrations/recipes";
import { loadPantryBackend, loadPlanningBackend, loadRecipesBackend } from "@/lib/server/module-backend-loader";
import { handleRouteError, readJsonBody } from "@/lib/server/http";
export const dynamic = "force-dynamic";
type RouteContext = { params: Promise<{ id: string }> };
export async function POST(request: NextRequest, route: RouteContext): Promise<NextResponse> {
  try {
    return await withRecipesIntegration(request, "recipes-procurement", async steps => {
      const first = await steps.planning(async context => {
        const { readCoordinatedProcurementInput } = await loadPlanningBackend();
        const payload = await readJsonBody(request), input = await readCoordinatedProcurementInput(context, (await route.params).id);
        return input ? { input, payload } : privateJson({ error: "Procurement run not found." }, 404);
      });
      if (first instanceof NextResponse) return first;
      const source = await steps.recipes(async context => (await loadRecipesBackend()).readRecipesProcurementSource(context,first.input));
      if (source instanceof NextResponse) return source;
      const stock = await steps.pantry(async context => { const { readPantryStock } = await loadPantryBackend(); return readPantryStock(context); });
      if (stock instanceof NextResponse) return stock;
      return steps.planning(async context => {
        const { saveCoordinatedProcurementPreview } = await loadPlanningBackend();
        return privateJson({ preview: await saveCoordinatedProcurementPreview(context, first.input, source, stock, first.payload) }, 201);
      }, "write");
    });
  } catch (error) { return handleRouteError(error); }
}
