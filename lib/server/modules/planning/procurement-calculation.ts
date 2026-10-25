import { createHash } from "node:crypto";
import { calculatePlanningDemand } from "@/lib/planning-demand";
import { addQuantities, areQuantityUnitsCompatible, assertBaseQuantity, compareQuantities, exactQuantity, parseDecimalQuantity, purchaseQuantity, quantityDecimal, quantityDisplay, quantityFraction, QuantityError, subtractQuantities, toBaseQuantity } from "@/lib/quantities";
import { calendarDate } from "@/lib/planning-dates";
import { PlanningConflictError, ValidationError } from "@/lib/server/errors";
import type { PlannedMeal, PlanningIngredient, PlanningDemandStock, ProcurementRun, ProcurementPurchase, ProcurementDecisions, ProcurementPreviewResult, PlanningExpiryApproval } from "@/lib/types";

export type ProcurementInput = { run: ProcurementRun; shoppingList: { id: number; name: string }; meals: PlannedMeal[]; ingredients: PlanningIngredient[]; generated: GeneratedItem[] };
export type GeneratedItem = ProcurementPurchase & { checked: boolean; amount: string; details: string; notes: string; updatedAt: string };
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonicalJson((value as Record<string, unknown>)[key])}`).join(",")}}`;
}
export const fingerprint = (value: unknown) => createHash("sha256").update(canonicalJson(value)).digest("hex");
const textOrder = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;
export const inputFingerprint = (input: ProcurementInput) => fingerprint({ ...input,
  meals: [...input.meals].sort((a, b) => textOrder(a.scheduledOn, b.scheduledOn) || textOrder(a.createdAt, b.createdAt) || textOrder(a.id, b.id)),
  ingredients: [...input.ingredients].sort((a, b) => textOrder(a.id, b.id)), generated: [...input.generated].sort((a, b) => a.itemId - b.itemId)
});
export function stockFingerprint(input: ProcurementInput, stock: PlanningDemandStock): string {
  const ids = new Set(input.ingredients.map(row => row.pantryStandardItemId));
  return fingerprint({ references: [...input.ingredients].sort((a, b) => textOrder(a.id, b.id)).map(row => [row.id, row.pantryStandardItemId, row.pantryReferenceId]),
    catalog: stock.catalog.filter(row => ids.has(row.id)).map(row => ({ id: row.id, referenceId: row.referenceId, unit: row.unit })).sort((a, b) => a.id - b.id),
    positions: stock.positions.filter(row => row.standardItemId !== null && ids.has(row.standardItemId)).map(row => ({ ...row })).sort((a, b) => a.id - b.id) });
}
export function positionFingerprint(stock: PlanningDemandStock, id: number): string {
  const row = stock.positions.find(row => row.id === id);
  return fingerprint({ position: row ?? null, referenceId: stock.catalog.find(item => item.id === row?.standardItemId)?.referenceId ?? null });
}
const zero = exactQuantity(BigInt(0));
const view = (value: typeof zero) => ({ exact: quantityFraction(value), display: quantityDisplay(value) });

