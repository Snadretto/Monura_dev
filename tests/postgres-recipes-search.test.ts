import { NextRequest } from "next/server";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { postgresRecipesFixture } from "./helpers/postgres-recipes-fixture";
import { createSession, getActiveSession, removeSession, selectSessionHousehold } from "@/lib/server/auth";
import { KEYCLOAK_REDIRECT_URI } from "@/lib/server/config";
import { POST } from "@/app/api/recipes/sources/search/route";
import { searchRecipeSource } from "@/lib/server/modules/recipes/source-search-service";
import { fetchRecipes, fetchIngredients } from "@/lib/server/modules/recipes/recipe-service";
import type { HouseholdContext } from "@/lib/server/households/context";
import * as adapter from "@/lib/server/recipe-sources/brave-search";

const suite = process.env.MONURA_TEST_DATABASE_URL ? describe.sequential : describe.skip;
const input = { provider: "betty-bossi", query: "Schweinebraten", terms_accepted: true };
suite("source search in real Recipes-only household transactions", () => {
  let f: Awaited<ReturnType<typeof postgresRecipesFixture>>;
  const sessions: string[] = [];
  beforeAll(async () => { f = await postgresRecipesFixture(["recipes"],"runtime"); });
  beforeEach(async () => {
    await f.reset(); vi.stubEnv("MONURA_RECIPE_SEARCH_ENABLED","true"); vi.stubEnv("MONURA_RECIPE_SEARCH_BRAVE_API_KEY","synthetic-key");
    let now = Date.now(); vi.spyOn(Date,"now").mockImplementation(() => now += 1001);
  });
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); for (const id of sessions.splice(0)) removeSession(id); });
  afterAll(async () => { await f?.close(); });
  async function request(payload: unknown = input, subject = "both", overrides: Record<string,string> = {}) {
    const id = await createSession({ access_token: "synthetic-access", expires_in: 3600 }, { username: "synthetic", displayName: "Synthetic", email: "synthetic@example.invalid" }, { issuer:f.issuer, subject }, "synthetic-nonce");
    sessions.push(id);
    if (subject !== "admin") await selectSessionHousehold(id,subject === "planning-only" ? f.c : f.a,(await getActiveSession(id)).session!.revision);
    const session = (await getActiveSession(id)).session!; const origin = new URL(KEYCLOAK_REDIRECT_URI).origin;
    return new NextRequest(`${origin}/api/recipes/sources/search`, { method:"POST", headers:{ cookie:`monura_session=${id}`,origin,"content-type":"application/json",
      "X-Monura-Context":session.revision,"X-Monura-CSRF":session.csrfToken,...overrides },body:JSON.stringify(payload) });
  }
  it("returns private results with Recipes alone and leaves both households' recipes and ingredients untouched", async () => {
    const provider = vi.spyOn(adapter,"fetchBettyBossiSearch").mockResolvedValue([{ title:"Synthetic roast",url:"https://www.bettybossi.ch/de/rezepte/rezept/synthetic-roast-12345678/" }]);
    const result = await POST(await request()); expect(result.status).toBe(200);
    expect(result.headers.get("cache-control")).toBe("private, no-store"); expect(result.headers.get("vary")).toBe("Cookie");
    const body = await result.json(); expect(body.search.status).toBe("ok"); expect(body.search.results).toHaveLength(1);
    expect(JSON.stringify(body)).not.toContain("synthetic-key");
    expect(provider.mock.calls[0].slice(0,2)).toEqual(["Schweinebraten","synthetic-key"]);
    for (const household of [f.a,f.b]) {
      expect(await f.run(household,"recipes",fetchRecipes)).toEqual([]);
      expect(await f.run(household,"recipes",fetchIngredients)).toEqual([]);
    }
    expect((await f.pool.query("SELECT to_regclass(current_schema() || '.shopping_lists') AS planning")).rows[0].planning).toBeNull();
    expect((await f.pool.query("SELECT to_regclass(current_schema() || '.items') AS pantry")).rows[0].pantry).toBeNull();
  });
  it("denies stale revisions, invalid CSRF/origin, missing assignment, and admin-only access before any provider work", async () => {
    const provider = vi.spyOn(adapter,"fetchBettyBossiSearch").mockResolvedValue([]);
    for (const headers of [{ "X-Monura-CSRF":"wrong" },{ "X-Monura-Context":"old" },{origin:"https://evil.example.org"}] as Record<string,string>[]) {
      const result = await POST(await request(input,"both",headers)); expect([403,409]).toContain(result.status);
    }
    expect((await POST(await request(input,"planning-only"))).status).toBe(404);
    expect((await POST(await request(input,"admin"))).status).toBe(409);
    vi.stubEnv("MONURA_ENABLED_MODULES","planning"); expect((await POST(await request())).status).toBe(404);
    expect(provider).not.toHaveBeenCalled();
  });
  it("rejects extra household fields, missing agreement and unsupported sources without contacting the provider", async () => {
    const provider = vi.spyOn(adapter,"fetchBettyBossiSearch").mockResolvedValue([]);
    for (const payload of [{ ...input, pantry:["eggs"] },{...input,household_id:f.a},{...input,terms_accepted:false},{...input,provider:"migusto"}]) {
      expect((await POST(await request(payload))).status).toBe(400);
    }
    expect(provider).not.toHaveBeenCalled();
  });
  it("rejects escaped or forged contexts before calling the provider", async () => {
    const provider = vi.spyOn(adapter,"fetchBettyBossiSearch").mockResolvedValue([]);
    let escaped!: HouseholdContext; await f.run(f.a,"recipes",async context => { escaped=context; });
    await expect(searchRecipeSource(escaped,input)).rejects.toThrow("context");
    await expect(searchRecipeSource({} as HouseholdContext,input)).rejects.toThrow("context");
    expect(provider).not.toHaveBeenCalled();
  });
  it("isolates absent configuration and provider errors from the recipe book", async () => {
    const provider = vi.spyOn(adapter,"fetchBettyBossiSearch").mockRejectedValue(new Error("private upstream body"));
    vi.stubEnv("MONURA_RECIPE_SEARCH_ENABLED","false");
    expect((await (await POST(await request())).json()).search.status).toBe("unavailable"); expect(provider).not.toHaveBeenCalled();
    vi.stubEnv("MONURA_RECIPE_SEARCH_ENABLED","true");
    const body = await (await POST(await request())).json(); expect(body.search.status).toBe("error"); expect(JSON.stringify(body)).not.toContain("private upstream");
    expect(await f.run(f.a,"recipes",fetchRecipes)).toEqual([]);
  });
});
