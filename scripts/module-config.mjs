const MODULE_CONFIG_ENV_NAME = "MONURA_ENABLED_MODULES";

export class ModuleConfigError extends Error {
  constructor(message) {
    super(message);
    this.name = "ModuleConfigError";
  }
}

export const MODULE_IDS = Object.freeze(["pantry", "planning", "budget", "vehicles", "recipes"]);

// #88 registers Recipes for explicit configuration/assignment. Remove this gate
// only after #89–#93 deliver the ownership handover and complete runtime boundary.
// Deliberately not environment-controlled: configuration cannot bypass the rollout.
export const MODULE_ROLLOUT_BLOCKED_IDS = Object.freeze(["recipes"]);

export function isModuleRuntimeReady(moduleId) {
  return MODULE_IDS.includes(moduleId) && !MODULE_ROLLOUT_BLOCKED_IDS.includes(moduleId);
}

// Deployments created before Vehicles existed may not have an explicit module setting.
// Keep that legacy fallback stable so updates never enable a new data-owning module silently.
const LEGACY_DEFAULT_MODULE_IDS = Object.freeze(["pantry", "planning", "budget"]);

export const MODULE_CATALOG = Object.freeze([
  Object.freeze({
    id: "pantry",
    label: "Pantry",
    metadata: Object.freeze({
      symbol: "PN",
      caption: "Stock, alerts, and zones",
      description: "Track inventory, review expiry pressure, and manage every storage zone.",
      href: "/#pantry"
    }),
    capabilities: Object.freeze([
      "pantry.inventory",
      "pantry.expiry-tracking",
      "pantry.storage-zones",
      "pantry.reusable-item-catalog"
    ])
  }),
  Object.freeze({
    id: "planning",
    label: "Planning",
    metadata: Object.freeze({
      symbol: "PL",
      caption: "Shopping lists",
      description: "Create and maintain shopping lists independently of Pantry.",
      href: "/#planning"
    }),
    capabilities: Object.freeze(["planning.shopping-lists"])
  }),
  Object.freeze({
    id: "budget",
    label: "Budget",
    metadata: Object.freeze({
      symbol: "BG",
      caption: "Personal finance cockpit",
      description: "Plan fixed costs, record spending, and track reserves and annual goals.",
      href: "/#budget"
    }),
    capabilities: Object.freeze([
      "budget.accounts",
      "budget.periods",
      "budget.transactions",
      "budget.goals",
      "budget.receipts",
      "budget.reporting"
    ])
  }),
  Object.freeze({
    id: "vehicles",
    label: "Vehicles",
    metadata: Object.freeze({
      symbol: "VH",
      caption: "Private fleet management",
      description: "Manage vehicle records, ownership details, and the history of your fleet.",
      href: "/#vehicles"
    }),
    capabilities: Object.freeze([
      "vehicles.fleet",
      "vehicles.records"
    ])
  }),
  Object.freeze({
    id: "recipes",
    label: "Recipes",
    metadata: Object.freeze({
      symbol: "RC",
      caption: "Recipes and meal planning",
      description: "Keep household recipes, import sources, and plan weekly meals.",
      href: "/#recipes"
    }),
    capabilities: Object.freeze(["recipes.recipe-book", "recipes.meal-planning", "recipes.url-import", "recipes.starter-recipes"])
  })
]);

export const MODULE_EXTENSION_CATALOG = Object.freeze([
  Object.freeze({ id: "recipes-pantry", ownerModuleId: "pantry", hostModuleId: "recipes",
    requiredModuleIds: Object.freeze(["recipes", "pantry"]), label: "Recipe stock",
    metadata: Object.freeze({ description: "Explicit ingredient identities and authorized Pantry stock review." }),
    capabilities: Object.freeze(["recipes.pantry.stock"]) }),
  Object.freeze({ id: "recipes-planning", ownerModuleId: "planning", hostModuleId: "recipes",
    requiredModuleIds: Object.freeze(["recipes", "planning"]), label: "Recipe procurement runs",
    metadata: Object.freeze({ description: "Explicit Planning-owned runs for weekly meals." }),
    capabilities: Object.freeze(["recipes.planning.runs"]) }),
  Object.freeze({ id: "recipes-procurement", ownerModuleId: "planning", hostModuleId: "recipes",
    requiredModuleIds: Object.freeze(["recipes", "planning", "pantry"]), label: "Recipe shopping review",
    metadata: Object.freeze({ description: "Reviewed stock-aware shopping confirmation requiring all three owners." }),
    capabilities: Object.freeze(["planning.recipes.procurement"]) }),
  Object.freeze({
    id: "pantry-planning",
    ownerModuleId: "pantry",
    hostModuleId: "planning",
    requiredModuleIds: Object.freeze(["pantry", "planning"]),
    label: "Pantry planning",
    metadata: Object.freeze({
      description:
        "Adds Pantry-derived restock and expiry guidance to Planning when both modules are enabled."
    }),
    capabilities: Object.freeze([
      "pantry.planning.restock",
      "pantry.planning.expiry-guidance"
    ])
  })
]);