export function calculateProcurementPreview(input: ProcurementInput, stock: PlanningDemandStock, decisions: ProcurementDecisions): ProcurementPreviewResult {
  try { return calculateResult(input, stock, decisions); }
  catch (error) { if (error instanceof QuantityError) throw new ValidationError(error.message); throw error; }
}
function calculateResult(input: ProcurementInput, stock: PlanningDemandStock, decisions: ProcurementDecisions): ProcurementPreviewResult {
  const approvals: PlanningExpiryApproval[] = [];
  for (const decision of decisions.expiryDecisions) {
    const position = stock.positions.find(row => row.id === decision.item_id), item = stock.catalog.find(row => row.id === position?.standardItemId);
    if (!position || !item || positionFingerprint(stock, position.id) !== decision.expected_item_fingerprint || !position.bestBefore || position.bestBefore >= decision.scheduled_on) throw new PlanningConflictError("The stock behind an expiry decision changed. Create a new preview.");
    const ingredient = input.ingredients.find(row => row.pantryStandardItemId === item.id && row.pantryReferenceId === item.referenceId);
    if (!ingredient || !input.meals.some(meal => meal.scheduledOn === decision.scheduled_on && meal.recipeSnapshot.ingredients.some(row => row.ingredientId === ingredient.id && row.quantity !== null))) throw new ValidationError("Expiry decision does not match a planned ingredient/date.");
    // Validate exclusions too; no foreign/invalid position tokens are accepted.
    if (!areQuantityUnitsCompatible(position.unit, ingredient.unit) || !areQuantityUnitsCompatible(item.unit, ingredient.unit)) throw new ValidationError("An expiry decision needs compatible stock units.");
    try { calendarDate(position.bestBefore); toBaseQuantity(parseDecimalQuantity(position.quantity, { allowZero: true }), position.unit); }
    catch { throw new ValidationError("An expiry decision cannot include invalid stock quantities or dates."); }
    const approval = { positionId: position.id, standardItemId: item.id, referenceId: item.referenceId, quantity: position.quantity, unit: position.unit, bestBefore: position.bestBefore, scheduledOn: decision.scheduled_on };
    if (decision.include) approvals.push(approval);
  }
  let demand;
  try { demand = calculatePlanningDemand({ ...input, stock, expiryApprovals: approvals }); }
  catch (error) { throw new ValidationError((error as Error).message); }
  const result: ProcurementPreviewResult = { demand, changes: [], lines: [], purchases: input.generated.filter(row => row.checked).map(({ itemId, generationId, ingredientId, name, quantity, unit, provenance }) => ({ itemId, generationId, ingredientId, name, quantity, unit, provenance })),
    expiryOptions: [], reviews: demand.reviews.map(row => {
      const ingredient = demand.ingredients.find(i => i.ingredientId === row.ingredientId);
      const source = ingredient?.sources.find(source => source.mealId === row.mealId && (row.recipeLineId === null || source.recipeLineId === row.recipeLineId));
      const position = stock.positions.find(position => position.id === row.positionId);
      const detail = [ingredient?.ingredientName ?? "Stock", source?.recipeTitle, row.scheduledOn,
        row.code === "unquantified" ? source?.note : null, position?.storageZone,
        position ? `${position.quantity} ${position.unit}${position.bestBefore ? ` · best before ${position.bestBefore}` : ""}` : null].filter(Boolean).join(" · ");
      return { id: row.id, code: row.code, detail, blocking: row.code === "stock_unavailable" };
    }), requiredAcknowledgements: [], blocked: false };
  for (const row of [...demand.reviews.filter(row => row.code === "expiry_review"), ...decisions.expiryDecisions.map(decision => ({ positionId: decision.item_id, scheduledOn: decision.scheduled_on, ingredientId: input.ingredients.find(ingredient => ingredient.pantryStandardItemId === stock.positions.find(position => position.id === decision.item_id)?.standardItemId)!.id }))]) {
    const position = stock.positions.find(position => position.id === row.positionId)!;
    if (!result.expiryOptions.some(option => option.itemId === position.id && option.scheduledOn === row.scheduledOn)) result.expiryOptions.push({ itemId: position.id, scheduledOn: row.scheduledOn!, fingerprint: positionFingerprint(stock, position.id),
      storageZone: position.storageZone, quantity: position.quantity, unit: position.unit, bestBefore: position.bestBefore!, ingredientName: demand.ingredients.find(i => i.ingredientId === row.ingredientId)!.ingredientName });
  }
  for (const decision of decisions.purchaseDecisions) if (!result.purchases.some(row => row.itemId === decision.shopping_item_id)) throw new ValidationError("Purchase decisions must refer to checked generations in this run.");
  const ids = new Set([...demand.ingredients.map(row => row.ingredientId), ...result.purchases.map(row => row.ingredientId)]);
  for (const id of [...ids].sort()) {
    const entry = demand.ingredients.find(row => row.ingredientId === id), ingredient = input.ingredients.find(row => row.id === id)!;
    const purchases = result.purchases.filter(row => row.ingredientId === id);
    let purchased = zero;
    for (const row of purchases) {
      const decision = decisions.purchaseDecisions.find(value => value.shopping_item_id === row.itemId);
      const reviewId = `checked_purchase:${row.itemId}:${row.generationId}`;
      result.reviews.push({ id: reviewId, code: "checked_purchase_review", detail: `${row.name}: ${row.quantity} ${row.unit} already marked picked. Confirm whether it was recorded in Pantry or remains available outside stock.`, blocking: !decision });
      if (decision?.decision === "purchased_not_stocked") {
        const amount = parseDecimalQuantity(decision.quantity!, { allowZero: true });
        if (compareQuantities(amount, parseDecimalQuantity(row.quantity)) > 0) throw new ValidationError("The confirmed purchase quantity exceeds its checked generation.");
        purchased = assertBaseQuantity(addQuantities(purchased, amount));
      }
    }
    const shortage = entry ? entry.shortage === null ? null : exactQuantity(BigInt(entry.shortage.exact.numerator), BigInt(entry.shortage.exact.denominator)) : zero;
    const surplus = shortage && compareQuantities(purchased, shortage) > 0 ? subtractQuantities(purchased, shortage) : zero;
    if (compareQuantities(surplus, zero) > 0) {
      const accepted = purchases.every(row => {
        const decision = decisions.purchaseDecisions.find(value => value.shopping_item_id === row.itemId);
        return decision?.decision !== "purchased_not_stocked" || decision.accept_surplus === true;
      });
      result.reviews.push({ id: `purchase_surplus:${id}`, code: "purchase_surplus", detail: `${ingredient.name}: ${quantityDisplay(surplus)} ${purchases[0].unit} purchased surplus. Explicitly accept the surplus before confirming.`, blocking: !accepted });
    }
    const unit = entry?.baseUnit ?? purchases[0].unit;
    const remaining = shortage === null ? null : compareQuantities(shortage, purchased) > 0 ? subtractQuantities(shortage, purchased) : zero;
    const rounded = remaining === null ? null : purchaseQuantity(remaining, unit);
    result.lines.push({ ingredientId: id, name: ingredient.name, unit, shortage: shortage === null ? null : view(shortage), purchased: view(purchased), surplus: shortage === null ? null : view(surplus),
      openNeed: remaining === null ? null : view(remaining), purchase: rounded === null ? null : quantityDecimal(rounded), roundingExtra: rounded === null ? null : view(subtractQuantities(rounded, remaining!)) });
  }
  result.blocked = result.reviews.some(row => row.blocking);
  result.requiredAcknowledgements = result.reviews.map(row => row.id).sort();
  const retained = new Set<string>();
  for (const line of result.lines) {
    if (line.purchase === null || line.purchase === "0") continue;
    retained.add(line.ingredientId);
    const current = input.generated.find(row => !row.checked && row.ingredientId === line.ingredientId);
    const provenance = demand.ingredients.find(row => row.ingredientId === line.ingredientId)?.sources ?? [];
    const unchanged = current && current.quantity === line.purchase && current.amount === line.purchase && current.unit === line.unit && canonicalJson(current.provenance) === canonicalJson(provenance);
    result.changes.push({ kind: !current ? "create" : unchanged ? "keep" : "update", itemId: current?.itemId ?? null, ingredientId: line.ingredientId,
      name: current?.name ?? line.name, previousQuantity: current?.quantity ?? null, quantity: line.purchase, unit: line.unit });
  }
  for (const row of input.generated.filter(row => !row.checked && !retained.has(row.ingredientId))) {
    result.changes.push({ kind: "remove", itemId: row.itemId, ingredientId: row.ingredientId, name: row.name, previousQuantity: row.quantity, quantity: null, unit: row.unit });
  }
  return result;
}
