import { randomUUID } from "node:crypto";
import { queryHouseholdDatabase, type HouseholdContext } from "@/lib/server/households/context";
import { assertPantryStockProof, type AuthorizedPantryStock } from "@/lib/server/integrations/pantry-stock-proof";
import { PlanningConflictError, ValidationError } from "@/lib/server/errors";
import type { DatabaseRow } from "@/lib/server/db";
import type { ProcurementConfirmation, ProcurementDecisions, ProcurementPreview } from "@/lib/types";
import { quantityDecimal, parseDecimalQuantity } from "@/lib/quantities";
import { fetchPlannedMeals, fetchProcurementRuns } from "./meal-service";
import { fetchPlanningIngredients } from "./recipe-service";
import { lockPlanningMutation } from "./mutation-lock";
import { planningId } from "./recipe-validation";
import { calculateProcurementPreview, canonicalJson, inputFingerprint, stockFingerprint, type GeneratedItem, type ProcurementInput } from "./procurement-calculation";
import { validateProcurementConfirmation, validateProcurementPreview } from "./procurement-validation";

const query = (context: HouseholdContext, text: string, params: readonly unknown[] = []) => queryHouseholdDatabase(context, "planning", text, params);
const json = <T>(value: unknown): T => (typeof value === "string" ? JSON.parse(value) : value) as T;
function previewDto(row: DatabaseRow): ProcurementPreview {
  return { id: String(row.id), runId: String(row.run_id), runRevision: Number(row.run_revision), contextRevision: String(row.context_revision), contractVersion: 1,
    shoppingList: json<ProcurementInput>(row.inputs).shoppingList,
    createdAt: String(row.created_at), expiresAt: String(row.expires_at), decisions: json(row.decisions), result: json(row.result) };
}
export async function readProcurementInput(context: HouseholdContext, id: string): Promise<ProcurementInput | null> {
  id = planningId(id);
  await lockPlanningMutation(context);
  const locked = (await query(context, "SELECT id FROM planning_procurement_runs WHERE id=$1 FOR UPDATE", [id])).rows[0];
  if (!locked) return null;
  const run = (await fetchProcurementRuns(context)).find(row => row.id === id)!;
  const list = (await query(context, "SELECT id,name FROM shopping_lists WHERE id=$1 FOR SHARE", [run.shoppingListId])).rows[0];
  if (!list) throw new PlanningConflictError("The target shopping list is no longer available.");
  const meals = await fetchPlannedMeals(context, run.startOn, run.endOn);
  const rows = (await query(context, "SELECT * FROM shopping_list_items WHERE run_id=$1 ORDER BY id FOR UPDATE", [id])).rows;
  const generated: GeneratedItem[] = rows.map(row => ({ itemId: Number(row.id), generationId: row.purchase_generation == null ? "" : String(row.purchase_generation), ingredientId: String(row.ingredient_id), name: String(row.name),
    quantity: quantityDecimal(parseDecimalQuantity(String(row.structured_quantity))), unit: row.unit as GeneratedItem["unit"], provenance: json(row.provenance), checked: Boolean(row.is_checked), amount: String(row.amount), details: String(row.details), notes: String(row.notes), updatedAt: String(row.updated_at) }));
  const used = new Set([...meals.flatMap(meal => meal.recipeSnapshot.ingredients.map(row => row.ingredientId)), ...generated.map(row => row.ingredientId)]);
  const ingredients = (await fetchPlanningIngredients(context)).filter(row => used.has(row.id)).sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  return { run, shoppingList: { id: Number(list.id), name: String(list.name) }, meals, ingredients, generated };
}
function requireActive(input: ProcurementInput, revision: number) {
  if (input.run.status !== "active" || input.run.revision !== revision) throw new PlanningConflictError("The procurement run changed. Create and review a new preview.");
}
export async function prepareProcurementPreview(context: HouseholdContext, id: string, value: unknown) {
  const validated = validateProcurementPreview(value);
  const input = await readProcurementInput(context, id);
  if (!input) return null;
  requireActive(input, validated.revision);
  return { input, decisions: validated.decisions };
}
export async function saveProcurementPreview(context: HouseholdContext, previous: ProcurementInput, stock: AuthorizedPantryStock, decisions: ProcurementDecisions): Promise<ProcurementPreview> {
  assertPantryStockProof(context, stock);
  const input = await readProcurementInput(context, previous.run.id);
  if (!input || inputFingerprint(input) !== inputFingerprint(previous)) throw new PlanningConflictError("Planning changed during the stock read. Create a new preview.");
  requireActive(input, previous.run.revision);
  const result = calculateProcurementPreview(input, stock, decisions), id = randomUUID(), timestamp = new Date();
  const createdAt = timestamp.toISOString(), expiresAt = new Date(timestamp.getTime() + 15 * 60 * 1000).toISOString();
  const row = (await query(context, `INSERT INTO planning_procurement_previews
    (id,household_id,run_id,identity_id,context_revision,run_revision,input_fingerprint,stock_fingerprint,inputs,stock,decisions,result,created_at,expires_at)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10::jsonb,$11::jsonb,$12::jsonb,$13,$14) RETURNING *`,
  [id, context.householdId, input.run.id, context.identityId, context.revision, input.run.revision, inputFingerprint(input), stockFingerprint(input, stock), JSON.stringify(input), JSON.stringify(stock), JSON.stringify(decisions), JSON.stringify(result), createdAt, expiresAt])).rows[0];
  return previewDto(row);
}

