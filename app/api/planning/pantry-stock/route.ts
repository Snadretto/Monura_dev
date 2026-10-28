import { NextResponse, type NextRequest } from "next/server";
import { privateJson } from "@/lib/server/households/http";
import { withPantryPlanningIntegration } from "@/lib/server/integrations/pantry-planning";
import { assertPantryStockProof } from "@/lib/server/integrations/pantry-stock-proof";
import { loadPantryBackend, loadPlanningBackend } from "@/lib/server/module-backend-loader";
import { handleRouteError } from "@/lib/server/http";
import { PlanningConflictError } from "@/lib/server/errors";
import { planningDate } from "@/lib/server/modules/planning/meal-validation";
import { buildPlanningStockSnapshot } from "@/lib/planning-stock";

export const dynamic = "force-dynamic";
export async function GET(request: NextRequest): Promise<NextResponse> {
  try {
    return await withPantryPlanningIntegration(request, async steps => {
      const input = await steps.planning(async context => {
        const { fetchPlanningIngredients } = await loadPlanningBackend();
        return { ingredients: await fetchPlanningIngredients(context), scheduledOn: planningDate(request.nextUrl.searchParams.get("scheduled_on")) };
      });
      if (input instanceof NextResponse) return input;
      const stock = await steps.pantry(async context => { const { readPantryStock } = await loadPantryBackend(); return readPantryStock(context); });
      if (stock instanceof NextResponse) return stock;
      return steps.planning(async context => {
        const { fetchPlanningIngredients } = await loadPlanningBackend();
        const current = await fetchPlanningIngredients(context);
        if (JSON.stringify(current) !== JSON.stringify(input.ingredients)) throw new PlanningConflictError("Ingredient links changed during the stock read. Refresh and review again.");
        assertPantryStockProof(context, stock);
        return privateJson({ snapshot: buildPlanningStockSnapshot({ ingredients: current, catalog: stock.catalog, positions: stock.positions, scheduledOn: input.scheduledOn, readAt: stock.readAt, contextRevision: context.revision }) });
      });
    });
  } catch (error) { return handleRouteError(error); }
}
