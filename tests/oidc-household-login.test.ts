import { createHash } from "node:crypto";
import { NextRequest } from "next/server";
import { exportJWK, generateKeyPair, SignJWT, type JWTPayload } from "jose";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { getActiveSession, handleCallback, handleLogin, removeSession, sanitizeNextPath } from "@/lib/server/auth";
import { KEYCLOAK_CLIENT_ID, KEYCLOAK_INTERNAL_URL, KEYCLOAK_REALM, KEYCLOAK_REDIRECT_URI, KEYCLOAK_URL } from "@/lib/server/config";
import { verifyIdentityToken } from "@/lib/server/oidc";
import { householdAuthFixture } from "./helpers/household-auth-fixture";

const issuer = `${KEYCLOAK_URL}/realms/${KEYCLOAK_REALM}`;
const provider = `${KEYCLOAK_INTERNAL_URL}/realms/${KEYCLOAK_REALM}/protocol/openid-connect`;
let key: Awaited<ReturnType<typeof generateKeyPair>>, jwks: { keys: object[] };
let fixture: Awaited<ReturnType<typeof householdAuthFixture>>;
let tokenClaims: JWTPayload, accessToken: string;
const sessions: string[] = [];

beforeAll(async () => {
  key = await generateKeyPair("RS256");
  jwks = { keys: [{ ...await exportJWK(key.publicKey), kid: "synthetic-key", alg: "RS256", use: "sig" }] };
});
beforeEach(async () => {
  fixture = await householdAuthFixture(2);
  tokenClaims = {}; accessToken = fixture.tokens.access_token;
  vi.stubGlobal("fetch", vi.fn(async (url: string | URL) => {
    if (String(url) === `${provider}/certs`) return Response.json(jwks);
    if (String(url) === `${provider}/token`) return Response.json({ ...fixture.tokens, access_token: accessToken, id_token: await sign(tokenClaims) });
    throw new Error("Unexpected network request; tests must never contact a real provider.");
  }));
});
afterEach(async () => {
  for (const id of sessions.splice(0)) removeSession(id);
  await fixture.close(); vi.unstubAllGlobals(); vi.useRealTimers();
});

function sign(overrides: JWTPayload = {}, signingKey = key.privateKey) {
  const now = Math.floor(Date.now() / 1000);
  return new SignJWT({ iss: issuer, sub: fixture.identity.subject, aud: KEYCLOAK_CLIENT_ID,
    iat: now, exp: now + 300, nonce: "synthetic-nonce", preferred_username: "synthetic-user", ...overrides
  }).setProtectedHeader({ alg: "RS256", kid: "synthetic-key" }).sign(signingKey);
}
async function beginLogin() {
  const login = await handleLogin(new NextRequest(`${new URL(KEYCLOAK_REDIRECT_URI).origin}/auth/login?next=%2F%23budget`));
  const url = new URL(login.headers.get("location")!);
  const state = url.searchParams.get("state")!;
  tokenClaims = { nonce: url.searchParams.get("nonce")! };
  return { login, state, request: new NextRequest(`${KEYCLOAK_REDIRECT_URI}?code=synthetic-code&state=${state}`, {
    headers: { cookie: `monura_login_state=${state}` }
  }) };
}

