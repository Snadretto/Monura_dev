import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";

const backendLoaderMocks = vi.hoisted(() => ({
  loadBudgetBackend: vi.fn(),
  loadPantryBackend: vi.fn(),
  loadPlanningBackend: vi.fn()
}));

vi.mock("@/lib/server/module-backend-loader", () => backendLoaderMocks);

import { DELETE as deleteBudgetTransaction } from "@/app/api/budget/transactions/[id]/route";
import { GET as getBudgetDashboard } from "@/app/api/budget/dashboard/route";
import { GET as getPantryItems, POST as createPantryItem } from "@/app/api/items/route";
import { PATCH as updateShoppingItem } from "@/app/api/shopping-items/[id]/route";
import { GET as getShoppingLists } from "@/app/api/shopping-lists/route";
import { createSession, removeSession } from "@/lib/server/auth";

const originalEnabledModules = process.env.MONURA_ENABLED_MODULES;
const activeSessionIds: string[] = [];

afterEach(() => {
  vi.clearAllMocks();

  for (const sessionId of activeSessionIds.splice(0)) {
    removeSession(sessionId);
  }

  if (originalEnabledModules === undefined) {
    delete process.env.MONURA_ENABLED_MODULES;
  } else {
    process.env.MONURA_ENABLED_MODULES = originalEnabledModules;
  }
});

function authenticatedRequest(
  url: string,
  init: { method?: string; headers?: HeadersInit; body?: BodyInit } = {}
): NextRequest {
  const sessionId = createSession(
    {
      access_token: "module-route-test-access-token",
      refresh_token: "module-route-test-refresh-token",
      expires_in: 3600,
      refresh_expires_in: 7200
    },
    {
      username: "module-route-test",
      displayName: "Module Route Test",
      email: "module-route@example.com"
    }
  );
  activeSessionIds.push(sessionId);

  const headers = new Headers(init.headers);
  headers.set("cookie", `monura_session=${sessionId}`);

  return new NextRequest(url, {
    ...init,
    headers
  });
}

describe("disabled module route enforcement", () => {
  it("keeps authentication ahead of module availability", async () => {
    process.env.MONURA_ENABLED_MODULES = "planning";

    const response = await getPantryItems(new NextRequest("http://localhost/api/items"));

    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({
      error: "Authentication required.",
      loginUrl: "/login"
    });
  });

  it.each([
    {
      enabled: "planning",
      url: "http://localhost/api/items",
      request: getPantryItems
    },
    {
      enabled: "pantry",
      url: "http://localhost/api/shopping-lists",
      request: getShoppingLists
    },
    {
      enabled: "pantry",
      url: "http://localhost/api/budget/dashboard?month=2026-07",
      request: getBudgetDashboard
    }
  ])("returns a generic 404 for the disabled module behind $url", async ({ enabled, url, request }) => {
    process.env.MONURA_ENABLED_MODULES = enabled;

    const response = await request(authenticatedRequest(url));

    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: "Not found." });
  });

  it.each([
    {
      operation: "POST Pantry item",
      enabled: "planning",
      invoke: () =>
        createPantryItem(
          authenticatedRequest("http://localhost/api/items", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ name: "Must not be created" })
          })
        )
    },
    {
      operation: "PATCH Planning item",
      enabled: "pantry",
      invoke: () =>
        updateShoppingItem(
          authenticatedRequest("http://localhost/api/shopping-items/1", {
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
      invoke: () =>
        deleteBudgetTransaction(
          authenticatedRequest("http://localhost/api/budget/transactions/1", {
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
    }
  );
});
