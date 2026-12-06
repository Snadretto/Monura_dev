import { lookup } from "node:dns/promises";
import { request as httpsRequest, type RequestOptions } from "node:https";
import { isIP } from "node:net";
import { isBettyBossiRecipeUrl, type RecipeSearchResult } from "@/lib/recipe-search";
import { isPublicRecipeAddress } from "./fetch";

export const RECIPE_SEARCH_BYTE_LIMIT = 256 * 1024;
export const RECIPE_SEARCH_TIMEOUT = 8_000;
const endpoint = new URL("https://api.search.brave.com/res/v1/web/search");

export class RecipeSearchProviderError extends Error {
  constructor(readonly kind: "error" | "rate_limited" = "error", readonly retryAfterMs = 60_000) {
    super("The recipe search service is temporarily unavailable.");
  }
}

function abortable<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason);
    if (signal.aborted) { reject(signal.reason); return; }
    signal.addEventListener("abort", abort, { once: true });
    void work.then(resolve, reject).finally(() => signal.removeEventListener("abort", abort));
  });
}

// Only the official fixed API receives the key. No redirects, proxy, browser
// headers or user-provided destination; DNS and response streaming are bounded.
export async function fetchBettyBossiSearch(query: string, apiKey: string, cancellation?: AbortSignal): Promise<RecipeSearchResult[]> {
  const signal = AbortSignal.any([AbortSignal.timeout(RECIPE_SEARCH_TIMEOUT), ...(cancellation ? [cancellation] : [])]);
  try {
    signal.throwIfAborted();
    const addresses = await abortable(lookup(endpoint.hostname, { all: true, verbatim: true }), signal);
    signal.throwIfAborted();
    if (!addresses.length || addresses.some(row => !isPublicRecipeAddress(row.address) || isIP(row.address) !== row.family)) throw new RecipeSearchProviderError();
    const address = addresses[0];
    const body = JSON.stringify({ q: `${query} site:www.bettybossi.ch`,
      country: "CH", search_lang: "de", ui_lang: "de-CH", count: 20, result_filter: "web",
      text_decorations: false, extra_snippets: false, spellcheck: false });
    const raw = await abortable(new Promise<string>((resolve, reject) => {
      const options: RequestOptions = {
        method: "POST", agent: false, signal, maxHeaderSize: 16_384, family: address.family,
        lookup: (_hostname, _options, callback) => callback(null, address.address, address.family),
        headers: { Accept: "application/json", "Accept-Encoding": "identity", "Content-Type": "application/json",
          "Content-Length": Buffer.byteLength(body), "X-Subscription-Token": apiKey, "User-Agent": "Monura-Recipe-Search/1.0" }
      };
      const request = httpsRequest(endpoint, options, response => {
        response.on("error", reject);
        if (response.statusCode === 429) {
          const seconds = Number(response.headers["retry-after"]);
          response.destroy();
          reject(new RecipeSearchProviderError("rate_limited", Number.isFinite(seconds) && seconds > 0 ? Math.min(seconds, 3600) * 1000 : 60_000)); return;
        }
        if (response.statusCode !== 200 || !/^application\/json(?:\s*;|$)/i.test(response.headers["content-type"] || "") ||
            ![undefined, "identity"].includes(response.headers["content-encoding"]) ||
            Number(response.headers["content-length"] || 0) > RECIPE_SEARCH_BYTE_LIMIT) {
          response.destroy(); reject(new RecipeSearchProviderError()); return;
        }
        let bytes = 0;
        const chunks: Buffer[] = [];
        response.on("data", (chunk: Buffer) => {
          bytes += chunk.length;
          if (bytes > RECIPE_SEARCH_BYTE_LIMIT) { response.destroy(); reject(new RecipeSearchProviderError()); }
          else chunks.push(chunk);
        });
        response.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
      });
      request.on("error", reject);
      request.on("upgrade", (_response, socket) => { socket.destroy(); reject(new RecipeSearchProviderError()); });
      request.end(body);
    }), signal);
    signal.throwIfAborted();
    const payload: unknown = JSON.parse(raw);
    if (!payload || typeof payload !== "object" || (payload as { type?: unknown }).type !== "search") throw new RecipeSearchProviderError();
    const web = (payload as { web?: { results?: unknown } }).web;
    // A valid empty result set can omit the web object.
    if (web === undefined) return [];
    if (!web || !Array.isArray(web.results) || web.results.length > 100) throw new RecipeSearchProviderError();
    const seen = new Set<string>();
    const results: RecipeSearchResult[] = [];
    for (const value of web.results) {
      if (!value || typeof value !== "object") continue;
      const row = value as { title?: unknown; url?: unknown };
      if (typeof row.title !== "string" || !row.title.trim() || row.title.length > 300 ||
          /[\u0000-\u001f\u007f]/.test(row.title) || !isBettyBossiRecipeUrl(row.url) || seen.has(row.url)) continue;
      seen.add(row.url);
      results.push({ title: row.title, url: row.url });
      if (results.length === 20) break;
    }
    return results;
  } catch (error) {
    if (cancellation?.aborted) throw cancellation.reason;
    // Never expose provider response bodies, URLs with queries, or secret headers.
    throw error instanceof RecipeSearchProviderError ? error : new RecipeSearchProviderError();
  }
}
