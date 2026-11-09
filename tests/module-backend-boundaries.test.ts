import { guardedRouteSource, RECIPES_ROUTE_ALIASES } from "./helpers/recipes-route-inventory";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { MODULE_IDS, type ModuleId } from "@/lib/modules";
import { getModuleOwnedTables } from "@/lib/server/module-data";

function readProjectFile(relativePath: string): string {
  return readFileSync(path.join(process.cwd(), relativePath), "utf8");
}

function listRouteFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const entryPath = path.join(directory, entry.name);
    if (entry.isDirectory()) return listRouteFiles(entryPath);
    return entry.name === "route.ts"
      ? [path.relative(process.cwd(), entryPath).replaceAll("\\", "/")]
      : [];
  });
}

function routeOwner(routeFile: string): ModuleId | "core" {
  if (routeFile in RECIPES_ROUTE_ALIASES || routeFile.startsWith("app/api/recipes/")) return "recipes";
  if (routeFile.startsWith("app/api/vehicles/")) return "vehicles";
  if (routeFile.startsWith("app/api/budget/")) return "budget";
  if (
    routeFile.startsWith("app/api/planning/") ||
    routeFile.startsWith("app/api/shopping-lists/") ||
    routeFile.startsWith("app/api/shopping-items/") ||
    routeFile === "app/api/shopping-lists/route.ts"
  ) {
    return "planning";
  }
  if (
    routeFile.startsWith("app/api/items/") ||
    routeFile.startsWith("app/api/zones/") ||
    routeFile.startsWith("app/api/pantry-standard-items/") ||
    routeFile === "app/api/items/route.ts" ||
    routeFile === "app/api/zones/route.ts" ||
    routeFile === "app/api/pantry-standard-items/route.ts" ||
    routeFile === "app/api/overview/route.ts"
  ) {
    return "pantry";
  }
  return "core";
}

