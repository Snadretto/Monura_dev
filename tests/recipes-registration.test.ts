import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MODULE_CATALOG, MODULE_IDS, isModuleRuntimeReady, parseEnabledModuleIds, resolveEffectiveModuleManifest } from "@/lib/modules";
import { resolveHouseholdModuleManifest, validateHouseholdModuleSelection } from "@/lib/server/households/module-policy";
import { loadRecipesBackend } from "@/lib/server/module-backend-loader";
import { getEnabledModuleIds, isModuleEnabled } from "@/lib/server/module-config";
import { ensureModuleDatabase, setDatabasePoolForTesting, type DatabasePool } from "@/lib/server/db";
import { withHouseholdTransaction } from "@/lib/server/households/context";
import { planModuleDataPurge, purgeModuleData } from "@/lib/server/module-data";
import { CORE_MIGRATIONS } from "@/lib/server/core/migrations";

const imported = vi.hoisted(() => ({ recipes: vi.fn() }));
vi.mock("@/lib/server/modules/recipes/service", () => { imported.recipes(); return {}; });
const savedModules = process.env.MONURA_ENABLED_MODULES;
afterEach(() => {
  setDatabasePoolForTesting(null); vi.clearAllMocks();
  if (savedModules === undefined) delete process.env.MONURA_ENABLED_MODULES; else process.env.MONURA_ENABLED_MODULES = savedModules;
});

describe("registered Recipes module behind the rollout gate", () => {
  it("supports independent explicit configuration and household assignment while retaining legacy defaults", () => {
    expect(parseEnabledModuleIds(" RECIPES,planning,recipes ")).toEqual(["planning", "recipes"]);
    expect(validateHouseholdModuleSelection(["recipes"])).toEqual(["recipes"]);
    expect(MODULE_CATALOG.find(module => module.id === "recipes")).toMatchObject({ label: "Recipes", metadata: { href: "/#recipes" } });
    expect(parseEnabledModuleIds(undefined)).toEqual(["pantry", "planning", "budget"]);
    expect(CORE_MIGRATIONS[0].checksum).toBe("ff55d6634d21afe2fcc599023aefa49af8a34a34c34630efc00067a7af23c363");
  });
  it("keeps rollout-blocked configuration out of effective manifests/capabilities", () => {
    process.env.MONURA_ENABLED_MODULES = MODULE_IDS.join(",");
    expect(getEnabledModuleIds()).toContain("recipes");
    expect(isModuleEnabled("recipes")).toBe(false);
    expect(isModuleRuntimeReady("recipes")).toBe(false);
    expect(resolveEffectiveModuleManifest(MODULE_IDS).enabledModuleIds).toEqual(["pantry", "planning", "budget", "vehicles"]);
    expect(resolveHouseholdModuleManifest(["recipes"])).toMatchObject({ enabledModuleIds: [], modules: [], capabilities: [] });
    expect(resolveHouseholdModuleManifest(["recipes", "planning"]).capabilities).toEqual(["planning.shopping-lists"]);
  });
  it.each(["planning", "recipes", MODULE_IDS.join(",")])("never imports a Recipes backend under configured %s", async configured => {
    process.env.MONURA_ENABLED_MODULES = configured;
    await expect(loadRecipesBackend()).rejects.toThrow("Not found");
    expect(imported.recipes).not.toHaveBeenCalled();
  });
  it("rejects direct domain initialization, context and purge before database/file access", async () => {
    const pool = { connect: vi.fn(), query: vi.fn() } as unknown as DatabasePool;
    setDatabasePoolForTesting(pool);
    process.env.MONURA_ENABLED_MODULES = "recipes";
    const snapshot = { identity: { issuer: "https://issuer.example.invalid", subject: "synthetic" }, householdId: randomUUID(), revision: "synthetic-v1" };
    const callback = vi.fn();
    await expect(ensureModuleDatabase("recipes", ["recipes"])).rejects.toThrow("Not found");
    await expect(withHouseholdTransaction(snapshot, "recipes", snapshot.revision, callback)).rejects.toThrow("Not found");
    await expect(planModuleDataPurge("recipes")).rejects.toThrow("not available for data maintenance");
    await expect(purgeModuleData("recipes", "a".repeat(64))).rejects.toThrow("not available for data maintenance");
    expect(callback).not.toHaveBeenCalled(); expect(pool.connect).not.toHaveBeenCalled(); expect(pool.query).not.toHaveBeenCalled();
  });
});