type ConfirmationPayload = ReturnType<typeof validateProcurementConfirmation>;
async function admittedPreview(context: HouseholdContext, id: string, payload: ConfirmationPayload) {
  // Same lock order as meal/link/shopping mutations and all confirmation requests.
  await lockPlanningMutation(context);
  await query(context, "SELECT id FROM planning_procurement_runs WHERE id=$1 FOR UPDATE", [planningId(id)]);
  const row = (await query(context, "SELECT * FROM planning_procurement_previews WHERE id=$1 AND run_id=$2 FOR UPDATE", [payload.previewId, id])).rows[0];
  if (!row || row.identity_id !== context.identityId) return null;
  if (row.context_revision !== context.revision) throw new PlanningConflictError("This preview belongs to an earlier household context. Create a new preview.");
  if (row.confirmation != null) {
    if (canonicalJson(json(row.confirmation_payload)) !== canonicalJson(payload)) throw new PlanningConflictError("This preview was already confirmed with different decisions.");
    return { row, replay: json<ProcurementConfirmation>(row.confirmation) };
  }
  if (Number(row.run_revision) !== payload.revision || new Date(String(row.expires_at)).getTime() <= Date.now()) throw new PlanningConflictError("This preview is expired or out of date. Create and review a new preview.");
  const preview = previewDto(row);
  if (canonicalJson(preview.decisions) !== canonicalJson(payload.decisions)) throw new PlanningConflictError("Decision changes require a new preview before confirmation.");
  if (preview.result.blocked || canonicalJson(preview.result.requiredAcknowledgements) !== canonicalJson(payload.acknowledgements)) throw new ValidationError("Resolve every purchase decision and acknowledge each review before confirming.");
  return { row, replay: null };
}
export async function prepareProcurementConfirmation(context: HouseholdContext, id: string, value: unknown) {
  const payload = validateProcurementConfirmation(value), admitted = await admittedPreview(context, id, payload);
  if (!admitted) return null;
  if (admitted.replay) return { payload, replay: admitted.replay, input: null };
  const input = await readProcurementInput(context, id);
  if (!input) return null;
  requireActive(input, payload.revision);
  if (inputFingerprint(input) !== admitted.row.input_fingerprint) throw new PlanningConflictError("Planning changed. Create and review a new preview.");
  return { payload, replay: null, input };
}
export async function confirmProcurementPreview(context: HouseholdContext, previous: ProcurementInput, stock: AuthorizedPantryStock, payload: ConfirmationPayload): Promise<ProcurementConfirmation> {
  assertPantryStockProof(context, stock);
  const admitted = await admittedPreview(context, previous.run.id, payload);
  if (!admitted) throw new PlanningConflictError();
  if (admitted.replay) return admitted.replay;
  const input = await readProcurementInput(context, previous.run.id);
  if (!input) throw new PlanningConflictError();
  requireActive(input, payload.revision);
  const inputHash = inputFingerprint(input), stockHash = stockFingerprint(input, stock);
  if (inputHash !== inputFingerprint(previous) || inputHash !== admitted.row.input_fingerprint || stockHash !== admitted.row.stock_fingerprint) throw new PlanningConflictError("Demand or Pantry stock changed. Create and review a new preview; no shopping items were changed.");
  const result = calculateProcurementPreview(input, stock, payload.decisions);
  if (result.blocked || canonicalJson(result.requiredAcknowledgements) !== canonicalJson(payload.acknowledgements)) throw new PlanningConflictError("Review requirements changed. Create a new preview.");
  const timestamp = new Date().toISOString(), listId = input.run.shoppingListId!;
  const createdItemIds: number[] = [], updatedItemIds: number[] = [], removedItemIds: number[] = [];
  const keep = new Set<string>();
  for (const line of result.lines) {
    if (line.purchase === null || line.purchase === "0") continue;
    keep.add(line.ingredientId);
    const current = input.generated.find(row => !row.checked && row.ingredientId === line.ingredientId);
    const sources = result.demand.ingredients.find(row => row.ingredientId === line.ingredientId)?.sources ?? [];
    if (current) {
      if (result.changes.some(change => change.kind === "keep" && change.itemId === current.itemId)) continue;
      await query(context, "UPDATE shopping_list_items SET amount=$1::text,unit=$2,structured_quantity=$1::text::numeric,provenance=$3::jsonb,updated_at=$4 WHERE id=$5", [line.purchase, line.unit, JSON.stringify(sources), timestamp, current.itemId]);
      updatedItemIds.push(current.itemId);
    } else {
      const row = (await query(context, `INSERT INTO shopping_list_items (shopping_list_id,name,amount,unit,source,run_id,ingredient_id,structured_quantity,provenance,household_id,created_at,updated_at)
        VALUES ($1,$2,$3::text,$4,'recipe_run',$5,$6,$3::text::numeric,$7::jsonb,$8,$9,$9) RETURNING id`, [listId, line.name, line.purchase, line.unit, input.run.id, line.ingredientId, JSON.stringify(sources), context.householdId, timestamp])).rows[0];
      createdItemIds.push(Number(row.id));
    }
  }
  for (const row of input.generated.filter(row => !row.checked && !keep.has(row.ingredientId))) {
    await query(context, "DELETE FROM shopping_list_items WHERE id=$1", [row.itemId]); removedItemIds.push(row.itemId);
  }
  await query(context, "UPDATE planning_procurement_runs SET revision=revision+1,updated_at=$1 WHERE id=$2", [timestamp, input.run.id]);
  if (createdItemIds.length || updatedItemIds.length || removedItemIds.length) await query(context, "UPDATE shopping_lists SET updated_at=$1 WHERE id=$2", [timestamp, listId]);
  const receipt: ProcurementConfirmation = { previewId: payload.previewId, runId: input.run.id, runRevision: input.run.revision + 1, shoppingListId: listId, confirmedAt: timestamp,
    stockReadAt: stock.readAt, stockFingerprint: stockHash, inputFingerprint: inputHash, createdItemIds, updatedItemIds, removedItemIds, result, decisions: payload.decisions };
  await query(context, "UPDATE planning_procurement_previews SET confirmation_payload=$1::jsonb,confirmation=$2::jsonb,confirmed_at=$3 WHERE id=$4", [JSON.stringify(payload), JSON.stringify(receipt), timestamp, payload.previewId]);
  return receipt;
}
