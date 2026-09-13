import { randomUUID } from "node:crypto";

import { afterEach, expect, it, vi } from "vitest";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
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
  const sessionId = callbackRoute.createSession({ expires_in: 300 }, user);
  try {
    vi.resetModules();
    const sessionRoute = await import("@/lib/server/auth");
    expect((await sessionRoute.getActiveSession(sessionId)).session?.user).toEqual(user);

    sessionRoute.removeSession(sessionId);
    expect((await callbackRoute.getActiveSession(sessionId)).session).toBeNull();
  } finally {
    callbackRoute.removeSession(sessionId);
  }
});
