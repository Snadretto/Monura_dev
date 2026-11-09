import type { HouseholdSessionPayload, Recipe, PlanningIngredient } from "../../../lib/types";

export const session: HouseholdSessionPayload = {
  authenticated: true,
  user: { username: "synthetic", displayName: "Synthetic member", email: "synthetic@example.invalid" },
  households: [{ id: "a", name: "Household A" }, { id: "b", name: "Household B" }],
  activeHousehold: { id: "a", name: "Household A" },
  contextRevision: "synthetic-revision-a", csrfToken: "synthetic-csrf", isInstanceAdmin: false, logoutUrl: "/auth/logout"
};
export const ingredient: PlanningIngredient = {
  id: "00000000-0000-4000-8000-000000000001", name: "Rice", unit: "g", revision: 1,
  pantryStandardItemId: null, pantryReferenceId: null, createdAt: "2026-11-09", updatedAt: "2026-11-09"
};
export const recipe: Recipe = {
  id: "00000000-0000-4000-8000-000000000010", title: "Rice bowl", baseServings: "2", instructions: "Cook slowly.", sourceUrl: null,
  archived: false, revision: 1, createdAt: "2026-11-09", updatedAt: "2026-11-09",
  ingredients: [{ id: "line1", ingredientId: ingredient.id, ingredientName: ingredient.name, quantity: "300", unit: "g", note: "Rinse" }]
};
