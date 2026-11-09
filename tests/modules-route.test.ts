import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { GET } from "@/app/api/modules/route";
import { MODULE_IDS, MODULE_EXTENSION_CATALOG, isModuleRuntimeReady } from "@/lib/modules";
import { getActiveSession } from "@/lib/server/auth";
import { householdAuthFixture } from "./helpers/household-auth-fixture";

const originalEnabledModules = process.env.MONURA_ENABLED_MODULES;
let fixture: Awaited<ReturnType<typeof householdAuthFixture>>;
const MODULE_COMBINATIONS = Array.from(
  { length: 2 ** MODULE_IDS.length - 1 },
  (_, maskIndex) => MODULE_IDS.filter((_, index) => ((maskIndex + 1) & (1 << index)) !== 0)
);

beforeEach(async () => { fixture = await householdAuthFixture(); });
afterEach(async () => {
  await fixture.close();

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
      if (expectedModules.includes("recipes")) await fixture.pool.query("INSERT INTO monura_household_modules(household_id,module_id) VALUES($1,'recipes')", [fixture.a]);
      const expectedRuntimeModules = expectedModules.filter(isModuleRuntimeReady);
      const expectedExtensions =
        MODULE_EXTENSION_CATALOG.filter(row => row.requiredModuleIds.every(id => expectedRuntimeModules.includes(id))).map(row => row.id);
      const sessionId = await fixture.login();
      const { session } = await getActiveSession(sessionId);

      const request = new NextRequest("http://localhost/api/modules", {
        headers: { cookie: `monura_session=${sessionId}`, "X-Monura-Context": session!.revision }
      });
      const response = await GET(request);
      const payload = await response.json();

      expect(response.status).toBe(200);
      expect(payload.enabledModuleIds).toEqual(expectedRuntimeModules);
      expect(payload.modules.map((module: { id: string }) => module.id)).toEqual(
        expectedRuntimeModules
      );
      expect(
        payload.extensions.map((extension: { id: string }) => extension.id)
      ).toEqual(expectedExtensions);
    }
  );
});
