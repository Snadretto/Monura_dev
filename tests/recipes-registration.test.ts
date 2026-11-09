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

describe("independent Recipes runtime registration", () => {
  it("supports independent explicit configuration and household assignment while retaining legacy defaults", () => {
    expect(parseEnabledModuleIds(" RECIPES,planning,recipes ")).toEqual(["planning", "recipes"]);
    expect(validateHouseholdModuleSelection(["recipes"])).toEqual(["recipes"]);
    expect(MODULE_CATALOG.find(module => module.id === "recipes")).toMatchObject({ label: "Recipes", metadata: { href: "/#recipes" } });
    expect(parseEnabledModuleIds(undefined)).toEqual(["pantry", "planning", "budget"]);
    expect(CORE_MIGRATIONS[0].checksum).toBe("ff55d6634d21afe2fcc599023aefa49af8a34a34c34630efc00067a7af23c363");
  });
  it("requires explicit configuration and exposes assigned runtime capabilities", () => {
    process.env.MONURA_ENABLED_MODULES = MODULE_IDS.join(",");
    expect(getEnabledModuleIds()).toContain("recipes");
    expect(isModuleEnabled("recipes")).toBe(true);
    expect(isModuleRuntimeReady("recipes")).toBe(true);
    expect(resolveEffectiveModuleManifest(MODULE_IDS).enabledModuleIds).toEqual(MODULE_IDS);
    expect(resolveHouseholdModuleManifest(["recipes"]).enabledModuleIds).toEqual(["recipes"]);
    expect(resolveHouseholdModuleManifest(["recipes"]).capabilities).toContain("recipes.recipe-book");
    expect(resolveHouseholdModuleManifest(["planning"]).capabilities).toEqual(["planning.shopping-lists"]);
  });
  it.each(["planning", "recipes", MODULE_IDS.join(",")])("loads Recipes only under explicit global configuration %s", async configured => {
    process.env.MONURA_ENABLED_MODULES = configured;
    if (configured === "planning") {
      await expect(loadRecipesBackend()).rejects.toThrow("Not found");
      expect(imported.recipes).not.toHaveBeenCalled();
    } else await expect(loadRecipesBackend()).resolves.toEqual({});
  });
  it("rejects disabled initialization, forged contexts and enabled purge before database access", async () => {
    const pool = { connect: vi.fn(), query: vi.fn() } as unknown as DatabasePool;
    setDatabasePoolForTesting(pool);
    process.env.MONURA_ENABLED_MODULES = "planning";
    const snapshot = { identity: { issuer: "https://issuer.example.invalid", subject: "synthetic" }, householdId: randomUUID(), revision: "synthetic-v1" };
    const callback = vi.fn();
    await expect(ensureModuleDatabase("recipes", ["planning"])).rejects.toThrow("Not found");
    await expect(withHouseholdTransaction(snapshot, "recipes", "forged-revision", callback)).rejects.toThrow("context");
    process.env.MONURA_ENABLED_MODULES = "recipes";
    await expect(planModuleDataPurge("recipes")).rejects.toThrow("must be disabled");
    await expect(purgeModuleData("recipes", "a".repeat(64))).rejects.toThrow("must be disabled");
    expect(callback).not.toHaveBeenCalled(); expect(pool.connect).not.toHaveBeenCalled(); expect(pool.query).not.toHaveBeenCalled();
  });
});
