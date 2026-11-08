import type { NextRequest, NextResponse } from "next/server";
import { withHouseholdApiTransaction } from "@/lib/server/households/http";
import { handleRouteError } from "@/lib/server/http";
import { ModuleUnavailableError } from "@/lib/server/errors";
import { loadRecipesBackend } from "@/lib/server/module-backend-loader";

export const dynamic = "force-dynamic";

// #90 implements the owning recipe API after #89's verified schema handover.
// The shared rollout gate currently rejects before context/backend acquisition.
export async function GET(request: NextRequest): Promise<NextResponse> {
  try {
    return await withHouseholdApiTransaction(request, "recipes", async () => {
      await loadRecipesBackend();
      throw new ModuleUnavailableError();
    });
  } catch (error) { return handleRouteError(error); }
}
