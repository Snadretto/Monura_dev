import { isModuleRuntimeReady, type ModuleId, type PublicModuleManifest } from "@/lib/modules";

export type ShellModuleId = "home" | ModuleId;

export type ModuleRegistryEntry = {
  id: ShellModuleId;
  label: string;
  symbol: string;
  caption: string;
  description: string;
};

export type ModuleSummary = ModuleRegistryEntry & {
  badge: string;
  meta: string[];
};

export const coreModuleRegistryEntry: ModuleRegistryEntry = {
  id: "home",
  label: "Home",
  symbol: "HM",
  caption: "Module launcher",
  description: "Jump back here to open any Monura workspace."
};

export function getEnabledModuleRegistry(
  enabledModules: readonly PublicModuleManifest[]
): ModuleRegistryEntry[] {
  return [
    coreModuleRegistryEntry,
    ...enabledModules.filter(module => isModuleRuntimeReady(module.id)).map((module) => ({
      id: module.id,
      label: module.label,
      symbol: module.metadata.symbol,
      caption: module.metadata.caption,
      description: module.metadata.description
    }))
  ];
}

export function getModuleSummaries(
  enabledModules: readonly PublicModuleManifest[],
  pantryPlanningExtensionEnabled = false
): ModuleSummary[] {
  const registry = getEnabledModuleRegistry(enabledModules);
  const enabledCount = registry.length - 1;
  return registry.map((module) => {
    switch (module.id) {
      case "home":
        return {
          ...module,
          badge: "Core",
          meta: [
            `${enabledCount} module${enabledCount === 1 ? "" : "s"}`,
            "secure workspace"
          ]
        };
      case "pantry":
        return {
          ...module,
          badge: "Inventory",
          meta: ["stock and alerts", "storage zones"]
        };
      case "planning":
        return {
          ...module,
          badge: pantryPlanningExtensionEnabled ? "Lists + Pantry" : "Lists",
          meta: pantryPlanningExtensionEnabled
            ? ["restock guidance", "expiry guidance"]
            : ["shopping lists", "trip planning"]
        };
      case "budget":
        return {
          ...module,
          badge: "CHF",
          meta: ["monthly plan", "goals and reserves"]
        };
      case "vehicles":
        return {
          ...module,
          badge: "Fleet",
          meta: ["vehicle records", "ownership details"]
        };
      case "recipes":
        return { ...module, badge: "Recipes", meta: ["recipe book", "weekly meals"] };
    }
  });
}

export function normalizeModuleId(
  value: string | null | undefined,
  enabledModules: readonly ModuleId[]
): ShellModuleId {
  const normalized = String(value || "").trim().toLowerCase();
  if (normalized === "alerts" || normalized === "zones") {
    return enabledModules.includes("pantry") ? "pantry" : "home";
  }
  if (normalized === "home") {
    return "home";
  }
  return isModuleRuntimeReady(normalized) && enabledModules.includes(normalized as ModuleId)
    ? (normalized as ModuleId)
    : "home";
}
