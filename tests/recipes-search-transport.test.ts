import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { afterEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ lookup: vi.fn(), request: vi.fn() }));
vi.mock("node:dns/promises", () => ({ lookup: mocks.lookup }));
vi.mock("node:https", () => ({ request: mocks.request }));
import { fetchBettyBossiSearch, RECIPE_SEARCH_BYTE_LIMIT } from "@/lib/server/recipe-sources/brave-search";
import { isBettyBossiRecipeUrl } from "@/lib/recipe-search";

const url = "https://www.bettybossi.ch/de/rezepte/rezept/synthetischer-braten-12345678/";
function response(payload: unknown = { type: "search", web: { results: [{ title: "Synthetic roast", url }] } }, statusCode = 200, headers: Record<string, string> = {}, chunks?: Buffer[]) {
  let sent = "", pinned: unknown;
  mocks.lookup.mockResolvedValue([{ address: "93.184.215.14", family: 4 }]);
  mocks.request.mockImplementation((_url, options, callback) => {
    const request = new EventEmitter();
    Object.assign(request, { end(body: string) {
      sent = body;
      options.lookup("api.search.brave.com", {}, (...args: unknown[]) => { pinned = args; });
      const incoming = Object.assign(new PassThrough(), { headers: { "content-type": "application/json", ...headers }, statusCode });
      callback(incoming);
      if (!incoming.destroyed) { for (const chunk of chunks || [Buffer.from(JSON.stringify(payload))]) incoming.write(chunk); incoming.end(); }
    } });
    return request;
  });
  return { body: () => JSON.parse(sent), pinned: () => pinned };
}
afterEach(() => { vi.resetAllMocks(); vi.restoreAllMocks(); });