const moduleIdSet = new Set(MODULE_IDS);

function invalidConfig(detail) {
  return new ModuleConfigError(`${MODULE_CONFIG_ENV_NAME} ${detail}`);
}

function normalizeModuleTokens(rawValue) {
  if (typeof rawValue !== "string") {
    throw invalidConfig("must be a comma-separated string.");
  }

  if (!rawValue.trim()) {
    throw invalidConfig("must not be empty when it is explicitly set.");
  }

  const tokens = rawValue.split(",").map((token) => token.trim().toLowerCase());
  if (tokens.some((token) => !token)) {
    throw invalidConfig("contains an empty module name.");
  }

  const unknownModuleIds = [...new Set(tokens.filter((token) => !moduleIdSet.has(token)))];
  if (unknownModuleIds.length > 0) {
    throw invalidConfig(
      `contains unknown module${unknownModuleIds.length === 1 ? "" : "s"}: ${unknownModuleIds.join(
        ", "
      )}. Expected one or more of: ${MODULE_IDS.join(", ")}.`
    );
  }

  return tokens;
}

export function isKnownModuleId(value) {
  return typeof value === "string" && moduleIdSet.has(value);
}

export function parseEnabledModuleIds(rawValue) {
  if (rawValue === undefined) {
    return [...LEGACY_DEFAULT_MODULE_IDS];
  }

  const selectedModuleIds = new Set(normalizeModuleTokens(rawValue));
  return MODULE_IDS.filter((moduleId) => selectedModuleIds.has(moduleId));
}

function canonicalizeModuleIds(moduleIds) {
  if (!Array.isArray(moduleIds) || moduleIds.length === 0) {
    throw invalidConfig("must select at least one module.");
  }

  return parseEnabledModuleIds(moduleIds.join(","));
}

function cloneModuleManifest(moduleManifest) {
  return {
    id: moduleManifest.id,
    label: moduleManifest.label,
    metadata: { ...moduleManifest.metadata },
    capabilities: [...moduleManifest.capabilities]
  };
}

function cloneExtensionManifest(extensionManifest) {
  return {
    id: extensionManifest.id,
    ownerModuleId: extensionManifest.ownerModuleId,
    hostModuleId: extensionManifest.hostModuleId,
    requiredModuleIds: [...extensionManifest.requiredModuleIds],
    label: extensionManifest.label,
    metadata: { ...extensionManifest.metadata },
    capabilities: [...extensionManifest.capabilities]
  };
}

export function resolveEffectiveModuleManifest(moduleIds = MODULE_IDS) {
  const enabledModuleIds = canonicalizeModuleIds(moduleIds).filter(isModuleRuntimeReady);
  const enabledModuleIdSet = new Set(enabledModuleIds);
  const modules = MODULE_CATALOG.filter((moduleManifest) =>
    enabledModuleIdSet.has(moduleManifest.id)
  ).map(cloneModuleManifest);
  const extensions = MODULE_EXTENSION_CATALOG.filter((extensionManifest) =>
    extensionManifest.requiredModuleIds.every((moduleId) => enabledModuleIdSet.has(moduleId))
  ).map(cloneExtensionManifest);
  const capabilities = [
    ...modules.flatMap((moduleManifest) => moduleManifest.capabilities),
    ...extensions.flatMap((extensionManifest) => extensionManifest.capabilities)
  ];

  return {
    schemaVersion: 1,
    enabledModuleIds: [...enabledModuleIds],
    modules,
    extensions,
    capabilities: [...new Set(capabilities)]
  };
}
