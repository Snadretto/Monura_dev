export type ModuleId = "pantry" | "planning" | "budget" | "vehicles" | "recipes";

export type ModuleCapability =
  | "recipes.pantry.stock"
  | "recipes.pantry.cooking"
  | "recipes.planning.runs"
  | "planning.recipes.procurement"
  | "pantry.inventory"
  | "pantry.expiry-tracking"
  | "pantry.storage-zones"
  | "pantry.reusable-item-catalog"
  | "planning.shopping-lists"
  | "recipes.recipe-book"
  | "recipes.meal-planning"
  | "recipes.url-import"
  | "recipes.starter-recipes"
  | "budget.accounts"
  | "budget.periods"
  | "budget.transactions"
  | "budget.goals"
  | "budget.receipts"
  | "budget.reporting"
  | "vehicles.fleet"
  | "vehicles.records"
  | "pantry.planning.restock"
  | "pantry.planning.expiry-guidance"
  | "pantry.planning.put-away";

export type ModuleMetadata = {
  symbol: string;
  caption: string;
  description: string;
  href: `/#${ModuleId}`;
};

export type PublicModuleManifest = {
  id: ModuleId;
  label: string;
  metadata: ModuleMetadata;
  capabilities: ModuleCapability[];
};

export type ModuleExtensionId = "pantry-planning" | "recipes-pantry" | "recipes-planning" | "recipes-procurement";

export type PublicModuleExtensionManifest = {
  id: ModuleExtensionId;
  ownerModuleId: ModuleId;
  hostModuleId: ModuleId;
  requiredModuleIds: ModuleId[];
  label: string;
  metadata: {
    description: string;
  };
  capabilities: ModuleCapability[];
};

export type EffectiveModuleManifest = {
  schemaVersion: 1;
  enabledModuleIds: ModuleId[];
  modules: PublicModuleManifest[];
  extensions: PublicModuleExtensionManifest[];
  capabilities: ModuleCapability[];
};

export type ModuleCatalogEntry = Omit<PublicModuleManifest, "metadata" | "capabilities"> & {
  readonly metadata: Readonly<ModuleMetadata>;
  readonly capabilities: readonly ModuleCapability[];
};

export type ModuleExtensionCatalogEntry = Omit<
  PublicModuleExtensionManifest,
  "metadata" | "requiredModuleIds" | "capabilities"
> & {
  readonly requiredModuleIds: readonly ModuleId[];
  readonly metadata: Readonly<PublicModuleExtensionManifest["metadata"]>;
  readonly capabilities: readonly ModuleCapability[];
};

export class ModuleConfigError extends Error {}

export const MODULE_IDS: readonly ModuleId[];
export const MODULE_ROLLOUT_BLOCKED_IDS: readonly ModuleId[];
export function isModuleRuntimeReady(moduleId: string): boolean;
export const MODULE_CATALOG: readonly ModuleCatalogEntry[];
export const MODULE_EXTENSION_CATALOG: readonly ModuleExtensionCatalogEntry[];

export function isKnownModuleId(value: unknown): value is ModuleId;
export function parseEnabledModuleIds(rawValue: string | undefined): ModuleId[];
export function resolveEffectiveModuleManifest(
  moduleIds?: readonly ModuleId[]
): EffectiveModuleManifest;
