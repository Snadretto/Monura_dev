import { calendarDate } from "@/lib/planning-dates";
import { addQuantities, areQuantityUnitsCompatible, assertBaseQuantity, exactQuantity, normalizeQuantityUnit, parseDecimalQuantity, quantityDisplay, quantityFraction, quantityUnitDefinition, toBaseQuantity } from "@/lib/quantities";
import type { IngredientStock, PantryStandardItem, PantryStockPosition, PantryStockPositionInput, PlanningIngredient, PlanningStockSnapshot } from "@/lib/types";

function positionView(position: PantryStockPositionInput, unit?: string): PantryStockPosition {
  const result: PantryStockPosition = { ...position, issues: [], baseQuantity: null };
  if (position.standardItemId === null) result.issues.push("unassigned");
  if (!normalizeQuantityUnit(position.unit) || (unit && !areQuantityUnitsCompatible(position.unit, unit))) result.issues.push("incompatible_unit");
  try { result.baseQuantity = quantityFraction(toBaseQuantity(parseDecimalQuantity(position.quantity, { allowZero: true }), position.unit)); }
  catch { if (!result.issues.includes("incompatible_unit")) result.issues.push("invalid_stock_quantity"); }
  if (position.bestBefore !== null) {
    try { calendarDate(position.bestBefore); }
    catch { result.issues.push("invalid_best_before"); }
  }
  return result;
}

// A display/read contract, never a reservation or browser verification token.
// Cross-meal allocation belongs to #76; review stock is excluded from totals here.
export function buildPlanningStockSnapshot(input: {
  ingredients: PlanningIngredient[]; catalog: readonly PantryStandardItem[]; positions: readonly PantryStockPositionInput[];
  scheduledOn: string; readAt: string; contextRevision: string;
}): PlanningStockSnapshot {
  const date = calendarDate(input.scheduledOn);
  const ingredients: IngredientStock[] = input.ingredients.map(ingredient => {
    const baseUnit = quantityUnitDefinition(ingredient.unit).baseUnit;
    const result: IngredientStock = { ingredient, baseUnit, eligibleQuantity: null, exactEligibleQuantity: null, issues: [], positions: [] };
    if (ingredient.pantryStandardItemId === null || ingredient.pantryReferenceId === null) { result.issues.push("unmapped"); return result; }
    const catalog = input.catalog.find(item => item.id === ingredient.pantryStandardItemId && item.referenceId === ingredient.pantryReferenceId);
    if (!catalog) { result.issues.push("missing_reference"); return result; }
    if (!areQuantityUnitsCompatible(catalog.unit, ingredient.unit)) { result.issues.push("incompatible_unit"); return result; }
    let total = exactQuantity(BigInt(0));
    result.positions = input.positions.filter(position => position.standardItemId === catalog.id).map(position => {
      const view = positionView(position, ingredient.unit);
      if (position.bestBefore && !view.issues.includes("invalid_best_before") && position.bestBefore < date) view.issues.push("expiry_review");
      if (!view.issues.length && view.baseQuantity) total = addQuantities(total, exactQuantity(BigInt(view.baseQuantity.numerator), BigInt(view.baseQuantity.denominator)));
      return view;
    });
    result.issues = [...new Set(result.positions.flatMap(position => position.issues))];
    try { assertBaseQuantity(total); result.eligibleQuantity = quantityDisplay(total); result.exactEligibleQuantity = quantityFraction(total); }
    catch { result.issues.push("invalid_stock_quantity"); }
    return result;
  });
  return { schemaVersion: 1, readAt: input.readAt, scheduledOn: date, contextRevision: input.contextRevision, catalog: input.catalog, ingredients,
    unassignedItems: input.positions.filter(position => position.standardItemId === null).map(position => positionView(position)) };
}
