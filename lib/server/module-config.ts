import {
  parseEnabledModuleIds,
  isModuleRuntimeReady,
  resolveEffectiveModuleManifest,
  type EffectiveModuleManifest,
  type ModuleId
} from "@/lib/modules";

export function getEnabledModuleIds(
  rawValue = process.env.MONURA_ENABLED_MODULES
): ModuleId[] {
  return parseEnabledModuleIds(rawValue);
}

export function getEffectiveModuleManifest(
  rawValue = process.env.MONURA_ENABLED_MODULES
): EffectiveModuleManifest {
  return resolveEffectiveModuleManifest(getEnabledModuleIds(rawValue));
}

export function isModuleEnabled(
  moduleId: ModuleId,
  enabledModuleIds = getEnabledModuleIds()
): boolean {
  return enabledModuleIds.includes(moduleId) && isModuleRuntimeReady(moduleId);
}

export function validateRuntimeModuleConfig(
  rawValue = process.env.MONURA_ENABLED_MODULES
): EffectiveModuleManifest {
  return getEffectiveModuleManifest(rawValue);
}
