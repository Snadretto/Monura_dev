import { assertPantryStockProof, type AuthorizedPantryStock } from "@/lib/server/integrations/pantry-stock-proof";
import { queryHouseholdDatabase, type HouseholdContext } from "@/lib/server/households/context";
import { PlanningConflictError, ValidationError } from "@/lib/server/errors";
import { areQuantityUnitsCompatible } from "@/lib/quantities";
import { expectedRevision, planningId, planningObject } from "./recipe-validation";
import { getPlanningIngredient } from "./recipe-service";
import { lockPlanningMutation } from "./mutation-lock";

export function validatePantryLink(value: unknown, unlink = false) {
  const payload = planningObject(value, unlink ? ["expected_revision"] : ["expected_revision", "standard_item_id", "reference_id"]);
  const revision = expectedRevision(payload.expected_revision);
  if (unlink) return { revision, standardItemId: null, referenceId: null };
  if (typeof payload.standard_item_id !== "number" || !Number.isInteger(payload.standard_item_id) || payload.standard_item_id <= 0 || payload.standard_item_id > 2147483647) throw new ValidationError("standard_item_id must be a positive integer.");
  return { revision, standardItemId: payload.standard_item_id, referenceId: planningId(payload.reference_id, "reference_id") };
}

export async function setPlanningPantryLink(context: HouseholdContext, id: string, value: unknown, stock?: AuthorizedPantryStock) {
  id = planningId(id);
  const input = validatePantryLink(value, stock === undefined);
  if (stock) assertPantryStockProof(context, stock);
  await lockPlanningMutation(context);
  const runs = await queryHouseholdDatabase(context, "planning", "SELECT id FROM planning_procurement_runs WHERE status='active' FOR UPDATE");
  const current = (await queryHouseholdDatabase(context, "planning", "SELECT revision FROM planning_ingredients WHERE id=$1 FOR UPDATE", [id])).rows[0];
  if (!current) return null;
  if (Number(current.revision) !== input.revision) throw new PlanningConflictError();
  const ingredient = (await getPlanningIngredient(context, id))!;
  if (stock) {
    const target = stock.catalog.find(item => item.id === input.standardItemId && item.referenceId === input.referenceId);
    if (!target) throw new PlanningConflictError("The Pantry reference no longer exists. Reload the catalog and choose explicitly.");
    if (!areQuantityUnitsCompatible(target.unit, ingredient.unit)) throw new PlanningConflictError("The Pantry item and ingredient must use compatible units.");
    const duplicate = await queryHouseholdDatabase(context, "planning", "SELECT id FROM planning_ingredients WHERE pantry_reference_id=$1 AND id<>$2", [input.referenceId, id]);
    if (duplicate.rows.length) throw new PlanningConflictError("This Pantry item is already linked to another ingredient.");
  }
  if (ingredient.pantryStandardItemId === input.standardItemId && ingredient.pantryReferenceId === input.referenceId) return ingredient;
  const timestamp = new Date().toISOString();
  await queryHouseholdDatabase(context, "planning", "UPDATE planning_ingredients SET pantry_standard_item_id=$1,pantry_reference_id=$2,revision=revision+1,updated_at=$3 WHERE id=$4", [input.standardItemId, input.referenceId, timestamp, id]);
  for (const run of runs.rows) await queryHouseholdDatabase(context, "planning", "UPDATE planning_procurement_runs SET revision=revision+1,updated_at=$1 WHERE id=$2", [timestamp, run.id]);
  return getPlanningIngredient(context, id);
}
