import { NextResponse, type NextRequest } from "next/server";
import { captureHouseholdSession, requireApiSession } from "@/lib/server/auth";
import { isModuleEnabled } from "@/lib/server/module-config";
import { AuthenticationError, AuthorizationError, HouseholdContextError, HouseholdUnavailableError, ModuleUnavailableError, PantrySnapshotUnavailableError, PlanningConflictError, ValidationError } from "@/lib/server/errors";
import { assertSessionMutation, HOUSEHOLD_REVISION_HEADER, withHouseholdApiTransaction } from "@/lib/server/households/http";
import { withHouseholdCoordination, coordinationModules, type CoordinationPurpose } from "@/lib/server/households/coordination";
import type { HouseholdContext } from "@/lib/server/households/context";

type Step = <T>(work: (context: HouseholdContext) => Promise<T>, access?: "read" | "write") => Promise<T | NextResponse>;
export type RecipesIntegrationSteps = { recipes: Step; planning: Step; pantry: Step };
export async function withRecipesIntegration(request: NextRequest, purpose: CoordinationPurpose,
  work: (steps: RecipesIntegrationSteps) => Promise<NextResponse>): Promise<NextResponse> {
  const auth = await requireApiSession(request);
  if ("response" in auth) return auth.response;
  const required = coordinationModules(purpose);
  if (required.some(id => !isModuleEnabled(id))) throw new ModuleUnavailableError();
  if (!["GET", "HEAD"].includes(request.method)) assertSessionMutation(request, auth.session);
  const snapshot = captureHouseholdSession(auth.sessionId, request.headers.get(HOUSEHOLD_REVISION_HEADER));
  return withHouseholdCoordination(snapshot, purpose, async coordination => {
    const step = (moduleId: "recipes" | "planning" | "pantry"): Step => async (callback, access = "read") => {
      try { return await withHouseholdApiTransaction(request, moduleId, callback, { access, coordination, requiredModuleIds: required }); }
      catch (error) {
        if (moduleId !== "pantry" || request.signal.aborted || error instanceof HouseholdContextError || error instanceof HouseholdUnavailableError || error instanceof ModuleUnavailableError || error instanceof AuthorizationError || error instanceof AuthenticationError || error instanceof ValidationError || error instanceof PlanningConflictError) throw error;
        throw new PantrySnapshotUnavailableError();
      }
    };
    return work({ recipes: step("recipes"), planning: step("planning"), pantry: step("pantry") });
  }, { signal: request.signal, assertCurrent: () => { captureHouseholdSession(auth.sessionId, snapshot.revision); } });
}