describe("official search transport with synthetic responses", () => {
  it("pins public DNS, calls only the fixed API and sends query/locale rather than household data", async () => {
    const r = response();
    expect(await fetchBettyBossiSearch("Schweinebraten", "synthetic-key")).toEqual([{ title: "Synthetic roast", url }]);
    const [endpoint, options] = mocks.request.mock.calls[0];
    expect(endpoint.href).toBe("https://api.search.brave.com/res/v1/web/search");
    expect(options).toMatchObject({ method: "POST", agent: false, family: 4, maxHeaderSize: 16384 });
    expect(r.pinned()).toEqual([null, "93.184.215.14", 4]);
    expect(options.rejectUnauthorized).not.toBe(false);
    expect(options.headers).toEqual({ Accept: "application/json", "Accept-Encoding": "identity", "Content-Type": "application/json",
      "Content-Length": Buffer.byteLength(JSON.stringify(r.body())), "X-Subscription-Token": "synthetic-key", "User-Agent": "Monura-Recipe-Search/1.0" });
    expect(r.body()).toEqual({ q: "Schweinebraten site:www.bettybossi.ch", country: "CH", search_lang: "de", ui_lang: "de-CH",
      count: 20, result_filter: "web", text_decorations: false, extra_snippets: false, spellcheck: false });
  });
  it("discards foreign, duplicate, tracking, non-recipe and malformed results while preserving ranking", async () => {
    response({ type: "search", web: { results: [null, { title: "Other source", url: "https://migusto.migros.ch/de/rezepte/roast" },
      { title: "Login", url: "https://www.bettybossi.ch/de/account/login" }, { title: "Tracking", url: url + "?token=private" },
      { title: "", url }, { title: "Synthetic roast", url, description: "Must not leave adapter", image: "https://example.invalid/image" },
      { title: "Duplicate", url }, { title: "x".repeat(301), url: url.replace("12345678", "12345679") }] } });
    expect(await fetchBettyBossiSearch("Braten", "key")).toEqual([{ title: "Synthetic roast", url }]);
  });
  it.each([301, 302, 307, 401, 403, 500])("does not follow redirects or expose upstream details on HTTP %i", async status => {
    response({ key: "secret", message: "private diagnostic" }, status, { location: "https://evil.example/" });
    await expect(fetchBettyBossiSearch("Braten", "secret")).rejects.toThrow("temporarily unavailable");
    expect(mocks.request).toHaveBeenCalledTimes(1);
  });
  it("returns a bounded retry delay on rate limits", async () => {
    response({}, 429, { "retry-after": "900000" });
    await expect(fetchBettyBossiSearch("Braten", "key")).rejects.toMatchObject({ kind: "rate_limited", retryAfterMs: 3_600_000 });
  });
  it.each<Record<string, string>>([{ "content-type": "text/html" }, { "content-encoding": "gzip" }, { "content-length": String(RECIPE_SEARCH_BYTE_LIMIT + 1) }])("bounds response headers %j", async headers => {
    response({}, 200, headers); await expect(fetchBettyBossiSearch("Braten", "key")).rejects.toThrow("unavailable");
  });
  it("bounds the streamed body without Content-Length and rejects invalid JSON", async () => {
    response({}, 200, {}, [Buffer.alloc(RECIPE_SEARCH_BYTE_LIMIT), Buffer.from("x")]);
    await expect(fetchBettyBossiSearch("Braten", "key")).rejects.toThrow("unavailable");
    response({}, 200, {}, [Buffer.from("not JSON")]);
    await expect(fetchBettyBossiSearch("Braten", "key")).rejects.toThrow("unavailable");
  });
  it.each([{}, null, [], { type: "error" }, { type: "search", web: null }, { type: "search", web: { results: {} } }])("rejects malformed provider envelopes %j", async payload => {
    response(payload); await expect(fetchBettyBossiSearch("Braten", "key")).rejects.toThrow("unavailable");
  });
  it("accepts a valid empty envelope", async () => {
    response({ type: "search" }); expect(await fetchBettyBossiSearch("Braten", "key")).toEqual([]);
  });
  it.each([[], [{ address: "127.0.0.1", family: 4 }], [{ address: "93.184.215.14", family: 6 }],
    [{ address: "93.184.215.14", family: 4 }, { address: "10.0.0.1", family: 4 }]].map(addresses => ({ addresses })))("rejects unsafe DNS answers $addresses before sending the key", async ({ addresses }) => {
    mocks.lookup.mockResolvedValue(addresses);
    await expect(fetchBettyBossiSearch("Braten", "key")).rejects.toThrow("unavailable");
    expect(mocks.request).not.toHaveBeenCalled();
  });
  it("cancels stalled DNS and cannot connect after its late result", async () => {
    let finish!: (value: unknown) => void;
    mocks.lookup.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
    const controller = new AbortController();
    const promise = fetchBettyBossiSearch("Braten", "key", controller.signal);
    controller.abort(new Error("synthetic cancellation"));
    await expect(promise).rejects.toThrow("synthetic cancellation");
    finish([{ address: "93.184.215.14", family: 4 }]); await Promise.resolve();
    expect(mocks.request).not.toHaveBeenCalled();
  });
  it("uses the shared deadline before resolving or opening a socket", async () => {
    vi.spyOn(AbortSignal, "timeout").mockReturnValue(AbortSignal.abort());
    await expect(fetchBettyBossiSearch("Braten", "key")).rejects.toThrow("unavailable");
    expect(mocks.lookup).not.toHaveBeenCalled(); expect(mocks.request).not.toHaveBeenCalled();
  });
});

it.each(["http://www.bettybossi.ch/de/rezepte/rezept/roast-123/", "https://www.bettybossi.ch.evil.example/de/rezepte/rezept/roast-123/",
  "https://user:pass@www.bettybossi.ch/de/rezepte/rezept/roast-123/", "https://www.bettybossi.ch:444/de/rezepte/rezept/roast-123/",
  "https://www.bettybossi.ch/de/suche/?q=Braten", "https://www.bettybossi.ch/de/rezepte/rezept/roast%2f-123/", "javascript:alert(1)"])("rejects a non-canonical recipe destination %s", value => expect(isBettyBossiRecipeUrl(value)).toBe(false));