function handlerSegments(source: string): string[] {
  const declarations = [...source.matchAll(/export async function (GET|POST|PUT|PATCH|DELETE)\(/g)];
  return declarations.map((declaration, index) =>
    source.slice(declaration.index, declarations[index + 1]?.index ?? source.length)
  );
}

describe("module backend boundaries", () => {
  it("keeps schema DDL out of the core database layer", () => {
    const database = readProjectFile("lib/server/db.ts");

    expect(database).toContain("CREATE TABLE IF NOT EXISTS monura_module_migrations");
    expect(database).not.toMatch(/CREATE TABLE IF NOT EXISTS (items|zones|shopping_|budget_|vehicles)/);
  });

  it("keeps every module service on its own executor and tables", () => {
    const pantry = readProjectFile("lib/server/modules/pantry/service.ts");
    const planning = readProjectFile("lib/server/modules/planning/service.ts");
    const budget = readProjectFile("lib/server/modules/budget/service.ts");
    const vehicles = readProjectFile("lib/server/modules/vehicles/service.ts");

    expect(pantry).toContain('queryHouseholdDatabase<T>(context, "pantry"');
    expect(pantry).not.toMatch(/queryModuleDatabase|withModuleTransaction|ensureDatabase/);
    expect(pantry).not.toMatch(/shopping_lists|shopping_list_items|budget_/);

    expect(planning).toContain('queryHouseholdDatabase<T>(context, "planning"');
    expect(planning).not.toMatch(/queryModuleDatabase|withModuleTransaction|ensureDatabase/);
    expect(planning).not.toMatch(
      /pantry_standard_items|(?:FROM|INTO|UPDATE|DELETE FROM) items|(?:FROM|INTO|UPDATE|DELETE FROM) zones|budget_/
    );

    expect(budget).toContain('queryHouseholdDatabase<T>(context, "budget"');
    expect(budget).not.toMatch(/queryModuleDatabase|withModuleTransaction|ensureModuleDatabase/);
    expect(budget).not.toMatch(/pantry_standard_items|shopping_lists|shopping_list_items/);

    expect(readProjectFile("lib/server/modules/vehicles/database.ts")).toContain('queryHouseholdDatabase<T>(context, "vehicles"');
    expect(vehicles).not.toMatch(/queryModuleDatabase|withModuleTransaction|ensureModuleDatabase/);
    expect(vehicles).not.toMatch(/pantry_standard_items|shopping_lists|shopping_list_items|budget_/);
  });

  it("loads module backends only after each route guard", () => {
    const loaderNames: Record<ModuleId, string> = {
      pantry: "loadPantryBackend",
      planning: "loadPlanningBackend",
      budget: "loadBudgetBackend",
      vehicles: "loadVehiclesBackend",
      recipes: "loadRecipesBackend"
    };
    const routeFiles = listRouteFiles(path.join(process.cwd(), "app", "api"));

    for (const routeFile of routeFiles) {
      const owner = routeOwner(routeFile);
      if (owner === "core") continue;

      const source = guardedRouteSource(routeFile);
      const loaderName = loaderNames[owner];
      expect(source, routeFile).not.toMatch(/from "@\/lib\/server\/modules\/.+\/service"/);
      const procurementRoute = ["app/api/planning/procurement-runs/[id]/preview/route.ts", "app/api/planning/procurement-runs/[id]/confirm/route.ts"].includes(routeFile);
      const integrationRoute = procurementRoute || routeFile === "app/api/planning/ingredients/[id]/pantry-link/route.ts" || routeFile === "app/api/planning/pantry-stock/route.ts";
      if (integrationRoute) {
        expect(source, routeFile).toContain('import { loadPantryBackend, loadPlanningBackend } from "@/lib/server/module-backend-loader";');
        expect(source, routeFile).toContain('from "@/lib/server/integrations/pantry-planning"');
      } else {
        expect(source, routeFile).toContain(`import { ${loaderName} } from "@/lib/server/module-backend-loader";`);
      }

      for (const segment of handlerSegments(source)) {
        const integrated = (procurementRoute && segment.startsWith("export async function POST(")) || (routeFile === "app/api/planning/ingredients/[id]/pantry-link/route.ts" && segment.startsWith("export async function PUT(")) || routeFile === "app/api/planning/pantry-stock/route.ts";
        const guard = integrated ? "withPantryPlanningIntegration(request," : `withHouseholdApiTransaction(request, "${owner}"`;
        const guardPosition = segment.indexOf(guard);
        const loaderPosition = segment.indexOf(`await ${loaderName}()`);
        expect(guardPosition, `${routeFile} must guard the handler`).toBeGreaterThan(-1);
        expect(loaderPosition, `${routeFile} must load its backend`).toBeGreaterThan(guardPosition);
      }
    }
  });

  it("owns every application table exactly once and keeps purge restrictive", () => {
    const inventories = MODULE_IDS.flatMap((moduleId) =>
      getModuleOwnedTables(moduleId).map((table) => ({ moduleId, table }))
    );
    const names = inventories.map(({ table }) => table);

    expect(new Set(names).size).toBe(names.length);
    expect(names.sort()).toEqual([
      "budget_accounts",
      "budget_categories",
      "budget_category_plans",
      "budget_creditor_payments",
      "budget_creditors",
      "budget_goal_contributions",
      "budget_goals",
      "budget_items",
      "budget_periods",
      "budget_receipt_line_items",
      "budget_receipts",
      "budget_settings",
      "budget_transactions",
      "items",
      "pantry_standard_items",
      "planning_ingredients",
      "planning_meal_ingredients",
      "planning_meals",
      "planning_procurement_previews",
      "planning_procurement_runs",
      "planning_recipe_ingredients",
      "planning_recipes",
      "planning_starter_ingredient_links",
      "planning_starter_recipe_imports",
      "recipes_ingredients",
      "recipes_meal_ingredients",
      "recipes_meals",
      "recipes_recipe_ingredients",
      "recipes_recipes",
      "recipes_starter_ingredient_links",
      "recipes_starter_recipe_imports",
      "shopping_list_items",
      "shopping_lists",
      "vehicle_documents",
      "vehicle_energy_entries",
      "vehicle_event_documents",
      "vehicle_event_items",
      "vehicle_events",
      "vehicle_leases",
      "vehicle_mileage_entries",
      "vehicle_ocr_draft_items",
      "vehicle_ocr_drafts",
      "vehicle_service_schedules",
      "vehicle_technical_attributes",
      "vehicle_technical_profiles",
      "vehicle_tire_mounts",
      "vehicle_tire_sets",
      "vehicle_vignettes",
      "vehicles",
      "zones"
    ]);

    const purge = readProjectFile("lib/server/module-data.ts");
    expect(purge).not.toContain("CASCADE");
    expect(purge).toContain("expectedPlanHash");
    expect(purge).toContain("assertModuleDisabled(moduleId)");
  });
});
