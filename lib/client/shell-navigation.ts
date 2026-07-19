import type { ModuleId, PublicModuleManifest } from "@/lib/modules";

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
    ...enabledModules.map((module) => ({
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
  return getEnabledModuleRegistry(enabledModules).map((module) => {
    switch (module.id) {
      case "home":
        return {
          ...module,
          badge: "Core",
          meta: [
            `${enabledModules.length} module${enabledModules.length === 1 ? "" : "s"}`,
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
  return enabledModules.includes(normalized as ModuleId)
    ? (normalized as ModuleId)
    : "home";
}
