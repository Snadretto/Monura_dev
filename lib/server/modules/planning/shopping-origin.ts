import { randomUUID } from "node:crypto";
import { queryHouseholdDatabase, type HouseholdContext } from "@/lib/server/households/context";
import { PlanningConflictError } from "@/lib/server/errors";
import { lockPlanningMutation } from "./mutation-lock";
import type { DatabaseRow } from "@/lib/server/db";

export async function lockShoppingItem(context: HouseholdContext, id: number): Promise<(DatabaseRow & { run_status: string | null }) | null> {
  await lockPlanningMutation(context);
  const before = (await queryHouseholdDatabase(context, "planning", "SELECT run_id FROM shopping_list_items WHERE id=$1", [id])).rows[0];
  let runStatus: string | null = null;
  if (before?.run_id) runStatus = String((await queryHouseholdDatabase(context, "planning", "SELECT status FROM planning_procurement_runs WHERE id=$1 FOR UPDATE", [before.run_id])).rows[0]?.status);
  const row = (await queryHouseholdDatabase(context, "planning", "SELECT * FROM shopping_list_items WHERE id=$1 FOR UPDATE", [id])).rows[0];
  return row ? { ...row, run_status: runStatus } : null;
}
export async function guardShoppingOrigin(context: HouseholdContext, row: NonNullable<Awaited<ReturnType<typeof lockShoppingItem>>>, updates: Record<string, unknown> | null) {
  if (row.source !== "recipe_run") return {};
  if (updates === null) {
    if (row.run_status === "active") throw new PlanningConflictError("Use a procurement preview or cancel the run to remove generated items.");
    return {};
  }
  if ("amount" in updates || "unit" in updates) throw new PlanningConflictError("Recalculate generated quantities through a confirmed procurement preview.");
  let generation: { purchase_generation?: string | null } = {};
  if (typeof updates.is_checked === "boolean" && updates.is_checked !== Boolean(row.is_checked)) {
    if (!updates.is_checked) {
      const open = await queryHouseholdDatabase(context, "planning", "SELECT id FROM shopping_list_items WHERE run_id=$1 AND ingredient_id=$2 AND NOT is_checked AND id<>$3", [row.run_id, row.ingredient_id, row.id]);
      if (open.rows.length) throw new PlanningConflictError("Another open generated item exists. Resolve it through the run or cancel the run before reopening this purchase.");
    }
    generation = { purchase_generation: updates.is_checked ? randomUUID() : null };
  }
  if (row.run_status === "active") await queryHouseholdDatabase(context, "planning", "UPDATE planning_procurement_runs SET revision=revision+1,updated_at=$1 WHERE id=$2", [new Date().toISOString(), row.run_id]);
  return generation;
}
