import { NextResponse, type NextRequest } from "next/server";
import { privateJson } from "@/lib/server/households/http";
import { withRecipesIntegration } from "@/lib/server/integrations/recipes";
import { loadPantryBackend, loadRecipesBackend } from "@/lib/server/module-backend-loader";
import { handleRouteError, readJsonBody } from "@/lib/server/http";
import { PlanningConflictError } from "@/lib/server/errors";
export const dynamic = "force-dynamic";
type RouteContext = { params: Promise<{ id: string }> };

export async function PUT(request: NextRequest, route: RouteContext): Promise<NextResponse> {
  try {
    return await withRecipesIntegration(request, "recipes-pantry", async steps => {
      const input = await steps.recipes(async context => {
        const { getIngredient, validatePantryLink } = await loadRecipesBackend();
        const id = (await route.params).id, payload = await readJsonBody(request), validated = validatePantryLink(payload);
        const ingredient = await getIngredient(context, id);
        if (!ingredient) return privateJson({ error: "Ingredient not found." }, 404);
        if (ingredient.revision !== validated.revision) throw new PlanningConflictError();
        return { id, payload };
      });
      if (input instanceof NextResponse) return input;
      const stock = await steps.pantry(async context => { const { readPantryStock } = await loadPantryBackend(); return readPantryStock(context); });
      if (stock instanceof NextResponse) return stock;
      return steps.recipes(async context => {
        const { setRecipePantryLink } = await loadRecipesBackend();
        const ingredient = await setRecipePantryLink(context, input.id, input.payload, stock);
        return ingredient ? privateJson({ ingredient }) : privateJson({ error: "Ingredient not found." }, 404);
      }, "write");
    });
  } catch (error) { return handleRouteError(error); }
}

export async function DELETE(request: NextRequest, route: RouteContext): Promise<NextResponse> {
  try {
    return await withRecipesIntegration(request,"recipes-pantry", steps => steps.recipes(async context => {
      const { setRecipePantryLink } = await loadRecipesBackend();
      const ingredient = await setRecipePantryLink(context, (await route.params).id, await readJsonBody(request));
      return ingredient ? privateJson({ ingredient }) : privateJson({ error: "Ingredient not found." }, 404);
    }, "write"));
  } catch (error) { return handleRouteError(error); }
}