describe("verified OIDC identity", () => {
  it("uses configured JWKS, exact issuer/subject and a signed audience/nonce", async () => {
    const verified = await verifyIdentityToken(await sign(), accessToken, "synthetic-nonce");
    expect(verified.identity).toEqual(fixture.identity);
    expect(verified.user.username).toBe("synthetic-user");
    expect(vi.mocked(fetch).mock.calls.every(([url]) => String(url) === `${provider}/certs`)).toBe(true);
  });

  it.each([
    { iss: `${issuer}-other` }, { aud: "other-client" }, { nonce: "wrong" }, { nonce: undefined },
    { sub: undefined }, { sub: "bad subject" }, { exp: undefined }, { iat: undefined },
    { exp: 1 }, { iat: 9999999999 }, { azp: "other-client" },
    { aud: [KEYCLOAK_CLIENT_ID, "other-client"] }, { at_hash: "wrong" }
  ])("rejects invalid signed claims %j", async claims => {
    await expect(verifyIdentityToken(await sign(claims), accessToken, "synthetic-nonce")).rejects.toThrow("token validation failed");
  });

  it("rejects unsigned and incorrectly signed tokens instead of decoding them as identity", async () => {
    const valid = await sign(), parts = valid.split(".");
    const unsigned = `${Buffer.from(JSON.stringify({ alg: "none" })).toString("base64url")}.${parts[1]}.`;
    await expect(verifyIdentityToken(unsigned, accessToken, "synthetic-nonce")).rejects.toThrow("token validation failed");
    const other = await generateKeyPair("RS256");
    await expect(verifyIdentityToken(await sign({}, other.privateKey), accessToken, "synthetic-nonce")).rejects.toThrow("token validation failed");
  });

  it("checks access-token hash and authorized party when supplied", async () => {
    const at_hash = createHash("sha256").update(accessToken, "ascii").digest().subarray(0, 16).toString("base64url");
    await expect(verifyIdentityToken(await sign({ at_hash, aud: [KEYCLOAK_CLIENT_ID, "other"], azp: KEYCLOAK_CLIENT_ID }), accessToken, "synthetic-nonce"))
      .resolves.toHaveProperty("identity", fixture.identity);
  });

  it("allows an omitted refresh nonce but never a changed subject or supplied wrong nonce", async () => {
    await expect(verifyIdentityToken(await sign({ nonce: undefined }), accessToken, "synthetic-nonce", fixture.identity)).resolves.toHaveProperty("identity", fixture.identity);
    await expect(verifyIdentityToken(await sign({ sub: "different-account" }), accessToken, "synthetic-nonce", fixture.identity)).rejects.toThrow("token validation failed");
    await expect(verifyIdentityToken(await sign({ nonce: "wrong" }), accessToken, "synthetic-nonce", fixture.identity)).rejects.toThrow("token validation failed");
  });

  it.each([0, 1, 2])("runs the real callback for %s households without silently opening another workspace", async count => {
    if (count === 0) await fixture.pool.query("DELETE FROM monura_household_memberships");
    if (count === 1) await fixture.pool.query("DELETE FROM monura_household_memberships WHERE household_id = $1", [fixture.b]);
    const { request, login } = await beginLogin();
    expect(login.cookies.get("monura_login_state")).toMatchObject({ httpOnly: true, sameSite: "lax", path: "/auth" });
    const response = await handleCallback(request), id = response.cookies.get("monura_session")?.value;
    expect(id).toBeTruthy(); sessions.push(id!);
    const session = (await getActiveSession(id)).session!;
    expect(session.households).toHaveLength(count);
    expect(session.householdId).toBe(count === 1 ? fixture.a : null);
    expect(new URL(response.headers.get("location")!).pathname).toBe(count === 1 ? "/" : "/households");
    expect(response.cookies.get("monura_login_state")?.value).toBe("");
    const replay = await handleCallback(request);
    expect(replay.cookies.get("monura_session")).toBeUndefined();
  });

  it("requires browser-bound, single-use login state and rejects expired state", async () => {
    const { state, request } = await beginLogin();
    const unbound = await handleCallback(new NextRequest(`${KEYCLOAK_REDIRECT_URI}?code=code&state=${state}`));
    expect(unbound.cookies.get("monura_session")).toBeUndefined();
    expect(vi.mocked(fetch).mock.calls).toHaveLength(0);
    vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(Date.now() + 601000);
    const expired = await handleCallback(request);
    expect(expired.headers.get("location")).toContain("invalid_or_expired_login_state");
    expect(vi.mocked(fetch).mock.calls).toHaveLength(0);
  });

  it("does not issue a session when the callback token is for a different nonce", async () => {
    const { request } = await beginLogin(); tokenClaims.nonce = "not-this-browser-login";
    const response = await handleCallback(request);
    expect(response.cookies.get("monura_session")).toBeUndefined();
    expect(response.headers.get("location")).toContain("authentication_failed");
  });

  it("invalidates the session when a refresh token response changes the signed identity", async () => {
    const id = await fixture.login({ expires_in: 1 });
    tokenClaims = { sub: "not-the-original-account" };
    expect((await getActiveSession(id)).session).toBeNull();
    expect((await getActiveSession(id)).session).toBeNull();
  });

  it("rejects redirect normalization tricks on both client and server", () => {
    for (const value of ["//evil.invalid", "/\\evil.invalid", "/\t/evil.invalid", "/a/../auth/logout", "/login", "https://evil.invalid"]) {
      expect(sanitizeNextPath(value)).toBe("/");
    }
    expect(sanitizeNextPath("/#budget")).toBe("/#budget");
  });
});
