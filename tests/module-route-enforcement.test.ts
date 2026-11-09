import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const backendLoaderMocks = vi.hoisted(() => ({
  loadBudgetBackend: vi.fn(),
  loadPantryBackend: vi.fn(),
  loadPlanningBackend: vi.fn(),
  loadVehiclesBackend: vi.fn(),
  loadRecipesBackend: vi.fn()
}));

vi.mock("@/lib/server/module-backend-loader", () => backendLoaderMocks);

import { DELETE as deleteBudgetTransaction } from "@/app/api/budget/transactions/[id]/route";
import { GET as getBudgetDashboard } from "@/app/api/budget/dashboard/route";
import { GET as getPantryItems, POST as createPantryItem } from "@/app/api/items/route";
import { PATCH as updateShoppingItem } from "@/app/api/shopping-items/[id]/route";
import { GET as getShoppingLists } from "@/app/api/shopping-lists/route";
import { GET as getRecipes } from "@/app/api/planning/recipes/route";
import { POST as previewImport } from "@/app/api/planning/recipe-import/route";
import { POST as confirmImport } from "@/app/api/planning/recipe-import/confirm/route";
import { GET as getStarters, POST as importStarters } from "@/app/api/planning/starter-recipes/route";
import { GET as getIngredients } from "@/app/api/planning/ingredients/route";
import { GET as getMeals } from "@/app/api/planning/meals/route";
import { GET as getRuns } from "@/app/api/planning/procurement-runs/route";
import { GET as getStock } from "@/app/api/planning/pantry-stock/route";
import { GET as getVehicles } from "@/app/api/vehicles/route";
import { GET as getStandaloneRecipes } from "@/app/api/recipes/route";
import { householdAuthFixture } from "./helpers/household-auth-fixture";

import { getActiveSession } from "@/lib/server/auth";
const originalEnabledModules = process.env.MONURA_ENABLED_MODULES;
let fixture: Awaited<ReturnType<typeof householdAuthFixture>>;

beforeEach(async () => { fixture = await householdAuthFixture(); });
afterEach(async () => {
  vi.clearAllMocks(); vi.unstubAllEnvs();

  await fixture.close();

  if (originalEnabledModules === undefined) {
    delete process.env.MONURA_ENABLED_MODULES;
  } else {
    process.env.MONURA_ENABLED_MODULES = originalEnabledModules;
  }
});

async function authenticatedRequest(
  url: string,
  init: { method?: string; headers?: HeadersInit; body?: BodyInit } = {}
): Promise<NextRequest> {
  const sessionId = await fixture.login();

  const headers = new Headers(init.headers);
  headers.set("cookie", `monura_session=${sessionId}`);

  return new NextRequest(url, {
    ...init,
    headers
  });
}

