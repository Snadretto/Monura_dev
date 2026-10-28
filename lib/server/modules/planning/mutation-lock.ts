import { queryHouseholdDatabase, type HouseholdContext } from "@/lib/server/households/context";

// Always acquire before the active run and then meal/recipe/list row locks.
export async function lockPlanningMutation(context: HouseholdContext): Promise<void> {
  await queryHouseholdDatabase(context, "planning", "SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [`monura:planning:mutation:${context.householdId}`]);
}
