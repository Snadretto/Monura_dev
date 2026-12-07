import { ModuleUnavailableError } from "@/lib/server/errors";
import { isModuleEnabled } from "@/lib/server/module-config";
import type { ModuleId } from "@/lib/modules";

function requireBackendEnabled(moduleId: ModuleId): void {
  if (!isModuleEnabled(moduleId)) {
    throw new ModuleUnavailableError();
  }
}

export async function loadPantryBackend() {
  requireBackendEnabled("pantry");
  return import("@/lib/server/modules/pantry/service");
}

export async function loadPantryBookingBackend() {
  requireBackendEnabled("pantry");
  return import("@/lib/server/modules/pantry/booking-service");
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

export async function loadRecipesBackend() {
  requireBackendEnabled("recipes");
  return import("@/lib/server/modules/recipes/service");
}
