import type { PlannedMeal, PlanningIngredient, ProcurementRun } from "@/lib/types";
import type { GeneratedItem } from "@/lib/server/modules/planning/procurement-calculation";
import type { OwnerProof } from "./owner-proof";
export type PlanningProcurementBase = { run: ProcurementRun; shoppingList: { id: number; name: string }; generated: GeneratedItem[] };
export type AuthorizedPlanningInput = OwnerProof<PlanningProcurementBase>;
export type AuthorizedRecipesInput = OwnerProof<{ runId: string; from: string; to: string; meals: PlannedMeal[]; ingredients: PlanningIngredient[] }>;
export type AuthorizedMealRange = OwnerProof<{ from: string; to: string; count: number }>;
export type AuthorizedActiveRun = OwnerProof<{ run: ProcurementRun | null }>;
