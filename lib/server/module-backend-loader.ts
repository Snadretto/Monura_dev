import { ModuleUnavailableError } from "@/lib/server/errors";
import { isModuleEnabled } from "@/lib/server/module-config";

function requireBackendEnabled(moduleId: "pantry" | "planning" | "budget" | "vehicles"): void {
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

export async function loadVehiclesBackend() {
  requireBackendEnabled("vehicles");
  return import("@/lib/server/modules/vehicles/service");
}
