import { randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET as list, POST as create } from "@/app/api/admin/households/route";
import { GET as detail, PATCH as rename } from "@/app/api/admin/households/[householdId]/route";
import { POST as assign } from "@/app/api/admin/households/[householdId]/memberships/route";
import { DELETE as revoke } from "@/app/api/admin/households/[householdId]/memberships/[identityId]/route";
import { GET as search } from "@/app/api/admin/directory/users/route";
import { getActiveSession, createSession, removeSession, householdDestination } from "@/lib/server/auth";
import { getHouseholdAdministration, createHousehold, renameHousehold } from "@/lib/server/core/household-administration";
import { assignDirectoryMembership } from "@/lib/server/core/administration";
import { getAuthorizedHouseholdManifest } from "@/lib/server/households/session-access";
import { KEYCLOAK_REDIRECT_URI } from "@/lib/server/config";
import * as policy from "@/lib/server/households/module-policy";
import { householdAuthFixture } from "./helpers/household-auth-fixture";

const origin = new URL(KEYCLOAK_REDIRECT_URI).origin;
let fixture: Awaited<ReturnType<typeof householdAuthFixture>>;
let sessionId: string, csrf: string;
const provider = vi.fn<typeof fetch>();
const target = { id: "synthetic-before-first-login", username: "synthetic-new-user", enabled: true, email: "synthetic@example.invalid" };
beforeEach(async () => {
  fixture = await householdAuthFixture(0);
  await fixture.pool.query("UPDATE monura_identities SET is_instance_admin = TRUE WHERE id = $1", [fixture.identityId]);
  sessionId = await fixture.login(); csrf = (await getActiveSession(sessionId)).session!.csrfToken;
  vi.stubEnv("MONURA_KEYCLOAK_DIRECTORY_CLIENT_ID", "synthetic-directory");
  vi.stubEnv("MONURA_KEYCLOAK_DIRECTORY_CLIENT_SECRET", "synthetic-secret");
  vi.stubEnv("MONURA_ENABLED_MODULES", "pantry,planning,budget,vehicles");
  provider.mockReset().mockImplementation(async url => String(url).endsWith("/token")
    ? Response.json({ access_token: "synthetic-service-token" }) : Response.json(target));
  vi.stubGlobal("fetch", provider);
});
afterEach(async () => { await fixture.close(); vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

function request(path = "/api/admin/households", method = "GET", body?: unknown, headers?: HeadersInit) {
  return new NextRequest(`${origin}${path}`, { method, headers: {
    cookie: `monura_session=${sessionId}`, origin, "X-Monura-CSRF": csrf, "content-type": "application/json", ...Object.fromEntries(new Headers(headers))
  }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
}
const context = (id: string) => ({ params: Promise.resolve({ householdId: id }) });
async function record(id: string = fixture.a) { return getHouseholdAdministration(fixture.identity, id); }
async function grant(id: string = fixture.a, subject = target.id) {
  return assign(request(`/api/admin/households/${id}/memberships`, "POST", {
    subject, reason: "Synthetic explicit assignment", revision: (await record(id)).revision
  }), context(id));
}

describe("household administration HTTP boundary", () => {
  it("lists Core metadata without selecting or joining a household, with private responses", async () => {
    const response = await list(request());
    expect(response.status).toBe(200); expect(response.headers.get("cache-control")).toContain("no-store");
    expect((await response.json()).households).toHaveLength(3);
    expect((await getActiveSession(sessionId)).session?.householdId).toBeNull();
    expect((await fixture.pool.query("SELECT * FROM monura_household_memberships")).rows).toEqual([]);
    expect((await detail(request(), context(fixture.foreign))).status).toBe(200);
    await expect(getAuthorizedHouseholdManifest(fixture.identity, fixture.foreign)).rejects.toThrow("Not found");
  });

  it("creates empty households without grants, supports normal login and returns an empty manifest", async () => {
    const response = await create(request(undefined, "POST", { name: "Empty household", moduleIds: [], reason: "Synthetic empty test" }));
    expect(response.status).toBe(201);
    const empty = await response.json(); expect(empty.moduleIds).toEqual([]); expect(empty.members).toEqual([]);
    expect((await grant(empty.id)).status).toBe(200);
    const id = await createSession(fixture.tokens, fixture.user, { ...fixture.identity, subject: target.id }, "synthetic-nonce");
    try {
      const session = (await getActiveSession(id)).session!;
      expect(session.householdId).toBe(empty.id); expect(householdDestination(session, "/")).toBe("/");
      expect((await getAuthorizedHouseholdManifest(session.identity, empty.id)).enabledModuleIds).toEqual([]);
    } finally { removeSession(id); }
    expect((await fixture.pool.query("SELECT * FROM monura_legacy_household")).rows).toEqual([]);
  });

  it("persists independent module sets and distinguishes installed modules from global enablement", async () => {
    vi.stubEnv("MONURA_ENABLED_MODULES", "planning");
    const a = await createHousehold(fixture.identity, { name: "A", moduleIds: ["pantry", "planning"], reason: "Synthetic A" });
    const b = await createHousehold(fixture.identity, { name: "B", moduleIds: ["budget", "vehicles"], reason: "Synthetic B" });
    expect((await record(a.id)).moduleIds).toEqual(["pantry", "planning"]);
    expect((await record(b.id)).moduleIds).toEqual(["budget", "vehicles"]);
    const inventory = await list(request()).then(response => response.json());
    expect(inventory.modules).toContainEqual({ id: "vehicles", label: "Vehicles", globallyEnabled: false });
    expect(process.env.MONURA_ENABLED_MODULES).toBe("planning");
    expect((await record(fixture.b)).moduleIds).toEqual(["planning"]);
  });

  it("rechecks installed inventory and never leaves a partly created household for invalid selections", async () => {
    vi.spyOn(policy, "getInstalledModuleIds").mockReturnValue(["planning"]);
    for (const moduleIds of [["vehicles"], ["invented"], "planning", null]) {
      expect((await create(request(undefined, "POST", { name: "Not created", moduleIds, reason: "Synthetic invalid" }))).status).toBe(400);
    }
    expect((await fixture.pool.query("SELECT id FROM monura_households")).rows).toHaveLength(3);
    expect((await fixture.pool.query("SELECT * FROM monura_household_audit")).rows).toEqual([]);
  });

  it("assigns a pre-login account to A/B, removes only A and invalidates its selected session", async () => {
    expect((await grant()).status).toBe(200); expect((await grant(fixture.b)).status).toBe(200);
    const user = (await record()).members[0]; expect(user.subject).toBe(target.id);
    const id = await createSession(fixture.tokens, fixture.user, { ...fixture.identity, subject: target.id }, "synthetic-nonce");
    try {
      const { selectSessionHousehold } = await import("@/lib/server/auth");
      await selectSessionHousehold(id, fixture.a, (await getActiveSession(id)).session!.revision);
      const response = await revoke(request(undefined, "DELETE", { revision: (await record()).revision, reason: "Remove A only" }),
        { params: Promise.resolve({ householdId: fixture.a, identityId: user.identityId }) });
      expect(response.status).toBe(200); expect((await record()).members).toEqual([]);
      expect((await record(fixture.b)).members).toHaveLength(1);
      const current = (await getActiveSession(id)).session!;
      expect(current.householdId).toBeNull(); expect(current.households.map(item => item.id)).toEqual([fixture.b]);
    } finally { removeSession(id); }
    expect(provider.mock.calls.every(([url, options]) => String(url).endsWith("/token") || options?.method === "GET")).toBe(true);
    const rows = (await fixture.pool.query("SELECT is_instance_admin FROM monura_identities WHERE subject = $1", [target.id])).rows;
    expect(rows).toEqual([{ is_instance_admin: false }]);
  });

  it("rejects every management endpoint for non-admins, even with forged role/household headers", async () => {
    await fixture.pool.query("UPDATE monura_identities SET is_instance_admin = FALSE WHERE id = $1", [fixture.identityId]);
    const forged = request(undefined, "POST", { isInstanceAdmin: true }, { "X-Monura-Household": fixture.foreign });
    for (const response of [await list(request()), await create(forged), await detail(request(), context(fixture.a)),
      await rename(request(undefined, "PATCH", {}), context(fixture.a)), await assign(request(undefined, "POST", {}), context(fixture.a)),
      await revoke(request(undefined, "DELETE", {}), { params: Promise.resolve({ householdId: fixture.a, identityId: fixture.identityId }) }),
      await search(request("/api/admin/directory/users?search=test"))]) expect(response.status).toBe(403);
    expect(provider).not.toHaveBeenCalled();
    expect((await list(new NextRequest(`${origin}/api/admin/households`))).status).toBe(401);
  });

  it.each(["csrf", "origin", "type", "role"])("rejects manipulated creation (%s) before mutation", async kind => {
    const body = { name: "Forbidden", moduleIds: [], reason: "Synthetic", ...(kind === "role" ? { isInstanceAdmin: true } : {}) };
    const headers: Record<string, string> = kind === "csrf" ? { "X-Monura-CSRF": "wrong" } : kind === "origin" ? { origin: "https://attacker.invalid" } : kind === "type" ? { "content-type": "text/plain" } : {};
    expect((await create(request(undefined, "POST", body, headers))).status).toBe(kind === "type" || kind === "role" ? 400 : 403);
    expect((await fixture.pool.query("SELECT id FROM monura_households")).rows).toHaveLength(3);
  });

  it("rejects stale edits, including changed-and-restored names, without an automatic retry", async () => {
    const initial = await record();
    const changed = await renameHousehold(fixture.identity, fixture.a, { name: "Renamed", revision: initial.revision, reason: "Synthetic rename" });
    await renameHousehold(fixture.identity, fixture.a, { name: initial.name, revision: changed.revision, reason: "Synthetic restore" });
    const response = await rename(request(undefined, "PATCH", { name: "Stale", revision: initial.revision, reason: "Stale form" }), context(fixture.a));
    expect(response.status).toBe(409); expect((await record()).name).toBe(initial.name);
    expect((await detail(request(), context(randomUUID()))).status).toBe(404);
  });

  it("fails closed when directory lookup is missing/deleted/disabled and never imports a replacement", async () => {
    for (const status of [404, 403]) {
      provider.mockImplementation(async url => String(url).endsWith("/token") ? Response.json({ access_token: "synthetic-token" }) : Response.json({}, { status }));
      expect((await grant()).status).toBe(status === 404 ? 400 : 503);
    }
    provider.mockImplementation(async url => String(url).endsWith("/token") ? Response.json({ access_token: "synthetic-token" }) : Response.json({ ...target, enabled: false }));
    expect((await grant()).status).toBe(400);
    expect((await fixture.pool.query("SELECT id FROM monura_identities WHERE subject = $1", [target.id])).rows).toEqual([]);
    expect((await record()).members).toEqual([]);
  });

  it("rechecks administrator rights after the directory call and refuses revoked administration", async () => {
    provider.mockImplementation(async url => {
      if (String(url).endsWith("/token")) return Response.json({ access_token: "synthetic-token" });
      await fixture.pool.query("UPDATE monura_identities SET is_instance_admin = FALSE WHERE id = $1", [fixture.identityId]);
      return Response.json(target);
    });
    const before = await record();
    await expect(assignDirectoryMembership(fixture.identity, { householdId: fixture.a, subject: target.id, revision: before.revision, reason: "Synthetic test" })).rejects.toThrow("Forbidden");
    expect((await fixture.pool.query("SELECT id FROM monura_identities WHERE subject = $1", [target.id])).rows).toEqual([]);
  });

  it("allows explicit self-assignment, and flags it in the audit", async () => {
    provider.mockImplementation(async url => String(url).endsWith("/token") ? Response.json({ access_token: "synthetic-token" }) : Response.json({ ...target, id: fixture.identity.subject }));
    expect((await grant(fixture.a, fixture.identity.subject)).status).toBe(200);
    expect((await record()).members[0].self).toBe(true);
    const audit = (await fixture.pool.query("SELECT details FROM monura_household_audit WHERE action = 'household.membership.granted'")).rows[0];
    expect(audit.details.selfAssignment).toBe(true);
  });
});
