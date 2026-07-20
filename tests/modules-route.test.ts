import { NextRequest } from "next/server";
import { afterEach, describe, expect, it } from "vitest";

import { GET } from "@/app/api/modules/route";
import { MODULE_IDS } from "@/lib/modules";
import { createSession, removeSession } from "@/lib/server/auth";

const originalEnabledModules = process.env.MONURA_ENABLED_MODULES;
const activeSessionIds: string[] = [];
const MODULE_COMBINATIONS = Array.from(
  { length: 2 ** MODULE_IDS.length - 1 },
  (_, maskIndex) => MODULE_IDS.filter((_, index) => ((maskIndex + 1) & (1 << index)) !== 0)
);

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

describe("GET /api/modules", () => {
  it("requires an authenticated session", async () => {
    const response = await GET(new NextRequest("http://localhost/api/modules"));

    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({
      error: "Authentication required.",
      loginUrl: "/login"
    });
  });

  it.each(MODULE_COMBINATIONS.map((enabled) => [enabled] as const))(
    "returns the exact authenticated manifest for %s",
    async (expectedModules) => {
      process.env.MONURA_ENABLED_MODULES = expectedModules.join(",");
      const expectedExtensions =
        expectedModules.includes("pantry") && expectedModules.includes("planning")
          ? ["pantry-planning"]
          : [];
      const sessionId = createSession(
        {
          access_token: "test-access-token",
          refresh_token: "test-refresh-token",
          expires_in: 3600,
          refresh_expires_in: 7200
        },
        {
          username: "manifest-test",
          displayName: "Manifest Test",
          email: "manifest@example.com"
        }
      );
      activeSessionIds.push(sessionId);

      const request = new NextRequest("http://localhost/api/modules", {
        headers: { cookie: `monura_session=${sessionId}` }
      });
      const response = await GET(request);
      const payload = await response.json();

      expect(response.status).toBe(200);
      expect(payload.enabledModuleIds).toEqual(expectedModules);
      expect(payload.modules.map((module: { id: string }) => module.id)).toEqual(
        expectedModules
      );
      expect(
        payload.extensions.map((extension: { id: string }) => extension.id)
      ).toEqual(expectedExtensions);
    }
  );
});
