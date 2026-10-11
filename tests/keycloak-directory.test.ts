import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { directoryConfigured, resolveDirectoryUser, searchDirectoryUsers } from "@/lib/server/core/keycloak-directory";
import { DirectoryUnavailableError } from "@/lib/server/errors";
import { handleRouteError } from "@/lib/server/http";
import { KEYCLOAK_INTERNAL_URL, KEYCLOAK_REALM } from "@/lib/server/config";

const user = { id: "synthetic-exact-id", username: "synthetic", firstName: "Test", lastName: "User", email: "synthetic@example.invalid", enabled: true };
const fetchMock = vi.fn<typeof fetch>();
beforeEach(() => {
  vi.stubEnv("MONURA_KEYCLOAK_DIRECTORY_CLIENT_ID", "synthetic-read-only-client");
  vi.stubEnv("MONURA_KEYCLOAK_DIRECTORY_CLIENT_SECRET", "synthetic-secret-not-a-real-credential");
  fetchMock.mockReset(); vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });
function provider(body: unknown) {
  fetchMock.mockResolvedValueOnce(Response.json({ access_token: "synthetic-service-token" }));
  fetchMock.mockResolvedValueOnce(Response.json(body));
}

describe("read-only Keycloak directory", () => {
  it("uses only configured server endpoints, bounded search and a minimal projection", async () => {
    provider([{ ...user, credentials: [{ value: "must-not-escape" }], attributes: { private: "hidden" }, realmRoles: ["admin"] }]);
    const result = await searchDirectoryUsers("sy");
    expect(result).toEqual({ users: [{ subject: user.id, username: user.username, displayName: "Test User", email: user.email, enabled: true }], next: null });
    const [tokenUrl, tokenRequest] = fetchMock.mock.calls[0];
    expect(tokenUrl).toBe(`${KEYCLOAK_INTERNAL_URL}/realms/${encodeURIComponent(KEYCLOAK_REALM)}/protocol/openid-connect/token`);
    expect(new URLSearchParams(tokenRequest?.body as string).get("grant_type")).toBe("client_credentials");
    const [searchUrl, request] = fetchMock.mock.calls[1];
    expect(String(searchUrl)).toContain(`/admin/realms/${encodeURIComponent(KEYCLOAK_REALM)}/users?`);
    expect(new URL(String(searchUrl)).searchParams.get("max")).toBe("21");
    expect(new URL(String(searchUrl)).searchParams.get("briefRepresentation")).toBe("true");
    expect(request).toMatchObject({ method: "GET", redirect: "error", cache: "no-store" });
    expect(request?.signal).toBeInstanceOf(AbortSignal);
    expect(JSON.stringify(result)).not.toMatch(/must-not-escape|hidden|realmRoles|service-token|secret/);
  });

  it("paginates 20 results without importing users or unbounded responses", async () => {
    provider(Array.from({ length: 21 }, (_, i) => ({ ...user, id: `synthetic-${i}` })));
    const result = await searchDirectoryUsers("sy", 20);
    expect(result.users).toHaveLength(20); expect(result.next).toBe(40);
    expect(new URL(String(fetchMock.mock.calls[1][0])).searchParams.get("first")).toBe("20");
  });

  it.each(["", ".", "..", "a/b", "a\\b", "a\n", " ", "x".repeat(256)])("rejects invalid exact subject %s before I/O", async subject => {
    await expect(resolveDirectoryUser(subject)).rejects.toThrow("exact Keycloak user ID");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("resolves the exact subject, not a reused display name", async () => {
    provider(user); expect((await resolveDirectoryUser(user.id)).subject).toBe(user.id);
    expect(String(fetchMock.mock.calls[1][0]).endsWith(`/users/${user.id}`)).toBe(true);
    provider({ ...user, id: "different-subject" });
    await expect(resolveDirectoryUser(user.id)).rejects.toBeInstanceOf(DirectoryUnavailableError);
  });

  it("rejects deleted or disabled targets without leaking provider errors", async () => {
    fetchMock.mockResolvedValueOnce(Response.json({ access_token: "synthetic-service-token" }));
    fetchMock.mockResolvedValueOnce(Response.json({ private: "hidden-provider-details" }, { status: 404 }));
    await expect(resolveDirectoryUser(user.id)).rejects.toThrow("no longer exists");
    provider({ ...user, enabled: false }); await expect(resolveDirectoryUser(user.id)).rejects.toThrow("disabled");
  });

  it.each([401, 403, 500])("sanitizes provider status %s into a private 503", async status => {
    fetchMock.mockResolvedValueOnce(Response.json({ error: "synthetic-secret-not-a-real-credential" }, { status }));
    const error = await searchDirectoryUsers("sy").catch(error => error);
    const response = handleRouteError(error);
    expect(response.status).toBe(503); expect(response.headers.get("cache-control")).toContain("no-store");
    expect(await response.text()).not.toContain("synthetic-secret");
  });

  it("fails closed on absent config, bad bodies, oversized responses and network errors", async () => {
    vi.stubEnv("MONURA_KEYCLOAK_DIRECTORY_CLIENT_SECRET", ""); expect(directoryConfigured()).toBe(false);
    await expect(searchDirectoryUsers("sy")).rejects.toBeInstanceOf(DirectoryUnavailableError);
    expect(fetchMock).not.toHaveBeenCalled();
    vi.stubEnv("MONURA_KEYCLOAK_DIRECTORY_CLIENT_SECRET", "synthetic-secret");
    provider([{ id: "x", username: "x" }]); await expect(searchDirectoryUsers("sy")).rejects.toBeInstanceOf(DirectoryUnavailableError);
    fetchMock.mockResolvedValueOnce(new Response("x".repeat(1024 * 1024 + 1)));
    await expect(searchDirectoryUsers("sy")).rejects.toBeInstanceOf(DirectoryUnavailableError);
    fetchMock.mockRejectedValueOnce(new Error("private network details"));
    await expect(searchDirectoryUsers("sy")).rejects.toThrow("directory is unavailable");
  });
});
