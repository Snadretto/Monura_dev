import { afterEach, describe, expect, it, vi } from "vitest";

import { ApiRequestError, createHouseholdApiClient, requestJson } from "@/lib/client/api-client";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("household-bound client", () => {
  it("keeps old forms bound to their rendered revision instead of a new global selection", async () => {
    const fetchMock = vi.fn().mockImplementation(async () => Response.json({ ok: true }));
    vi.stubGlobal("fetch", fetchMock);
    const context = { contextRevision: "revision-a", csrfToken: "csrf-a" };
    const oldForm = createHouseholdApiClient(context);
    context.contextRevision = "revision-b";
    context.csrfToken = "csrf-b";
    const newForm = createHouseholdApiClient(context);
    await oldForm("/api/items", { method: "POST", body: "{}", headers: { "X-Monura-Context": "forged" } });
    await newForm("/api/items");
    const oldHeaders = new Headers(fetchMock.mock.calls[0][1].headers);
    const newHeaders = new Headers(fetchMock.mock.calls[1][1].headers);
    expect(oldHeaders.get("X-Monura-Context")).toBe("revision-a");
    expect(oldHeaders.get("X-Monura-CSRF")).toBe("csrf-a");
    expect(newHeaders.get("X-Monura-Context")).toBe("revision-b");
    expect(newHeaders.has("X-Monura-CSRF")).toBe(false);
    expect(fetchMock.mock.calls[0][1].credentials).toBe("same-origin");
    expect(fetchMock.mock.calls[0][1].redirect).toBe("error");
    expect(() => oldForm("https://attacker.invalid/api/items")).toThrow("local API");
    expect(() => oldForm("//attacker.invalid/api/items")).toThrow("local API");
  });

  it("does not fetch a new revision or retry a rejected stale write", async () => {
    const fetchMock = vi.fn(async () => Response.json({ error: "Household context changed." }, { status: 409 }));
    vi.stubGlobal("fetch", fetchMock);
    const oldForm = createHouseholdApiClient({ contextRevision: "old", csrfToken: "old-csrf" });
    await expect(oldForm("/api/items", { method: "POST", body: "{}" })).rejects.toMatchObject({ status: 409 });
    expect(fetchMock).toHaveBeenCalledOnce();
  });
});

describe("requestJson", () => {
  it("uses no-store without adding a content type to bodyless requests", async () => {
    const fetchMock = vi.fn().mockImplementation(() =>
      Promise.resolve(new Response(JSON.stringify({ ok: true }), {
        headers: { "Content-Type": "application/json" }
      }))
    );
    vi.stubGlobal("fetch", fetchMock);

    await expect(
      requestJson<{ ok: boolean }>("/api/example", {
        headers: { "X-Request-Id": "request-1" },
        cache: "force-cache"
      })
    ).resolves.toEqual({ ok: true });

    const [, requestOptions] = fetchMock.mock.calls[0] as [string, RequestInit];
    const headers = new Headers(requestOptions.headers);
    expect(requestOptions.cache).toBe("no-store");
    expect(headers.get("X-Request-Id")).toBe("request-1");
    expect(headers.has("Content-Type")).toBe(false);
  });

  it("adds JSON content type to string bodies but preserves explicit and multipart types", async () => {
    const fetchMock = vi.fn().mockImplementation(() =>
      Promise.resolve(
        new Response(JSON.stringify({ ok: true }), {
          headers: { "Content-Type": "application/json" }
        })
      )
    );
    vi.stubGlobal("fetch", fetchMock);

    await requestJson("/api/json", { method: "POST", body: JSON.stringify({ value: 1 }) });
    await requestJson("/api/text", {
      method: "POST",
      body: "plain text",
      headers: { "content-type": "text/plain" }
    });
    await requestJson("/api/form", { method: "POST", body: new FormData() });

    expect(new Headers(fetchMock.mock.calls[0]![1].headers).get("Content-Type")).toBe(
      "application/json"
    );
    expect(new Headers(fetchMock.mock.calls[1]![1].headers).get("Content-Type")).toBe(
      "text/plain"
    );
    expect(new Headers(fetchMock.mock.calls[2]![1].headers).has("Content-Type")).toBe(false);
  });

  it("throws the HTTP status and server error message", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ error: "The item is invalid." }), {
          status: 422,
          statusText: "Unprocessable Content",
          headers: { "Content-Type": "application/json" }
        })
      )
    );

    const error = await requestJson("/api/example").catch((caught) => caught);
    expect(error).toBeInstanceOf(ApiRequestError);
    expect(error).toMatchObject({
      status: 422,
      message: "The item is invalid.",
      payload: { error: "The item is invalid." }
    });
  });

  it("redirects 401 responses to login with the complete current browser path", async () => {
    const assign = vi.fn();
    vi.stubGlobal("window", {
      location: {
        pathname: "/workspace",
        search: "?view=compact",
        hash: "#planning",
        assign
      }
    });
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ error: "Authentication required." }), {
          status: 401,
          headers: { "Content-Type": "application/json" }
        })
      )
    );

    const error = await requestJson("/api/session").catch((caught) => caught);
    expect(assign).toHaveBeenCalledWith(
      "/login?next=%2Fworkspace%3Fview%3Dcompact%23planning"
    );
    expect(error).toMatchObject({
      name: "ApiRequestError",
      status: 401,
      message: "Authentication required."
    });
  });

  it("handles 401 and malformed or empty responses without a browser window", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response("not-json", {
          status: 401,
          headers: { "Content-Type": "text/plain" }
        })
      )
      .mockResolvedValueOnce(
        new Response("not-json", {
          status: 200,
          headers: { "Content-Type": "text/plain" }
        })
      )
      .mockResolvedValueOnce(new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", fetchMock);

    await expect(requestJson("/api/session")).rejects.toMatchObject({
      status: 401,
      message: "The server returned an invalid JSON error response."
    });
    await expect(requestJson("/api/malformed")).rejects.toMatchObject({
      status: 200,
      message: "The server returned an invalid JSON response."
    });
    await expect(requestJson<null>("/api/empty")).resolves.toBeNull();
  });
});