describe("disabled module route enforcement", () => {
  it.each(["planning", "recipes", "recipes,planning"])("denies unassigned Recipes with configuration %s", async enabled => {
    vi.stubEnv("MONURA_HOUSEHOLD_DB_ROLE","synthetic_guard_role");
    process.env.MONURA_ENABLED_MODULES = enabled;
    const id = await fixture.login();
    const session = (await getActiveSession(id)).session!;
    const result = await getStandaloneRecipes(new NextRequest("http://localhost/api/recipes", { headers: { cookie: `monura_session=${id}`, "X-Monura-Context": session.revision } }));
    expect(result.status).toBe(404);
    expect(result.headers.get("cache-control")).toBe("private, no-store");
    expect(await result.json()).toEqual({ error: "Not found." });
    expect(backendLoaderMocks.loadRecipesBackend).not.toHaveBeenCalled();
  });
  it.each(["planning", "pantry,planning,budget"])(
    "keeps authentication ahead of every module under %s",
    async (enabled) => {
      process.env.MONURA_ENABLED_MODULES = enabled;

      const responses = await Promise.all([
        getPantryItems(new NextRequest("http://localhost/api/items")),
        getShoppingLists(new NextRequest("http://localhost/api/shopping-lists")),
        getRecipes(new NextRequest("http://localhost/api/planning/recipes")),
        getStandaloneRecipes(new NextRequest("http://localhost/api/recipes")),
        previewImport(new NextRequest("http://localhost/api/planning/recipe-import", { method: "POST" })),
        confirmImport(new NextRequest("http://localhost/api/planning/recipe-import/confirm", { method: "POST" })),
        getStarters(new NextRequest("http://localhost/api/planning/starter-recipes")),
        importStarters(new NextRequest("http://localhost/api/planning/starter-recipes", { method: "POST" })),
        getIngredients(new NextRequest("http://localhost/api/planning/ingredients")),
        getMeals(new NextRequest("http://localhost/api/planning/meals?from=2026-10-19&to=2026-10-25")),
        getRuns(new NextRequest("http://localhost/api/planning/procurement-runs")),
        getStock(new NextRequest("http://localhost/api/planning/pantry-stock?scheduled_on=2026-10-19")),
        getBudgetDashboard(
          new NextRequest("http://localhost/api/budget/dashboard?month=2026-07")
        ),
        getVehicles(new NextRequest("http://localhost/api/vehicles"))
      ]);

      for (const response of responses) {
        expect(response.status).toBe(401);
        expect(await response.json()).toEqual({
          error: "Authentication required.",
          loginUrl: "/login"
        });
      }
      expect(backendLoaderMocks.loadPantryBackend).not.toHaveBeenCalled();
      expect(backendLoaderMocks.loadPlanningBackend).not.toHaveBeenCalled();
      expect(backendLoaderMocks.loadBudgetBackend).not.toHaveBeenCalled();
      expect(backendLoaderMocks.loadVehiclesBackend).not.toHaveBeenCalled();
      expect(backendLoaderMocks.loadRecipesBackend).not.toHaveBeenCalled();
    }
  );

  it.each([
    ["pantry", "planning", "http://localhost/api/shopping-lists", getShoppingLists],
    ["pantry", "planning", "http://localhost/api/planning/recipes", getRecipes],
    ["pantry", "planning", "http://localhost/api/planning/starter-recipes", getStarters],
    ["budget", "planning", "http://localhost/api/planning/ingredients", getIngredients],
    ["pantry", "planning", "http://localhost/api/planning/meals?from=2026-10-19&to=2026-10-25", getMeals],
    ["budget", "planning", "http://localhost/api/planning/procurement-runs", getRuns],
    [
      "pantry",
      "budget",
      "http://localhost/api/budget/dashboard?month=2026-07",
      getBudgetDashboard
    ],
    ["planning", "pantry", "http://localhost/api/items", getPantryItems],
    [
      "planning",
      "budget",
      "http://localhost/api/budget/dashboard?month=2026-07",
      getBudgetDashboard
    ],
    ["budget", "pantry", "http://localhost/api/items", getPantryItems],
    ["budget", "planning", "http://localhost/api/shopping-lists", getShoppingLists],
    ["budget", "vehicles", "http://localhost/api/vehicles", getVehicles],
    [
      "pantry,planning",
      "budget",
      "http://localhost/api/budget/dashboard?month=2026-07",
      getBudgetDashboard
    ],
    [
      "pantry,budget",
      "planning",
      "http://localhost/api/shopping-lists",
      getShoppingLists
    ],
    ["planning,budget", "pantry", "http://localhost/api/items", getPantryItems]
  ] as const)(
    "returns 404 under %s when the %s API is disabled",
    async (enabled, _disabled, url, request) => {
      process.env.MONURA_ENABLED_MODULES = enabled;

      const response = await request(await authenticatedRequest(url));

      expect(response.status).toBe(404);
      expect(await response.json()).toEqual({ error: "Not found." });
      expect(backendLoaderMocks.loadPantryBackend).not.toHaveBeenCalled();
      expect(backendLoaderMocks.loadPlanningBackend).not.toHaveBeenCalled();
      expect(backendLoaderMocks.loadBudgetBackend).not.toHaveBeenCalled();
      expect(backendLoaderMocks.loadVehiclesBackend).not.toHaveBeenCalled();
    }
  );

  it.each([
    { operation: "POST recipe URL preview", enabled: "pantry", invoke: async () => previewImport(await authenticatedRequest("http://localhost/api/planning/recipe-import", { method: "POST" })) },
    { operation: "POST recipe URL confirmation", enabled: "pantry", invoke: async () => confirmImport(await authenticatedRequest("http://localhost/api/planning/recipe-import/confirm", { method: "POST" })) },
    {
      operation: "POST Pantry item",
      enabled: "planning",
      invoke: async () =>
        createPantryItem(
          await authenticatedRequest("http://localhost/api/items", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ name: "Must not be created" })
          })
        )
    },
    {
      operation: "PATCH Planning item",
      enabled: "pantry",
      invoke: async () =>
        updateShoppingItem(
          await authenticatedRequest("http://localhost/api/shopping-items/1", {
            method: "PATCH",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ is_checked: true })
          }),
          { params: Promise.resolve({ id: "1" }) }
        )
    },
    {
      operation: "DELETE Budget transaction",
      enabled: "pantry",
      invoke: async () =>
        deleteBudgetTransaction(
          await authenticatedRequest("http://localhost/api/budget/transactions/1", {
            method: "DELETE"
          }),
          { params: Promise.resolve({ id: "1" }) }
        )
    }
  ])(
    "returns 404 for disabled $operation without loading its backend",
    async ({ enabled, invoke }) => {
      process.env.MONURA_ENABLED_MODULES = enabled;

      const response = await invoke();

      expect(response.status).toBe(404);
      expect(await response.json()).toEqual({ error: "Not found." });
      expect(backendLoaderMocks.loadPantryBackend).not.toHaveBeenCalled();
      expect(backendLoaderMocks.loadPlanningBackend).not.toHaveBeenCalled();
      expect(backendLoaderMocks.loadBudgetBackend).not.toHaveBeenCalled();
      expect(backendLoaderMocks.loadVehiclesBackend).not.toHaveBeenCalled();
    }
  );
});
