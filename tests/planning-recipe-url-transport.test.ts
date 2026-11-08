import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { afterEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ lookup: vi.fn(), request: vi.fn() }));
vi.mock("node:dns/promises", () => ({ lookup: mocks.lookup }));
vi.mock("node:https", () => ({ request: mocks.request }));
vi.mock("node:http", () => ({ request: mocks.request }));
import { fetchRecipePage, RECIPE_PAGE_LIMIT } from "@/lib/server/modules/planning/recipe-url-fetch";

function response(headers: Record<string, string> = {}, chunks = [Buffer.from("<html>recipe</html>")], statusCode = 200) {
  let pinned: unknown;
  mocks.lookup.mockResolvedValue([{ address: "93.184.215.14", family: 4 }]);
  mocks.request.mockImplementation((_url, options, callback) => {
    const request = new EventEmitter();
    Object.assign(request, { end() {
      options.lookup("example.org", {}, (...args: unknown[]) => { pinned = args; });
      const incoming = Object.assign(new PassThrough(), { headers: { "content-type": "text/html; charset=utf-8", ...headers }, statusCode });
      callback(incoming);
      if (!incoming.destroyed) { for (const chunk of chunks) incoming.write(chunk); incoming.end(); }
    } });
    return request;
  });
  return { pinned: () => pinned };
}
afterEach(() => vi.resetAllMocks());
describe("recipe HTTP transport without live connections", () => {
  it("connects through the pinned lookup, retains the source hostname for TLS and sends only fixed public headers", async () => {
    const result = response();
    expect(await fetchRecipePage("https://example.org/recipe")).toEqual({ sourceUrl: "https://example.org/recipe", html: "<html>recipe</html>" });
    expect(result.pinned()).toEqual([null, "93.184.215.14", 4]);
    const [url, options] = mocks.request.mock.calls[0];
    expect(url.hostname).toBe("example.org"); expect(options.agent).toBe(false); expect(options.family).toBe(4);
    expect(options.headers).toEqual({ Accept: "text/html, application/xhtml+xml", "Accept-Encoding": "identity", "User-Agent": "Monura-Recipe-Import/1.0" });
    expect(mocks.lookup).toHaveBeenCalledTimes(1);
  });
  it.each<Record<string, string>>([{ "content-type": "application/json" }, { "content-encoding": "gzip" }, { "content-length": String(RECIPE_PAGE_LIMIT + 1) }])("rejects unsuitable response headers %j", async headers => {
    response(headers); await expect(fetchRecipePage("https://example.org/recipe")).rejects.toThrow("uncompressed HTML");
  });
  it("enforces the byte limit on streamed chunks even without Content-Length", async () => {
    response({}, [Buffer.alloc(RECIPE_PAGE_LIMIT), Buffer.from("x")]);
    await expect(fetchRecipePage("https://example.org/recipe")).rejects.toThrow("2 MiB");
  });
  it("does not parse login, forbidden and server-error responses", async () => {
    for (const status of [401, 403, 500]) { response({}, [], status); await expect(fetchRecipePage("https://example.org/recipe")).rejects.toThrow("publicly"); }
  });
});
