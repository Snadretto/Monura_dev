import { describe, expect, it } from "vitest";
import { buildPlanningStockSnapshot } from "@/lib/planning-stock";
import type { PantryStandardItem, PantryStockPositionInput, PlanningIngredient } from "@/lib/types";
const referenceId = "00000000-0000-4000-8000-000000000075";
const ingredient: PlanningIngredient = { id: "ingredient", name: "Rice", unit: "g", revision: 1, pantryStandardItemId: 1, pantryReferenceId: referenceId, createdAt: "x", updatedAt: "x" };
const catalog: PantryStandardItem = { id: 1, referenceId, name: "Rice", unit: "kg", category: "Pantry", createdAt: "x", updatedAt: "x" };
const position = (id: number, quantity = "0.2", unit = "kg", bestBefore: string | null = null): PantryStockPositionInput => ({ id, standardItemId: 1, name: "Rice", storageZone: `Zone ${id}`, quantity, unit, bestBefore });
function snapshot(positions: PantryStockPositionInput[], changes: Partial<PlanningIngredient> = {}, source: PantryStandardItem = catalog) {
  return buildPlanningStockSnapshot({ ingredients: [{ ...ingredient, ...changes }], catalog: [source], positions, scheduledOn: "2026-10-19", readAt: "2026-10-18T12:00:00Z", contextRevision: "context-a" });
}
describe("stock snapshot review contract", () => {
  it("sums exact compatible quantities across zones without minimum-stock inflation", () => {
    const result = snapshot([position(1), position(2, "300", "g")]);
    expect(result.ingredients[0]).toMatchObject({ eligibleQuantity: "500", exactEligibleQuantity: { numerator: "500", denominator: "1" }, baseUnit: "g", issues: [] });
  });
  it("never counts a matching name, missing or reused numeric identity", () => {
    expect(snapshot([position(1)], { pantryStandardItemId: null, pantryReferenceId: null }).ingredients[0]).toMatchObject({ eligibleQuantity: null, issues: ["unmapped"] });
    expect(snapshot([position(1)], {}, { ...catalog, referenceId: "other-reference" }).ingredients[0]).toMatchObject({ eligibleQuantity: null, positions: [], issues: ["missing_reference"] });
    const free = snapshot([{ ...position(1), standardItemId: null }]);
    expect(free.ingredients[0].eligibleQuantity).toBe("0"); expect(free.unassignedItems[0].issues).toContain("unassigned");
  });
  it("excludes earlier and invalid best-before dates, but includes the cooking day and no date", () => {
    const result = snapshot([position(1, "1", "g", "2026-10-18"), position(2, "2", "g", "2026-10-19"), position(3, "3", "g"), position(4, "4", "g", "2026-02-30")]).ingredients[0];
    expect(result.eligibleQuantity).toBe("5");
    expect(result.issues).toEqual(["expiry_review", "invalid_best_before"]);
  });
  it("retains incompatible/legacy, non-finite, negative and over-precision rows for review", () => {
    for (const quantity of ["NaN", "Infinity", "-1", "0.0001", "1000000000001"]) {
      const result = snapshot([position(1, quantity, "g")]).ingredients[0];
      expect(result.positions[0].quantity).toBe(quantity); expect(result.issues).toContain("invalid_stock_quantity"); expect(result.eligibleQuantity).toBe("0");
    }
    expect(snapshot([position(1, "1", "pack")]).ingredients[0].issues).toContain("incompatible_unit");
    expect(snapshot([position(1)], {}, { ...catalog, unit: "ml" }).ingredients[0]).toMatchObject({ eligibleQuantity: null, issues: ["incompatible_unit"] });
  });
  it("reports aggregate overflow without clamping or losing the rows", () => {
    const result = snapshot([position(1, "1000000000000", "g"), position(2, "1", "g")]).ingredients[0];
    expect(result.eligibleQuantity).toBeNull(); expect(result.exactEligibleQuantity).toBeNull(); expect(result.positions).toHaveLength(2); expect(result.issues).toContain("invalid_stock_quantity");
  });
});
