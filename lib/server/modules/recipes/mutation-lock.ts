import { assertHouseholdMutation, type HouseholdContext } from "@/lib/server/households/context";

// The context acquired the shared mutex before taking authorization row locks.
// Nested ingredient/recipe/import writes reuse it; read contexts cannot escalate.
export async function lockRecipesMutation(context: HouseholdContext): Promise<void> {
  assertHouseholdMutation(context, "recipes");
}
