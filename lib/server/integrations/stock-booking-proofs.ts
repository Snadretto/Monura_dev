import { createHash } from "node:crypto";
import type { PantryItem, PlannedMeal, PlanningIngredient, ShoppingListItem } from "@/lib/types";
import type { StockBookingKind, StockBookingSource } from "@/lib/stock-bookings";
import { quantityDecimal, scaleRecipeQuantity } from "@/lib/quantities";
import type { HouseholdContext } from "@/lib/server/households/context";
import { attestOwnerValue, assertOwnerValue, type OwnerProof } from "./owner-proof";
function canonical(value: unknown): string {
  if (Array.isArray(value))
    return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object")
    return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonical((value as Record<string, unknown>)[key])}`).join(",")}}`;
  return JSON.stringify(value);
}
export const bookingHash = (value: unknown) => createHash("sha256").update(canonical(value)).digest("hex");
export const bookingPurpose = (kind: StockBookingKind) => kind === "purchase" ? "stock-purchase" as const : "stock-cooking" as const;
export function positionFingerprint(item: PantryItem): string {
  const { expiryState: _expiry, daysUntilExpiry: _days, isLowStock: _low, isTrackedCategory: _tracked, ...stored } = item;
  return bookingHash(stored);
}
export function purchaseBookingSource(item: ShoppingListItem): StockBookingSource {
  const source = {
    kind: "purchase" as const, id: String(item.id), key: `${item.id}:${item.createdAt}:${item.purchaseGenerationId ?? "manual"}`,
    label: item.name, detail: [item.amount, item.unit].filter(Boolean).join(" "), ingredients: []
  };
  return { ...source, fingerprint: bookingHash({ source, item }) };
}
export function cookingBookingSource(meal: PlannedMeal, ingredients: PlanningIngredient[]): StockBookingSource {
  const source = {
    kind: "cooking" as const, id: meal.id, key: meal.id, label: meal.recipeSnapshot.title,
    detail: `${meal.scheduledOn} · ${meal.targetServings} servings`,
    ingredients: meal.recipeSnapshot.ingredients.map(line => {
      const current = ingredients.find(row => row.id === line.ingredientId);
      let quantity: string | null = null;
      if (line.quantity !== null && line.unit !== null) {
        try {
          quantity = quantityDecimal(scaleRecipeQuantity(line.quantity, line.unit, meal.recipeSnapshot.baseServings, meal.targetServings), "half_up");
        }
        catch { /* Actual quantities always need explicit confirmation. */ }
      }
      const baseUnit = line.unit === "kg" ? "g" : line.unit === "l" ? "ml" : line.unit;
      return {
        id: line.ingredientId, name: line.ingredientName, quantity, unit: baseUnit ?? current?.unit ?? "pcs", note: line.note,
        standardItemId: current?.pantryStandardItemId ?? null, referenceId: current?.pantryReferenceId ?? null
      };
    })
  };
  return { ...source, fingerprint: bookingHash({ source, meal, links: ingredients.filter(row => source.ingredients.some(line => line.id === row.id)) }) };
}
export type StockBookingSourceProof = OwnerProof<StockBookingSource>;
export function attestStockBookingSource(context: HouseholdContext, source: StockBookingSource) {
  return attestOwnerValue(context, source.kind === "purchase" ? "planning" : "recipes", bookingPurpose(source.kind), source.id, source);
}
export function assertStockBookingSource(context: HouseholdContext, kind: StockBookingKind, id: string, proof: StockBookingSourceProof) {
  return assertOwnerValue(context, kind === "purchase" ? "planning" : "recipes", bookingPurpose(kind), id, proof);
}
