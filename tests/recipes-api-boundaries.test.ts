import { NextRequest } from "next/server";
import { afterEach, expect, it, vi } from "vitest";
import { recipeRoutePairs, recipeHttpMethods, type RecipeHandler } from "./helpers/recipes-route-handlers";
import { householdAuthFixture } from "./helpers/household-auth-fixture";

const loaders = vi.hoisted(() => ({ loadRecipesBackend: vi.fn(), loadPlanningBackend: vi.fn() }));
vi.mock("@/lib/server/module-backend-loader", () => loaders);
import { getActiveSession } from "@/lib/server/auth";
import { KEYCLOAK_REDIRECT_URI } from "@/lib/server/config";
import { POST as searchSource } from "@/app/api/recipes/sources/search/route";
const saved = process.env.MONURA_ENABLED_MODULES;
afterEach(() => { vi.clearAllMocks(); vi.unstubAllEnvs(); if (saved === undefined) delete process.env.MONURA_ENABLED_MODULES; else process.env.MONURA_ENABLED_MODULES = saved; });
const params = { params: Promise.resolve({ id: "00000000-0000-4000-8000-000000000090" }) };

it("authenticates source search before loading the Recipes backend", async () => {
  process.env.MONURA_ENABLED_MODULES = "recipes";
  const response = await searchSource(new NextRequest("http://localhost/api/recipes/sources/search", { method: "POST" }));
  expect(response.status).toBe(401); expect(loaders.loadRecipesBackend).not.toHaveBeenCalled();
});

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
it("denies every alias without Recipes household assignment despite global configuration", async () => {
  vi.stubEnv("MONURA_HOUSEHOLD_DB_ROLE","synthetic_guard_role");
  process.env.MONURA_ENABLED_MODULES = "planning,recipes";
  const f = await householdAuthFixture();
  try {
    const id = await f.login();
    const session = (await getActiveSession(id)).session!;
    for (const pair of recipeRoutePairs) for (const method of recipeHttpMethods) {
      const handler = (pair.legacy as Record<string,unknown>)[method] as RecipeHandler | undefined;
      if (!handler) continue;
      const response = await handler(new NextRequest(`http://localhost${pair.legacyPath}`, { method, headers: { cookie: `monura_session=${id}`, origin: new URL(KEYCLOAK_REDIRECT_URI).origin, "X-Monura-Context": session.revision, "X-Monura-CSRF": session.csrfToken } }), params);
      expect(response.status).toBe(404); expect(response.headers.get("cache-control")).toBe("private, no-store");
    }
    expect(loaders.loadRecipesBackend).not.toHaveBeenCalled(); expect(loaders.loadPlanningBackend).not.toHaveBeenCalled();
  } finally { await f.close(); }
});
