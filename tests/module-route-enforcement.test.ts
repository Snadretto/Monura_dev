import { NextRequest } from "next/server";
import { afterEach, describe, expect, it } from "vitest";

import { GET as getBudgetDashboard } from "@/app/api/budget/dashboard/route";
import { GET as getPantryItems } from "@/app/api/items/route";
import { GET as getShoppingLists } from "@/app/api/shopping-lists/route";
import { createSession, removeSession } from "@/lib/server/auth";

const originalEnabledModules = process.env.MONURA_ENABLED_MODULES;
const activeSessionIds: string[] = [];

afterEach(() => {
  for (const sessionId of activeSessionIds.splice(0)) {
    removeSession(sessionId);
  }

  if (originalEnabledModules === undefined) {
    delete process.env.MONURA_ENABLED_MODULES;
  } else {
    process.env.MONURA_ENABLED_MODULES = originalEnabledModules;
  }
});

function authenticatedRequest(url: string): NextRequest {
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

  return new NextRequest(url, {
    headers: { cookie: `monura_session=${sessionId}` }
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
});
