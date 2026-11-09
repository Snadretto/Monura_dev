import { NextResponse, type NextRequest } from "next/server";
import { privateJson } from "@/lib/server/households/http";
import { readJsonBody } from "@/lib/server/http";
import { loadPlanningBackend, loadRecipesBackend } from "@/lib/server/module-backend-loader";
import { withRecipesIntegration } from "./recipes";

export async function changeProcurementRun(request: NextRequest, id: string | null): Promise<NextResponse> {
  return withRecipesIntegration(request,"recipes-planning",async steps => {
    const prepared = await steps.planning(async context => {
      const payload = await readJsonBody(request), range = await (await loadPlanningBackend()).prepareProcurementRunChange(context,id,payload);
      return range ? { payload, range } : privateJson({error:"Procurement run not found."},404);
    });
    if (prepared instanceof NextResponse) return prepared;
    const meals = await steps.recipes(async context => (await loadRecipesBackend()).readRecipeMealRange(context,prepared.range.from,prepared.range.to));
    if (meals instanceof NextResponse) return meals;
    return steps.planning(async context => {
      const run = await (await loadPlanningBackend()).saveProcurementRunChange(context,id,prepared.payload,meals);
      return run ? privateJson({run},id ? 200 : 201) : privateJson({error:"Procurement run not found."},404);
    },"write");
  });
}
