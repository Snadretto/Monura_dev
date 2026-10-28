import { NextResponse, type NextRequest } from "next/server";
import { privateJson, withHouseholdApiTransaction } from "@/lib/server/households/http";
import { withPantryPlanningIntegration } from "@/lib/server/integrations/pantry-planning";
import { loadPantryBackend, loadPlanningBackend } from "@/lib/server/module-backend-loader";
import { handleRouteError, readJsonBody } from "@/lib/server/http";
import { PlanningConflictError } from "@/lib/server/errors";
export const dynamic = "force-dynamic";
type RouteContext = { params: Promise<{ id: string }> };

export async function PUT(request: NextRequest, route: RouteContext): Promise<NextResponse> {
  try {
    return await withPantryPlanningIntegration(request, async steps => {
      const input = await steps.planning(async context => {
        const { getPlanningIngredient, validatePantryLink } = await loadPlanningBackend();
        const id = (await route.params).id, payload = await readJsonBody(request), validated = validatePantryLink(payload);
        const ingredient = await getPlanningIngredient(context, id);
        if (!ingredient) return privateJson({ error: "Ingredient not found." }, 404);
        if (ingredient.revision !== validated.revision) throw new PlanningConflictError();
        return { id, payload };
      });
      if (input instanceof NextResponse) return input;
      const stock = await steps.pantry(async context => { const { readPantryStock } = await loadPantryBackend(); return readPantryStock(context); });
      if (stock instanceof NextResponse) return stock;
      return steps.planning(async context => {
        const { setPlanningPantryLink } = await loadPlanningBackend();
        const ingredient = await setPlanningPantryLink(context, input.id, input.payload, stock);
        return ingredient ? privateJson({ ingredient }) : privateJson({ error: "Ingredient not found." }, 404);
      });
    });
  } catch (error) { return handleRouteError(error); }
}

export async function DELETE(request: NextRequest, route: RouteContext): Promise<NextResponse> {
  try {
    return await withHouseholdApiTransaction(request, "planning", async context => {
      const { setPlanningPantryLink } = await loadPlanningBackend();
      const ingredient = await setPlanningPantryLink(context, (await route.params).id, await readJsonBody(request));
      return ingredient ? privateJson({ ingredient }) : privateJson({ error: "Ingredient not found." }, 404);
    });
  } catch (error) { return handleRouteError(error); }
}
