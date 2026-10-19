import type { ProcurementInput } from "@/lib/server/modules/planning/procurement-calculation";
import type { PlanningDemandStock, ProcurementDecisions } from "@/lib/types";

export const PROCUREMENT_RUN_ID = "00000000-0000-4000-8000-000000000077";
export const PROCUREMENT_PREVIEW_ID = "00000000-0000-4000-8000-000000000078";
export function procurementFixture(): { input: ProcurementInput; stock: PlanningDemandStock; decisions: ProcurementDecisions } {
  const referenceId = "00000000-0000-4000-8000-000000000079", timestamp = "2026-10-18T00:00:00Z";
  const input: ProcurementInput = {
    run: { id: PROCUREMENT_RUN_ID, startOn: "2026-10-19", endOn: "2026-11-01", shoppingListId: 7, status: "active", revision: 1, createdAt: timestamp, updatedAt: timestamp },
    shoppingList: { id: 7, name: "Weekly shopping" },
    ingredients: [{ id: "rice", name: "Rice", unit: "g", revision: 1, pantryStandardItemId: 1, pantryReferenceId: referenceId, createdAt: timestamp, updatedAt: timestamp }],
    generated: [],
    meals: [
      { id: "meal-a", scheduledOn: "2026-10-19", targetServings: "4", revision: 1, createdAt: timestamp, updatedAt: timestamp,
        recipeSnapshot: { schemaVersion: 1, recipeId: "recipe-a", recipeRevision: 2, title: "Rice bowl", baseServings: "2", instructions: "Cook", sourceUrl: null,
          ingredients: [{ id: "line-a", ingredientId: "rice", ingredientName: "Saved rice", quantity: "300", unit: "g", note: "Rinse" }] } },
      { id: "meal-b", scheduledOn: "2026-10-27", targetServings: "1", revision: 1, createdAt: timestamp, updatedAt: timestamp,
        recipeSnapshot: { schemaVersion: 1, recipeId: "recipe-b", recipeRevision: 1, title: "Another rice dish", baseServings: "1", instructions: "Cook", sourceUrl: null,
          ingredients: [{ id: "line-b", ingredientId: "rice", ingredientName: "Rice", quantity: "250", unit: "g", note: "" }] } }
    ]
  };
  return { input, stock: { readAt: timestamp,
    catalog: [{ id: 1, referenceId, name: "Rice", unit: "kg", category: "Pantry", createdAt: timestamp, updatedAt: timestamp }],
    positions: [
      { id: 1, standardItemId: 1, name: "Rice", storageZone: "Shelf", quantity: "0.2", unit: "kg", bestBefore: null },
      { id: 2, standardItemId: 1, name: "Rice", storageZone: "Cellar", quantity: "300", unit: "g", bestBefore: null }
    ] }, decisions: { expiryDecisions: [], purchaseDecisions: [] } };
}
