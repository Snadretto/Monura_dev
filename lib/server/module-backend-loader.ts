import { ModuleUnavailableError } from "@/lib/server/errors";
import { isModuleEnabled } from "@/lib/server/module-config";

function requireBackendEnabled(moduleId: "pantry" | "planning" | "budget"): void {
  if (!isModuleEnabled(moduleId)) {
    throw new ModuleUnavailableError();
  }
}

export async function loadPantryBackend() {
  requireBackendEnabled("pantry");
  return import("@/lib/server/modules/pantry/service");
}

export async function loadPlanningBackend() {
  requireBackendEnabled("planning");
  return import("@/lib/server/modules/planning/service");
}

export async function loadBudgetBackend() {
  requireBackendEnabled("budget");
  return import("@/lib/server/modules/budget/service");
}
