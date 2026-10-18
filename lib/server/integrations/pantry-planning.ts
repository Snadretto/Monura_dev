import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { withHouseholdApiTransaction } from "@/lib/server/households/http";
import type { HouseholdContext } from "@/lib/server/households/context";
import { HouseholdContextError, HouseholdUnavailableError, ModuleUnavailableError, AuthorizationError, AuthenticationError, ValidationError, PantrySnapshotUnavailableError } from "@/lib/server/errors";

type Scope = Pick<HouseholdContext, "householdId" | "identityId" | "revision">;
type Steps = {
  planning: <T>(work: (context: HouseholdContext) => Promise<T>) => Promise<T | NextResponse>;
  pantry: <T>(work: (context: HouseholdContext) => Promise<T>) => Promise<T | NextResponse>;
};
const scope = (context: HouseholdContext): Scope => ({ householdId: context.householdId, identityId: context.identityId, revision: context.revision });
function requireBothModules(context: HouseholdContext) {
  if (!context.availableModuleIds.includes("planning") || !context.availableModuleIds.includes("pantry")) throw new ModuleUnavailableError();
}
function assertScope(context: HouseholdContext, expected: Scope) {
  requireBothModules(context);
  if (context.householdId !== expected.householdId || context.identityId !== expected.identityId || context.revision !== expected.revision) throw new HouseholdContextError();
}

// Orchestrate OUTSIDE module callbacks. Each step finishes COMMIT/ROLLBACK before
// the next begins, reusing the original request/revision rather than current state.
export async function withPantryPlanningIntegration(request: NextRequest, work: (steps: Steps) => Promise<NextResponse>): Promise<NextResponse> {
  const admitted = await withHouseholdApiTransaction(request, "planning", async context => { requireBothModules(context); return scope(context); });
  if (admitted instanceof NextResponse) return admitted;
  const planning: Steps["planning"] = callback => withHouseholdApiTransaction(request, "planning", async context => { assertScope(context, admitted); return callback(context); });
  const pantry: Steps["pantry"] = async callback => {
    try { return await withHouseholdApiTransaction(request, "pantry", async context => { assertScope(context, admitted); return callback(context); }); }
    catch (error) {
      if (error instanceof HouseholdContextError || error instanceof HouseholdUnavailableError || error instanceof ModuleUnavailableError || error instanceof AuthorizationError || error instanceof AuthenticationError || error instanceof ValidationError) throw error;
      throw new PantrySnapshotUnavailableError();
    }
  };
  // Admit both effective grants before loading either domain backend.
  const available = await pantry(async () => true);
  if (available instanceof NextResponse) return available;
  return work({ planning, pantry });
}
