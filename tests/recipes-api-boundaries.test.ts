import { NextRequest } from "next/server";
import { afterEach, expect, it, vi } from "vitest";
import { recipeRoutePairs, recipeHttpMethods, type RecipeHandler } from "./helpers/recipes-route-handlers";
import { householdAuthFixture } from "./helpers/household-auth-fixture";

const loaders = vi.hoisted(() => ({ loadRecipesBackend: vi.fn(), loadPlanningBackend: vi.fn() }));
vi.mock("@/lib/server/module-backend-loader", () => loaders);
const saved = process.env.MONURA_ENABLED_MODULES;
afterEach(() => { vi.clearAllMocks(); if (saved === undefined) delete process.env.MONURA_ENABLED_MODULES; else process.env.MONURA_ENABLED_MODULES = saved; });
const params = { params: Promise.resolve({ id: "00000000-0000-4000-8000-000000000090" }) };

it.each(recipeRoutePairs)("$legacyPath exports exactly the canonical guarded methods", pair => {
  for (const method of recipeHttpMethods) expect((pair.legacy as Record<string,unknown>)[method]).toBe((pair.canonical as Record<string,unknown>)[method]);
});
it("authenticates every canonical/legacy method before touching any backend", async () => {
  process.env.MONURA_ENABLED_MODULES = "recipes";
  for (const pair of recipeRoutePairs) for (const method of recipeHttpMethods) {
    const handler = (pair.canonical as Record<string,unknown>)[method] as RecipeHandler | undefined;
    if (!handler) continue;
    const response = await handler(new NextRequest(`http://localhost${pair.path}`, { method }), params);
    expect(response.status).toBe(401);
  }
  expect(loaders.loadRecipesBackend).not.toHaveBeenCalled(); expect(loaders.loadPlanningBackend).not.toHaveBeenCalled();
});
it("keeps the real production rollout gate closed on every alias even with configured Recipes and Planning", async () => {
  process.env.MONURA_ENABLED_MODULES = "planning,recipes";
  const f = await householdAuthFixture();
  try {
    const id = await f.login();
    for (const pair of recipeRoutePairs) for (const method of recipeHttpMethods) {
      const handler = (pair.legacy as Record<string,unknown>)[method] as RecipeHandler | undefined;
      if (!handler) continue;
      const response = await handler(new NextRequest(`http://localhost${pair.legacyPath}`, { method, headers: { cookie: `monura_session=${id}` } }), params);
      expect(response.status).toBe(404); expect(response.headers.get("cache-control")).toBe("private, no-store");
    }
    expect(loaders.loadRecipesBackend).not.toHaveBeenCalled(); expect(loaders.loadPlanningBackend).not.toHaveBeenCalled();
  } finally { await f.close(); }
});
