export {
  MODULE_CATALOG,
  MODULE_EXTENSION_CATALOG,
  MODULE_IDS,
  ModuleConfigError,
  isKnownModuleId,
  parseEnabledModuleIds,
  resolveEffectiveModuleManifest
} from "@/scripts/module-config.mjs";

export type {
  EffectiveModuleManifest,
  ModuleCapability,
  ModuleCatalogEntry,
  ModuleExtensionCatalogEntry,
  ModuleExtensionId,
  ModuleId,
  ModuleMetadata,
  PublicModuleExtensionManifest,
  PublicModuleManifest
} from "@/scripts/module-config.mjs";
