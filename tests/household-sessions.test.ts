import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { GET as getSession } from "@/app/api/session/route";
import { GET as getHouseholds } from "@/app/api/households/route";
import { POST as selectHousehold } from "@/app/api/households/select/route";
import { GET as getModules } from "@/app/api/modules/route";
import { GET as getBudgetCategories } from "@/app/api/budget/categories/route";
import { GET as getItems } from "@/app/api/items/route";
import { captureHouseholdSession, createSession, getActiveSession, handleLogout, householdDestination,
  removeSession, selectSessionHousehold, sessionPayload } from "@/lib/server/auth";
import { KEYCLOAK_REDIRECT_URI } from "@/lib/server/config";
import { HouseholdContextError } from "@/lib/server/errors";
import { requireInstanceAdminApiSession } from "@/lib/server/households/http";
import { getAuthorizedHouseholdManifest } from "@/lib/server/households/session-access";
import { householdAuthFixture } from "./helpers/household-auth-fixture";

const origin = new URL(KEYCLOAK_REDIRECT_URI).origin;
let fixture: Awaited<ReturnType<typeof householdAuthFixture>>;
beforeEach(async () => { fixture = await householdAuthFixture(2); });
afterEach(async () => { await fixture.close(); vi.useRealTimers(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

function request(id: string, pathname: string, init: RequestInit = {}) {
  const headers = new Headers(init.headers);
  headers.set("cookie", `monura_session=${id}`);
  return new NextRequest(`${origin}${pathname}`, { ...init, headers, signal: init.signal ?? undefined });
}
async function current(id: string) {
  const { session } = await getActiveSession(id);
  expect(session).not.toBeNull();
  return session!;
}
async function selectionRequest(id: string, householdId: string) {
  const session = await current(id);
  return request(id, "/api/households/select", {
    method: "POST", headers: { origin, "content-type": "application/json",
      "X-Monura-CSRF": session.csrfToken, "X-Monura-Context": session.revision },
    body: JSON.stringify({ householdId })
  });
}

describe("authoritative household sessions", () => {
  it.each([0, 1, 2])("selects exactly one active household at login, never an arbitrary first of %s", async count => {
    if (count === 0) await fixture.pool.query("DELETE FROM monura_household_memberships");
    if (count === 1) await fixture.pool.query("DELETE FROM monura_household_memberships WHERE household_id = $1", [fixture.b]);
    const id = await fixture.login(), session = await current(id);
    expect(session.households).toHaveLength(count);
    expect(session.householdId).toBe(count === 1 ? fixture.a : null);
    expect(householdDestination(session, "/#budget")).toBe(count === 1 ? "/#budget" : "/households?next=%2F%23budget");
    expect((await getModules(request(id, "/api/modules"))).status).toBe(409);
  });

  it.each(["membership", "household"])("excludes an inactive %s from login and selection", async kind => {
    await fixture.pool.query(kind === "membership"
      ? "UPDATE monura_household_memberships SET is_active = FALSE WHERE household_id = $1"
      : "UPDATE monura_households SET is_active = FALSE WHERE id = $1", [fixture.b]);
    const id = await fixture.login();
    expect((await current(id)).householdId).toBe(fixture.a);
    const response = await selectHousehold(await selectionRequest(id, fixture.b));
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: "Not found." });
  });

  it("preserves a confirmed selection on reload but asks again on every new multi-household login", async () => {
    const id = await fixture.login();
    const selected = await selectSessionHousehold(id, fixture.b, (await current(id)).revision);
    expect((await getSession(request(id, "/api/session"))).status).toBe(200);
    expect((await current(id)).householdId).toBe(fixture.b);
    expect((await current(id)).revision).toBe(selected.contextRevision);
    const nextId = await fixture.login();
    expect((await current(nextId)).householdId).toBeNull();
    expect((await current(nextId)).revision).not.toBe(selected.contextRevision);
  });

  it("resolves stable identity independently of a renamed or reused profile", async () => {
    const renamed = await createSession(fixture.tokens, { ...fixture.user, username: "renamed" }, fixture.identity, "nonce");
    const reused = await createSession(fixture.tokens, fixture.user, { ...fixture.identity, subject: "new-account-same-name" }, "nonce");
    try {
      expect((await current(renamed)).households).toHaveLength(2);
      expect((await current(reused)).households).toEqual([]);
      expect((await current(reused)).isInstanceAdmin).toBe(false);
    } finally { removeSession(renamed); removeSession(reused); }
  });

  it("returns only own households and public session fields with no-store", async () => {
    const id = await fixture.login(), response = await getHouseholds(request(id, "/api/households"));
    const body = await response.json();
    expect(response.headers.get("cache-control")).toContain("no-store");
    expect(body.households.map((household: { id: string }) => household.id)).toEqual([fixture.a, fixture.b]);
    expect(JSON.stringify(body)).not.toContain(fixture.foreign);
    expect(body).not.toHaveProperty("identity");
    for (const key of ["accessToken", "refreshToken", "idToken", "nonce", "sessionId"]) expect(body).not.toHaveProperty(key);
  });

  it.each(["foreign", "missing", "malformed"])("denies a %s target without naming the household", async target => {
    const id = await fixture.login();
    const response = await selectHousehold(await selectionRequest(id, target === "foreign" ? fixture.foreign : target === "missing" ? randomUUID() : "invalid"));
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: "Not found." });
    expect((await current(id)).householdId).toBeNull();
  });

  it.each(["origin", "missing-token", "wrong-token", "cross-site", "content-type", "missing-revision", "stale-revision", "extra-field"])("rejects manipulated selection: %s", async kind => {
    const id = await fixture.login(), valid = await selectionRequest(id, fixture.a);
    const headers = new Headers(valid.headers);
    if (kind === "origin") headers.set("origin", "https://attacker.invalid");
    if (kind === "missing-token") headers.delete("X-Monura-CSRF");
    if (kind === "wrong-token") headers.set("X-Monura-CSRF", "wrong");
    if (kind === "cross-site") headers.set("sec-fetch-site", "cross-site");
    if (kind === "content-type") headers.set("content-type", "text/plain");
    if (kind === "missing-revision") headers.delete("X-Monura-Context");
    if (kind === "stale-revision") headers.set("X-Monura-Context", randomUUID());
    const body = { householdId: fixture.a, ...(kind === "extra-field" ? { isInstanceAdmin: true } : {}) };
    const response = await selectHousehold(new NextRequest(valid.url, { method: "POST", headers, body: JSON.stringify(body) }));
    expect(response.status).toBe(["content-type", "extra-field"].includes(kind) ? 400 : kind.includes("revision") ? 409 : 403);
    expect((await current(id)).householdId).toBeNull();
  });

  it("compares and swaps concurrent selections and never retargets an admitted snapshot", async () => {
    const id = await fixture.login(), initial = (await current(id)).revision;
    const results = await Promise.allSettled([
      selectSessionHousehold(id, fixture.a, initial), selectSessionHousehold(id, fixture.b, initial)
    ]);
    expect(results.filter(result => result.status === "fulfilled")).toHaveLength(1);
    expect(results.filter(result => result.status === "rejected")[0]).toMatchObject({ reason: expect.any(HouseholdContextError) });
    const before = await current(id), snapshot = captureHouseholdSession(id, before.revision);
    const target = before.householdId === fixture.a ? fixture.b : fixture.a;
    await selectSessionHousehold(id, target, before.revision);
    expect(snapshot.householdId).toBe(before.householdId);
    expect(Object.isFrozen(snapshot)).toBe(true);
    expect(() => captureHouseholdSession(id, before.revision)).toThrow(HouseholdContextError);
    expect((await getModules(request(id, "/api/modules", { headers: { "X-Monura-Context": before.revision } }))).status).toBe(409);
  });

  it.each(["membership", "household"])("invalidates a selected %s after revocation without selecting an alternative", async kind => {
    const id = await fixture.login();
    await selectSessionHousehold(id, fixture.a, (await current(id)).revision);
    const selected = await current(id);
    await fixture.pool.query(kind === "membership"
      ? "UPDATE monura_household_memberships SET is_active = FALSE WHERE household_id = $1"
      : "UPDATE monura_households SET is_active = FALSE WHERE id = $1", [fixture.a]);
    await expect(getAuthorizedHouseholdManifest(fixture.identity, fixture.a)).rejects.toThrow("Not found.");
    const revoked = await current(id);
    expect(revoked.households).toHaveLength(1);
    expect(revoked.householdId).toBeNull();
    expect(revoked.revision).not.toBe(selected.revision);
    expect(() => captureHouseholdSession(id, selected.revision)).toThrow(HouseholdContextError);
  });

  it("rejects a deactivated identity and never reactivates it on another login", async () => {
    const id = await fixture.login();
    await fixture.pool.query("UPDATE monura_identities SET is_active = FALSE WHERE id = $1", [fixture.identityId]);
    expect((await getActiveSession(id)).session).toBeNull();
    await expect(fixture.login()).rejects.toThrow("Authentication required");
    expect((await getSession(request(id, "/api/session"))).status).toBe(401);
  });

  it("rechecks assignments/global availability and keeps unconverted Budget closed", async () => {
    vi.stubEnv("MONURA_ENABLED_MODULES", "pantry,planning,budget,vehicles");
    const id = await fixture.login();
    await selectSessionHousehold(id, fixture.a, (await current(id)).revision);
    const headers = { "X-Monura-Context": (await current(id)).revision };
    expect((await getModules(request(id, "/api/modules", { headers })).then(response => response.json())).enabledModuleIds).toHaveLength(4);
    await fixture.pool.query("UPDATE monura_household_modules SET is_enabled = FALSE WHERE household_id = $1 AND module_id = 'pantry'", [fixture.a]);
    expect((await getModules(request(id, "/api/modules", { headers })).then(response => response.json())).enabledModuleIds).not.toContain("pantry");
    vi.stubEnv("MONURA_ENABLED_MODULES", "budget");
    expect((await getModules(request(id, "/api/modules", { headers })).then(response => response.json())).enabledModuleIds).toEqual(["budget"]);
    vi.stubEnv("MONURA_ENABLED_MODULES", "pantry,planning,budget,vehicles");
    await fixture.pool.query("UPDATE monura_household_modules SET is_enabled = TRUE WHERE household_id = $1", [fixture.a]);
    expect((await getBudgetCategories(request(id, "/api/budget/categories", { headers }))).status).toBe(404);
    // The page must not mount any unconverted domain client, even from a saved hash URL.
    expect(readFileSync("app/page.tsx", "utf8")).not.toContain("<MonuraApp");
    expect(readFileSync("components/household-access.tsx", "utf8")).not.toMatch(/\/api\/(items|vehicles|budget|shopping)/);
  });

  it("allows administrator Core access with zero memberships but no domain bypass", async () => {
    await fixture.pool.query("DELETE FROM monura_household_memberships");
    await fixture.pool.query("UPDATE monura_identities SET is_instance_admin = TRUE WHERE id = $1", [fixture.identityId]);
    const id = await fixture.login();
    const result = await requireInstanceAdminApiSession(request(id, "/api/admin"));
    expect(result).toHaveProperty("session.isInstanceAdmin", true);
    expect(sessionPayload(await current(id)).households).toEqual([]);
    expect((await selectHousehold(await selectionRequest(id, fixture.foreign))).status).toBe(404);
    await fixture.pool.query("UPDATE monura_identities SET is_instance_admin = FALSE WHERE id = $1", [fixture.identityId]);
    await expect(requireInstanceAdminApiSession(request(id, "/api/admin"))).rejects.toThrow("Forbidden");
  });

  it("expires sessions and clears stale cookies without a household fallback", async () => {
    const id = await fixture.login({ expires_in: 1, refresh_expires_in: 1 });
    vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(Date.now() + 2000);
    const response = await getSession(request(id, "/api/session"));
    expect(response.status).toBe(401);
    expect(response.headers.get("cache-control")).toContain("no-store");
    expect(response.cookies.get("monura_session")?.value).toBe("");
    expect(() => captureHouseholdSession(id, "old")).toThrow("Authentication required");
  });

  it("single-flights concurrent refreshes and does not resurrect a session after logout", async () => {
    const id = await fixture.login({ expires_in: 1 });
    let release!: (response: Response) => void;
    const provider = vi.fn(() => new Promise<Response>(resolve => { release = resolve; }));
    vi.stubGlobal("fetch", provider);
    const first = getActiveSession(id), second = getActiveSession(id);
    expect(provider).toHaveBeenCalledOnce();
    await handleLogout(request(id, "/auth/logout"));
    release(Response.json({ ...fixture.tokens, expires_in: 3600 }));
    expect((await first).session).toBeNull();
    expect((await second).session).toBeNull();
    expect((await getActiveSession(id)).session).toBeNull();
  });

  it("refreshes without an optional ID token while keeping identity and selection", async () => {
    const id = await fixture.login();
    await selectSessionHousehold(id, fixture.b, (await current(id)).revision);
    const selected = await current(id);
    vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(Date.now() + 3580_000);
    const provider = vi.fn(async () => Response.json(fixture.tokens));
    vi.stubGlobal("fetch", provider);
    const [one, two] = await Promise.all([getActiveSession(id), getActiveSession(id)]);
    expect(provider).toHaveBeenCalledOnce();
    expect(one.session?.householdId).toBe(fixture.b);
    expect(two.session?.revision).toBe(selected.revision);
    expect(one.session?.identity).toEqual(fixture.identity);
  });
});
