import { NextResponse, type NextRequest } from "next/server";
import { privateJson } from "@/lib/server/households/http";
import { withRecipesIntegration } from "@/lib/server/integrations/recipes";
import { assertPantryStockProof } from "@/lib/server/integrations/pantry-stock-proof";
import { loadPantryBackend, loadRecipesBackend } from "@/lib/server/module-backend-loader";
import { handleRouteError } from "@/lib/server/http";
import { PlanningConflictError } from "@/lib/server/errors";
import { planningDate } from "@/lib/server/recipe-meal-input";
import { buildPlanningStockSnapshot } from "@/lib/planning-stock";

export const dynamic = "force-dynamic";
export async function GET(request: NextRequest): Promise<NextResponse> {
  try {
    return await withRecipesIntegration(request, "recipes-pantry", async steps => {
      const input = await steps.recipes(async context => {
        const { fetchIngredients } = await loadRecipesBackend();
        return { ingredients: await fetchIngredients(context), scheduledOn: planningDate(request.nextUrl.searchParams.get("scheduled_on")) };
      });
      if (input instanceof NextResponse) return input;
      const stock = await steps.pantry(async context => { const { readPantryStock } = await loadPantryBackend(); return readPantryStock(context); });
      if (stock instanceof NextResponse) return stock;
      return steps.recipes(async context => {
        const { fetchIngredients } = await loadRecipesBackend();
        const current = await fetchIngredients(context);
        if (JSON.stringify(current) !== JSON.stringify(input.ingredients)) throw new PlanningConflictError("Ingredient links changed during the stock read. Refresh and review again.");
        assertPantryStockProof(context, stock);
        return privateJson({ snapshot: buildPlanningStockSnapshot({ ingredients: current, catalog: stock.catalog, positions: stock.positions, scheduledOn: input.scheduledOn, readAt: stock.readAt, contextRevision: context.revision }) });
      });
    });
  } catch (error) { return handleRouteError(error); }
}
