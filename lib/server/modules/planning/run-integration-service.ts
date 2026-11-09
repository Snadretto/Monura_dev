import { randomUUID } from "node:crypto";
import { attestOwnerValue, assertOwnerValue } from "@/lib/server/integrations/owner-proof";
import type { AuthorizedActiveRun, AuthorizedMealRange } from "@/lib/server/integrations/recipes-proofs";
import { isSeparatedPlanningContext, queryHouseholdDatabase, type HouseholdContext } from "@/lib/server/households/context";
import { HouseholdContextError, PlanningConflictError, ValidationError } from "@/lib/server/errors";
import { validateRunInput, planningRange } from "@/lib/server/recipe-meal-input";
import { planningId } from "@/lib/server/recipe-input";
import { fetchProcurementRuns } from "./meal-service";
import { lockPlanningMutation } from "./mutation-lock";

const query = (context: HouseholdContext, sql: string, params: readonly unknown[] = []) => queryHouseholdDatabase(context, "planning", sql, params);
export async function attestActiveProcurementRun(context: HouseholdContext): Promise<AuthorizedActiveRun> {
  if (!isSeparatedPlanningContext(context)) throw new HouseholdContextError();
  const run = (await fetchProcurementRuns(context)).find(run => run.status === "active") ?? null;
  return attestOwnerValue(context, "planning", "recipes-planning", "active-run", { run });
}
export async function prepareProcurementRunChange(context: HouseholdContext, id: string | null, value: unknown) {
  if (!isSeparatedPlanningContext(context)) throw new HouseholdContextError();
  const input = validateRunInput(value, id !== null);
  const run = id ? (await fetchProcurementRuns(context)).find(row => row.id === planningId(id)) : null;
  if (id && !run) return null;
  const range = planningRange(input.startOn ?? run!.startOn, input.endOn ?? run!.endOn);
  return { from: range.start, to: range.end };
}
export async function saveProcurementRunChange(context: HouseholdContext, id: string | null, value: unknown, meals: AuthorizedMealRange) {
  if (id !== null) id = planningId(id);
  const range = await prepareProcurementRunChange(context, id, value);
  if (!range) return null;
  assertOwnerValue(context, "recipes", "recipes-planning", `${range.from}:${range.to}`, meals);
  if (meals.count > 1000) throw new ValidationError("A procurement run can include at most 1000 meals.");
  await lockPlanningMutation(context);
  const input = validateRunInput(value, id !== null), runs = await fetchProcurementRuns(context);
  const current = id ? runs.find(row => row.id === id)! : null;
  if (current ? current.status !== "active" || current.revision !== input.revision : runs.some(run => run.status === "active")) throw new PlanningConflictError("The household procurement run changed. Refresh and try again.");
  const listId = input.shoppingListId ?? current!.shoppingListId;
  if (!(await query(context, "SELECT id FROM shopping_lists WHERE id=$1 FOR UPDATE", [listId])).rows.length) throw new ValidationError("Choose an existing shopping list in this household.");
  if (current && listId !== current.shoppingListId && (await query(context, "SELECT id FROM shopping_list_items WHERE run_id=$1 LIMIT 1", [id])).rows.length) throw new PlanningConflictError("The target list cannot change after this run generated shopping items.");
  const timestamp = new Date().toISOString();
  if (id) await query(context, "UPDATE planning_procurement_runs SET start_on=$1,end_on=$2,shopping_list_id=$3,revision=revision+1,updated_at=$4 WHERE id=$5", [range.from,range.to,listId,timestamp,id]);
  else { id = randomUUID(); await query(context, "INSERT INTO planning_procurement_runs (id,household_id,start_on,end_on,shopping_list_id,created_at,updated_at) VALUES ($1,$2,$3,$4,$5,$6,$6)", [id,context.householdId,range.from,range.to,listId,timestamp]); }
  return (await fetchProcurementRuns(context)).find(row => row.id === id)!;
}
