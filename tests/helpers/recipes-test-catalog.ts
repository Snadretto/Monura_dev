// Test-only readiness for the staged #90 API / #91 UI. Production has no environment
// or request override; its #88 rollout gate stays closed through integrated #93.
export function recipesTestCatalog(actual: typeof import("@/lib/modules")) {
  return {
    ...actual,
    isModuleRuntimeReady: (id: string) => id === "recipes" || actual.isModuleRuntimeReady(id),
    resolveEffectiveModuleManifest(ids: readonly import("@/lib/modules").ModuleId[] = actual.MODULE_IDS) {
      const manifest = actual.resolveEffectiveModuleManifest(ids);
      if (!ids.includes("recipes")) return manifest;
      const entry = actual.MODULE_CATALOG.find(module => module.id === "recipes")!;
      return { ...manifest, enabledModuleIds: [...manifest.enabledModuleIds, "recipes" as const],
        modules: [...manifest.modules, { ...entry, metadata: { ...entry.metadata }, capabilities: [...entry.capabilities] }],
        capabilities: [...manifest.capabilities, ...entry.capabilities] };
    }
  };
}
