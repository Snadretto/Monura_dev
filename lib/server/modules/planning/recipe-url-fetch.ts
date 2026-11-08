import { lookup } from "node:dns/promises";
import { request as httpRequest, type IncomingMessage, type RequestOptions } from "node:http";
import { request as httpsRequest } from "node:https";
import { isIP } from "node:net";
import ipaddr from "ipaddr.js";
import { ValidationError } from "@/lib/server/errors";

export const RECIPE_PAGE_LIMIT = 2 * 1024 * 1024;
export const RECIPE_FETCH_TIMEOUT = 8_000;
const unsafe = () => new ValidationError("Use a public HTTP(S) recipe URL on port 80 or 443, without credentials. Internal and reserved addresses are blocked.");

export function isPublicRecipeAddress(address: string): boolean {
  if (!isIP(address)) return false;
  const parsed = ipaddr.parse(address);
  if (parsed.range() !== "unicast") return false;
  if (parsed.kind() === "ipv4") return true;
  const ipv6 = parsed as ipaddr.IPv6;
  // Global unicast only; exclude special-purpose, transition and documentation space.
  return ipv6.match(ipaddr.IPv6.parse("2000::"), 3) &&
    !["2001::/23", "2001:db8::/32", "2002::/16", "3fff::/20"].some(cidr => ipv6.match(ipaddr.parseCIDR(cidr) as [ipaddr.IPv6, number]));
}

export function recipeFetchUrl(value: unknown): URL {
  if (typeof value !== "string" || value.length > 2048) throw unsafe();
  let url: URL;
  try { url = new URL(value); } catch { throw unsafe(); }
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.port) throw unsafe();
  const hostname = url.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (!hostname || hostname.endsWith(".") || hostname === "localhost" || /\.(?:localhost|local|internal|home|test|invalid)$/.test(hostname)) throw unsafe();
  if (isIP(hostname) ? !isPublicRecipeAddress(hostname) : !hostname.includes(".")) throw unsafe();
  url.hash = "";
  if (url.href.length > 2048) throw unsafe();
  return url;
}

type Address = { address: string; family: number };
type PageResponse = { status: number; location?: string; html: string };
// Injection is confined to this transport helper for offline network/security tests.
export type RecipeFetchTransport = {
  resolve: (hostname: string) => Promise<Address[]>;
  request: (url: URL, address: Address, signal: AbortSignal) => Promise<PageResponse>;
};

function requestPage(url: URL, address: Address, signal: AbortSignal): Promise<PageResponse> {
  return new Promise((resolve, reject) => {
    const options: RequestOptions = {
      agent: false, signal, maxHeaderSize: 16_384,
      // Pin the validated answer to the actual connection; no second DNS resolution.
      lookup: (_host, _options, callback) => callback(null, address.address, address.family),
      family: address.family,
      headers: { Accept: "text/html, application/xhtml+xml", "Accept-Encoding": "identity", "User-Agent": "Monura-Recipe-Import/1.0" }
    };
    const request = (url.protocol === "https:" ? httpsRequest : httpRequest)(url, options, (response: IncomingMessage) => {
      const status = response.statusCode || 0;
      if ([301, 302, 303, 307, 308].includes(status)) {
        const location = response.headers.location;
        response.destroy(); resolve({ status, location, html: "" }); return;
      }
      if (status !== 200) { response.destroy(); reject(new ValidationError("The source could not be read publicly. Enter the recipe manually with its source link.")); return; }
      if (!/^(?:text\/html|application\/xhtml\+xml)(?:\s*;|$)/i.test(response.headers["content-type"] || "") ||
          ![undefined, "identity"].includes(response.headers["content-encoding"]) ||
          Number(response.headers["content-length"] || 0) > RECIPE_PAGE_LIMIT) {
        response.destroy(); reject(new ValidationError("The source must be an uncompressed HTML page of at most 2 MiB. Enter the recipe manually.")); return;
      }
      let size = 0;
      const chunks: Buffer[] = [];
      response.on("data", (chunk: Buffer) => {
        size += chunk.length;
        if (size > RECIPE_PAGE_LIMIT) {
          response.destroy(); reject(new ValidationError("The recipe page exceeds the 2 MiB limit."));
        } else chunks.push(chunk);
      });
      response.on("error", reject);
      response.on("end", () => resolve({ status, html: Buffer.concat(chunks).toString("utf8") }));
    });
    request.on("error", reject);
    // Do not permit upgrade/CONNECT responses to leave an unbounded open socket.
    request.on("upgrade", (_response, socket) => { socket.destroy(); reject(new ValidationError("Unsupported source response.")); });
    request.end();
  });
}

const transport: RecipeFetchTransport = {
  resolve: hostname => lookup(hostname, { all: true, verbatim: true }),
  request: requestPage
};

function abortable<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const aborted = () => reject(signal.reason);
    if (signal.aborted) { reject(signal.reason); return; }
    signal.addEventListener("abort", aborted, { once: true });
    void work.then(resolve, reject).finally(() => signal.removeEventListener("abort", aborted));
  });
}

export async function fetchRecipePage(value: unknown, cancellation?: AbortSignal, network = transport) {
  const signal = cancellation ? AbortSignal.any([cancellation, AbortSignal.timeout(RECIPE_FETCH_TIMEOUT)]) : AbortSignal.timeout(RECIPE_FETCH_TIMEOUT);
  try {
    let url = recipeFetchUrl(value);
    for (let redirects = 0; redirects <= 3; redirects++) {
      signal.throwIfAborted();
      const hostname = url.hostname.replace(/^\[|\]$/g, "");
      const addresses = isIP(hostname) ? [{ address: hostname, family: isIP(hostname) }] : await abortable(network.resolve(hostname), signal);
      signal.throwIfAborted();
      // Reject mixed answers too, rather than selecting a public answer from unsafe DNS.
      if (!addresses.length || addresses.some(row => !isPublicRecipeAddress(row.address) || isIP(row.address) !== row.family)) throw unsafe();
      const response = await abortable(network.request(url, addresses[0], signal), signal);
      if ([301, 302, 303, 307, 308].includes(response.status)) {
        if (redirects === 3 || !response.location) throw new ValidationError("The source redirects too often or has no redirect destination.");
        const next = recipeFetchUrl(new URL(response.location, url).href);
        if (url.protocol === "https:" && next.protocol !== "https:") throw unsafe();
        url = next; continue;
      }
      if (Buffer.byteLength(response.html) > RECIPE_PAGE_LIMIT) throw new ValidationError("The recipe page exceeds the 2 MiB limit.");
      return { sourceUrl: url.href, html: response.html };
    }
    throw new ValidationError("The source redirects too often.");
  } catch (error) {
    if (error instanceof ValidationError) throw error;
    throw new ValidationError(signal.aborted ? "Recipe import cancelled or timed out. Your recipes are unchanged." : "The public source is unavailable. Try again or enter the recipe manually with its source link.");
  }
}
