import { randomUUID } from "node:crypto";

import { afterEach, expect, it, vi } from "vitest";
import { householdAuthFixture } from "./helpers/household-auth-fixture";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

it("loses process-local production sessions after restart and does not reuse development state", async () => {
  vi.stubEnv("NODE_ENV", "production");
  vi.resetModules();
  const previousProcess = await import("@/lib/server/auth");
  const fixture = await householdAuthFixture();
  const id = await fixture.login();
  try {
    expect((await previousProcess.getActiveSession(id)).session?.householdId).toBe(fixture.a);
    vi.resetModules();
    const restartedProcess = await import("@/lib/server/auth");
    expect((await restartedProcess.getActiveSession(id)).session).toBeNull();
    expect(() => restartedProcess.captureHouseholdSession(id, "old-revision")).toThrow("Authentication required");
  } finally { previousProcess.removeSession(id); await fixture.close(); }
});

it("keeps login state and sessions when development routes reload", async () => {
  vi.stubEnv("NODE_ENV", "development");
  vi.resetModules();
  const loginRoute = await import("@/lib/server/auth");
  const state = randomUUID();
  loginRoute.storePendingAuth(state, "test-pkce-verifier", "/#budget");

  vi.resetModules();
  const callbackRoute = await import("@/lib/server/auth");
  expect(callbackRoute.popPendingAuth(state)).toMatchObject({
    codeVerifier: "test-pkce-verifier",
    nextPath: "/#budget"
  });
  expect(loginRoute.popPendingAuth(state)).toBeNull();

  const user = { username: "test-user", displayName: "Test User", email: "test@example.com" };
  const fixture = await householdAuthFixture();
  const sessionId = await callbackRoute.createSession(fixture.tokens, user, fixture.identity, "synthetic-nonce");
  try {
    vi.resetModules();
    const sessionRoute = await import("@/lib/server/auth");
    (await import("@/lib/server/db")).setDatabasePoolForTesting(fixture.pool);
    expect((await sessionRoute.getActiveSession(sessionId)).session?.user).toEqual(user);

    sessionRoute.removeSession(sessionId);
    expect((await callbackRoute.getActiveSession(sessionId)).session).toBeNull();
  } finally {
    callbackRoute.removeSession(sessionId);
    await fixture.close();
  }
});
