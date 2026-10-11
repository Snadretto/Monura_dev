import { MODULE_IDS, isKnownModuleId, resolveEffectiveModuleManifest, type EffectiveModuleManifest, type ModuleId } from "@/lib/modules";
import { ModuleUnavailableError, ValidationError } from "@/lib/server/errors";
import { getEnabledModuleIds } from "@/lib/server/module-config";

// The current deployment bundles all four registered built-in modules. Installation
// inventory and global runtime enablement are intentionally separate concepts.
export function getInstalledModuleIds(): ModuleId[] {
  return [...MODULE_IDS];
}

export function validateHouseholdModuleSelection(
  input: unknown,
  installedModuleIds: readonly ModuleId[] = getInstalledModuleIds()
): ModuleId[] {
  if (!Array.isArray(input) || input.some(id => !isKnownModuleId(id) || !installedModuleIds.includes(id))) {
    throw new ValidationError("Select only modules installed on this instance.");
  }
  const selected = new Set(input as ModuleId[]);
  return MODULE_IDS.filter(id => selected.has(id));
}

// Pure availability projection, NOT authentication or proof of membership.
// Callers must first resolve and authorize the household on the server.
export function resolveHouseholdModuleManifest(
  assignedModuleIds: readonly string[],
  available: {
    installed?: readonly ModuleId[];
    globallyEnabled?: readonly ModuleId[];
  } = {}
): EffectiveModuleManifest {
  const installed = available.installed ?? getInstalledModuleIds();
  const enabled = available.globallyEnabled ?? getEnabledModuleIds();
  const effective = MODULE_IDS.filter(id => installed.includes(id) && enabled.includes(id) && assignedModuleIds.includes(id));
  if (effective.length === 0) {
    // Unlike deployment configuration, a household can have no usable modules.
    // In particular, never fall back to the legacy global default selection.
    return { schemaVersion: 1, enabledModuleIds: [], modules: [], extensions: [], capabilities: [] };
  }
  return resolveEffectiveModuleManifest(effective);
}

export function assertHouseholdModuleAvailable(
  moduleId: ModuleId,
  assignedModuleIds: readonly string[],
  available: Parameters<typeof resolveHouseholdModuleManifest>[1] = {}
): void {
  if (!resolveHouseholdModuleManifest(assignedModuleIds, available).enabledModuleIds.includes(moduleId)) {
    throw new ModuleUnavailableError();
  }
}
