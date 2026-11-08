import { NextRequest } from "next/server";
import { execFile } from "node:child_process";
import { mkdtemp, mkdir, rm } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { build } from "esbuild";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { postgresPantryPlanningFixture } from "./helpers/postgres-pantry-planning-fixture";
import { createHousehold, listHouseholdAdministration } from "@/lib/server/core/household-administration";
import { provisionHouseholdDatabaseRole } from "@/lib/server/households/database-role";
import { resolveHouseholdModuleManifest } from "@/lib/server/households/module-policy";
import { createSession, getActiveSession, removeSession, selectSessionHousehold } from "@/lib/server/auth";
import { GET as recipesRoute } from "@/app/api/recipes/route";
import { GET as modulesRoute } from "@/app/api/modules/route";
import { KEYCLOAK_REDIRECT_URI } from "@/lib/server/config";
import { planModuleDataPurge } from "@/lib/server/module-data";

const describePostgres = process.env.MONURA_TEST_DATABASE_URL ? describe.sequential : describe.skip;
describePostgres("registered Recipes configuration with real Core/role/HTTP boundaries", () => {
  let f: Awaited<ReturnType<typeof postgresPantryPlanningFixture>>;
  const sessions: string[] = [];
  beforeAll(async () => { f = await postgresPantryPlanningFixture(["recipes"]); });
  beforeEach(async () => { vi.restoreAllMocks(); for (const id of sessions.splice(0)) removeSession(id); await f.reset(); });
  afterAll(async () => { vi.restoreAllMocks(); for (const id of sessions) removeSession(id); await f?.close(); });
  const actor = () => ({ issuer: f.issuer, subject: "admin" });

  it("offers explicit Recipes assignment without membership, domain tables or implicit Planning access", async () => {
    const registry = await listHouseholdAdministration(actor());
    expect(registry.modules.find(row => row.id === "recipes")).toEqual({ id: "recipes", label: "Recipes", globallyEnabled: true, runtimeReady: false });
    const household = await createHousehold(actor(), { name: "Registered Recipes only", moduleIds: ["recipes"], reason: "Explicit synthetic pending assignment" });
    expect(household.moduleIds).toEqual(["recipes"]); expect(household.members).toEqual([]);
    expect((await f.pool.query("SELECT * FROM monura_household_memberships WHERE household_id=$1", [household.id])).rows).toEqual([]);
    expect((await f.pool.query("SELECT action FROM monura_household_audit WHERE household_id=$1", [household.id])).rows).toEqual([{ action: "household.created" }]);
    expect((await f.pool.query("SELECT tablename FROM pg_tables WHERE schemaname=current_schema() AND (tablename LIKE 'recipes_%' OR tablename LIKE 'planning_%' OR tablename LIKE 'shopping_%')")).rows).toEqual([]);
    expect(resolveHouseholdModuleManifest(["recipes"]).enabledModuleIds).toEqual([]);
  });
  it("rejects authenticated Recipes HTTP before loading the backend and returns Core-only manifest", async () => {
    const id = await createSession({ access_token: "synthetic", expires_in: 3600 }, { username: "synthetic", displayName: "Synthetic", email: "synthetic@example.invalid" }, { issuer: f.issuer, subject: "both" }, "synthetic-nonce");
    sessions.push(id); await selectSessionHousehold(id, f.a, (await getActiveSession(id)).session!.revision);
    const session = (await getActiveSession(id)).session!;
    const origin = new URL(KEYCLOAK_REDIRECT_URI).origin;
    const headers = { cookie: `monura_session=${id}`, "X-Monura-Context": session.revision };
    const response = await recipesRoute(new NextRequest(`${origin}/api/recipes`, { headers }));
    expect(response.status).toBe(404); expect(response.headers.get("cache-control")).toBe("private, no-store");
    const manifest = await modulesRoute(new NextRequest(`${origin}/api/modules`, { headers }));
    expect(manifest.status).toBe(200); expect(await manifest.json()).toMatchObject({ enabledModuleIds: [], modules: [], capabilities: [] });
    const work = vi.fn(); await expect(f.run(f.a, "recipes", work)).rejects.toThrow("Not found"); expect(work).not.toHaveBeenCalled();
  });
  it("provisions/verifies the restricted role even when no domain module is runtime-ready", async () => {
    await provisionHouseholdDatabaseRole(["recipes"]);
    const privileges = await f.pool.query("SELECT has_table_privilege($1,'monura_households','SELECT') AS core,has_schema_privilege($1,current_schema(),'CREATE') AS create_schema", [f.role]);
    expect(privileges.rows).toEqual([{ core: false, create_schema: false }]);
    await f.pool.query(`GRANT SELECT ON monura_households TO ${f.role}`);
    await expect(provisionHouseholdDatabaseRole(["recipes"])).rejects.toThrow("boundary is missing or unsafe");
  });
  it("never interprets pending Recipes as an empty purge target", async () => {
    await f.pool.query("CREATE TABLE recipes_preserved_external(id integer PRIMARY KEY)");
    await f.pool.query("INSERT INTO recipes_preserved_external VALUES(7)");
    await expect(planModuleDataPurge("recipes")).rejects.toThrow("not available for data maintenance");
    expect((await f.pool.query("SELECT * FROM recipes_preserved_external")).rows).toEqual([{ id: 7 }]);
  });
  it("reports pending Recipes explicitly from the actual bundled maintenance CLI", async () => {
    await mkdir(path.resolve("data"), { recursive: true });
    const directory = await mkdtemp(path.resolve("data", "recipes-registration-cli-"));
    try {
      const cli = path.join(directory, "module-maintenance.mjs");
      await build({ entryPoints: [path.resolve("scripts/module-maintenance.ts")], outfile: cli, bundle: true,
        format: "esm", platform: "node", target: "node24", packages: "external", logLevel: "silent" });
      const database = new URL(process.env.MONURA_TEST_DATABASE_URL!);
      database.searchParams.set("options", `-c search_path=${f.schema}`);
      const { stdout } = await promisify(execFile)(process.execPath, [cli, "verify"], { timeout: 20000,
        env: { ...process.env, MONURA_DB_DSN: database.href, MONURA_DB_SSLMODE: "disable", MONURA_HOUSEHOLD_DB_ROLE: f.role,
          MONURA_ENABLED_MODULES: "recipes", MONURA_UPLOAD_ROOT: path.join(directory, "uploads") } });
      expect(JSON.parse(stdout)).toEqual({ verified: true, enabledModuleIds: ["recipes"], pendingModuleIds: ["recipes"], runtimeModuleIds: [] });
    } finally { await rm(directory, { recursive: true, force: true }); }
  });
});
