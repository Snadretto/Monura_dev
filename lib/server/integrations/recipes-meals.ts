import { NextResponse, type NextRequest } from "next/server";
import { withHouseholdApiTransaction } from "@/lib/server/households/http";
import type { HouseholdContext } from "@/lib/server/households/context";
import type { AuthorizedActiveRun } from "./recipes-proofs";
import { withRecipesIntegration } from "./recipes";
import { loadPlanningBackend } from "@/lib/server/module-backend-loader";

export async function withRecipesMealMutation(request: NextRequest, callback: (context: HouseholdContext, activeRun?: AuthorizedActiveRun) => Promise<NextResponse>): Promise<NextResponse> {
  const available = await withHouseholdApiTransaction(request, "recipes", async context => context.availableModuleIds.includes("planning"), { access: "read" });
  if (available instanceof NextResponse) return available;
  if (!available) return withHouseholdApiTransaction(request, "recipes", context => callback(context));
  return withRecipesIntegration(request, "recipes-planning", async steps => {
    const active = await steps.planning(async context => (await loadPlanningBackend()).attestActiveProcurementRun(context));
    if (active instanceof NextResponse) return active;
    return steps.recipes(context => callback(context, active), "write");
  });
}
