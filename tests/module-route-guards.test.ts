import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import type { NextRequest } from "next/server";
import { describe, expect, it, vi } from "vitest";

const guardMocks = vi.hoisted(() => ({
  isModuleEnabled: vi.fn(),
  requireApiSession: vi.fn()
}));

vi.mock("@/lib/server/auth", () => ({
  requireApiSession: guardMocks.requireApiSession
}));

vi.mock("@/lib/server/module-config", () => ({
  isModuleEnabled: guardMocks.isModuleEnabled
}));

import { ModuleUnavailableError } from "@/lib/server/errors";
import { handleRouteError } from "@/lib/server/http";
import { requireModuleApiSession } from "@/lib/server/module-guard";

const CORE_ROUTE_INVENTORY = [
  "app/api/admin/users/route.ts",
  "app/api/admin/directory/users/route.ts",
  "app/api/admin/households/route.ts",
  "app/api/admin/households/[householdId]/route.ts",
  "app/api/admin/households/[householdId]/modules/route.ts",
  "app/api/admin/households/[householdId]/activation/route.ts",
  "app/api/admin/households/[householdId]/memberships/route.ts",
  "app/api/admin/households/[householdId]/memberships/[identityId]/route.ts",
  "app/api/households/route.ts",
  "app/api/households/select/route.ts",
  "app/api/auth-config/route.ts",
  "app/api/health/route.ts",
  "app/api/modules/route.ts",
  "app/api/session/route.ts"
];

const MODULE_ROUTE_INVENTORY = {
  recipes: ["app/api/recipes/route.ts"],
  pantry: [
    "app/api/items/[id]/adjust/route.ts",
    "app/api/items/[id]/route.ts",
    "app/api/items/route.ts",
    "app/api/overview/route.ts",
    "app/api/pantry-standard-items/[id]/route.ts",
    "app/api/pantry-standard-items/route.ts",
    "app/api/zones/[id]/route.ts",
    "app/api/zones/route.ts"
  ],
  planning: [
    "app/api/planning/ingredients/[id]/route.ts",
    "app/api/planning/ingredients/[id]/pantry-link/route.ts",
    "app/api/planning/ingredients/route.ts",
    "app/api/planning/pantry-stock/route.ts",
    "app/api/planning/meals/[id]/refresh-recipe/route.ts",
    "app/api/planning/meals/[id]/route.ts",
    "app/api/planning/meals/route.ts",
    "app/api/planning/procurement-runs/[id]/cancel/route.ts",
    "app/api/planning/procurement-runs/[id]/close/route.ts",
    "app/api/planning/procurement-runs/[id]/preview/route.ts",
    "app/api/planning/procurement-runs/[id]/confirm/route.ts",
    "app/api/planning/procurement-runs/[id]/route.ts",
    "app/api/planning/procurement-runs/route.ts",
    "app/api/planning/recipe-import/confirm/route.ts",
    "app/api/planning/recipe-import/route.ts",
    "app/api/planning/recipes/[id]/route.ts",
    "app/api/planning/recipes/route.ts",
    "app/api/planning/starter-recipes/route.ts",
    "app/api/shopping-items/[id]/route.ts",
    "app/api/shopping-lists/[id]/items/route.ts",
    "app/api/shopping-lists/[id]/route.ts",
    "app/api/shopping-lists/route.ts"
  ],
  budget: [
    "app/api/budget/accounts/[id]/route.ts",
    "app/api/budget/accounts/route.ts",
    "app/api/budget/categories/[id]/route.ts",
    "app/api/budget/categories/demo/route.ts",
    "app/api/budget/categories/recommended/route.ts",
    "app/api/budget/categories/route.ts",
    "app/api/budget/creditors/[id]/payments/route.ts",
    "app/api/budget/creditors/[id]/route.ts",
    "app/api/budget/creditors/route.ts",
    "app/api/budget/dashboard/route.ts",
    "app/api/budget/export/route.ts",
    "app/api/budget/goals/[id]/contributions/route.ts",
    "app/api/budget/goals/[id]/route.ts",
    "app/api/budget/goals/route.ts",
    "app/api/budget/items/[id]/route.ts",
    "app/api/budget/items/route.ts",
    "app/api/budget/period/route.ts",
    "app/api/budget/receipts/[id]/confirm/route.ts",
    "app/api/budget/receipts/draft/route.ts",
    "app/api/budget/transactions/[id]/route.ts",
    "app/api/budget/transactions/route.ts",
    "app/api/budget/yearly/route.ts"
  ],
  vehicles: [
    "app/api/vehicles/[id]/costs/route.ts",
    "app/api/vehicles/[id]/documents/[documentId]/file/route.ts",
    "app/api/vehicles/[id]/documents/[documentId]/route.ts",
    "app/api/vehicles/[id]/documents/route.ts",
    "app/api/vehicles/[id]/energy/[entryId]/route.ts",
    "app/api/vehicles/[id]/energy/route.ts",
    "app/api/vehicles/[id]/events/[eventId]/route.ts",
    "app/api/vehicles/[id]/events/route.ts",
    "app/api/vehicles/[id]/lease/route.ts",
    "app/api/vehicles/[id]/mileage/analysis/route.ts",
    "app/api/vehicles/[id]/mileage/[entryId]/route.ts",
    "app/api/vehicles/[id]/mileage/route.ts",
    "app/api/vehicles/[id]/ocr-drafts/[draftId]/confirm/route.ts",
    "app/api/vehicles/[id]/ocr-drafts/[draftId]/route.ts",
    "app/api/vehicles/[id]/ocr-drafts/route.ts",
    "app/api/vehicles/[id]/tires/[tireSetId]/mount/route.ts",
    "app/api/vehicles/[id]/tires/[tireSetId]/remove/route.ts",
    "app/api/vehicles/[id]/tires/[tireSetId]/route.ts",
    "app/api/vehicles/[id]/tires/route.ts",
    "app/api/vehicles/[id]/technical/route.ts",
    "app/api/vehicles/[id]/vignettes/[vignetteId]/route.ts",
    "app/api/vehicles/[id]/vignettes/route.ts",
    "app/api/vehicles/[id]/route.ts",
    "app/api/vehicles/summary/route.ts",
    "app/api/vehicles/route.ts"
  ]
} as const;

function listRouteFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const entryPath = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      return listRouteFiles(entryPath);
    }
    return entry.name === "route.ts"
      ? [path.relative(process.cwd(), entryPath).replaceAll("\\", "/")]
      : [];
  });
}

function directHandlerSegments(source: string): Array<{ method: string; segment: string }> {
  const declarations = [...source.matchAll(/export async function (GET|POST|PUT|PATCH|DELETE)\(/g)];
  return declarations.map((declaration, index) => ({
    method: declaration[1],
    segment: source.slice(
      declaration.index,
      declarations[index + 1]?.index ?? source.length
    )
  }));
}

describe("module API guard", () => {
  it("authenticates before checking whether a module is enabled", async () => {
    const unauthorizedResponse = new Response(null, { status: 401 });
    guardMocks.requireApiSession.mockResolvedValueOnce({ response: unauthorizedResponse });

    await expect(
      requireModuleApiSession({} as NextRequest, "pantry")
    ).resolves.toEqual({ response: unauthorizedResponse });
    expect(guardMocks.isModuleEnabled).not.toHaveBeenCalled();

    const authenticated = { sessionId: "session-id", session: {} };
    guardMocks.requireApiSession.mockResolvedValueOnce(authenticated);
    guardMocks.isModuleEnabled.mockReturnValueOnce(false);

    await expect(
      requireModuleApiSession({} as NextRequest, "planning")
    ).rejects.toBeInstanceOf(ModuleUnavailableError);
    expect(guardMocks.requireApiSession.mock.invocationCallOrder[1]).toBeLessThan(
      guardMocks.isModuleEnabled.mock.invocationCallOrder[0]
    );
  });

  it("maps unavailable modules to a generic 404 response", async () => {
    const response = handleRouteError(new ModuleUnavailableError());

    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: "Not found." });
  });
});

describe("module route inventory", () => {
  it("authenticates the budget page before hiding a disabled module", () => {
    const source = readFileSync(path.join(process.cwd(), "app", "budget", "page.tsx"), "utf8");
    const sessionPosition = source.indexOf("await getServerSession()");
    const moduleCheckPosition = source.indexOf('isModuleEnabled("budget")');

    expect(sessionPosition).toBeGreaterThan(-1);
    expect(moduleCheckPosition).toBeGreaterThan(sessionPosition);
    expect(source).toContain('redirect("/login?next=%2F%23budget")');
    expect(source).toContain("notFound()");
  });

  it("accounts for every API route as either core or module-owned", () => {
    const actualRoutes = listRouteFiles(path.join(process.cwd(), "app", "api")).sort();
    const actualModuleRoutes = actualRoutes.filter(
      (routeFile) => !CORE_ROUTE_INVENTORY.includes(routeFile)
    );
    const expectedModuleRoutes = Object.values(MODULE_ROUTE_INVENTORY).flat().sort();

    expect(actualModuleRoutes).toEqual(expectedModuleRoutes);
  });

  for (const [moduleId, routeFiles] of Object.entries(MODULE_ROUTE_INVENTORY)) {
    it(`guards every ${moduleId} handler before route-specific work`, () => {
      for (const routeFile of routeFiles) {
        const source = readFileSync(path.join(process.cwd(), routeFile), "utf8");
        const handlers = directHandlerSegments(source);
        const directMethods = new Set(handlers.map(({ method }) => method));
        const expectedGuard = `withHouseholdApiTransaction(request, "${moduleId}"`;

        expect(handlers.length, `${routeFile} must export at least one direct handler`).toBeGreaterThan(0);
        expect(source).toContain('from "@/lib/server/households/http"');

        for (const { method, segment } of handlers) {
          const integration = (routeFile === "app/api/planning/ingredients/[id]/pantry-link/route.ts" && method === "PUT") || (routeFile === "app/api/planning/pantry-stock/route.ts" && method === "GET") || (["app/api/planning/procurement-runs/[id]/preview/route.ts", "app/api/planning/procurement-runs/[id]/confirm/route.ts"].includes(routeFile) && method === "POST");
          const guard = integration ? "withPantryPlanningIntegration(request," : expectedGuard;
          const guardPosition = segment.indexOf(guard);
          const firstTryStatement = segment.match(/try\s*{\s*([^\r\n]+)/)?.[1] || "";

          expect(guardPosition, `${routeFile} ${method} is missing its module guard`).toBeGreaterThan(-1);
          expect(firstTryStatement, `${routeFile} ${method} must guard before doing work`).toContain(
            guard
          );
        }

        for (const alias of source.matchAll(
          /export \{\s*(GET|POST|PUT|PATCH|DELETE)\s+as\s+(GET|POST|PUT|PATCH|DELETE)\s*\};/g
        )) {
          expect(
            directMethods.has(alias[1]),
            `${routeFile} ${alias[2]} must alias a directly guarded handler`
          ).toBe(true);
        }
      }
    });
  }
});
