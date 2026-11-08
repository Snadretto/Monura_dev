import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchRecipePage, isPublicRecipeAddress, recipeFetchUrl, RECIPE_FETCH_TIMEOUT, RECIPE_PAGE_LIMIT, type RecipeFetchTransport } from "@/lib/server/modules/planning/recipe-url-fetch";

const publicAddress = { address: "93.184.215.14", family: 4 };
function network(): RecipeFetchTransport {
  return { resolve: vi.fn(async () => [publicAddress]), request: vi.fn(async () => ({ status: 200, html: "<html>synthetic</html>" })) };
}
afterEach(() => vi.useRealTimers());

describe("public recipe URL security", () => {
  it.each(["127.0.0.1", "127.255.255.255", "0.0.0.0", "10.0.0.1", "172.16.1.1", "192.168.1.1", "169.254.169.254", "100.64.1.1", "192.0.0.1", "192.0.2.5", "198.18.0.1", "198.51.100.5", "203.0.113.5", "224.0.0.1", "240.0.0.1", "255.255.255.255", "::", "::1", "::ffff:127.0.0.1", "::ffff:93.184.215.14", "fe80::1", "fc00::1", "ff02::1", "64:ff9b::7f00:1", "2001:db8::1", "2001::1", "2002:7f00:1::", "3fff::1", "4000::1"])("rejects nonpublic IPv4/IPv6 %s", address => {
    expect(isPublicRecipeAddress(address)).toBe(false);
  });
  it.each(["93.184.215.14", "8.8.8.8", "2606:4700:4700::1111", "2001:4860:4860::8888"])("permits global unicast %s", address => expect(isPublicRecipeAddress(address)).toBe(true));
  it.each(["file:///etc/passwd", "ftp://example.org/r", "https://user:secret@example.org/r", "http://127.1/r", "http://2130706433/", "http://0x7f000001/", "http://[::1]/", "http://[::ffff:7f00:1]/", "http://localhost/", "http://foo.localhost/", "http://keycloak/", "https://example.org:8000/", "https://example.org./", "https://example.internal/", "https://example.org/" + "x".repeat(2048)])("rejects unsafe URL forms %s", url => expect(() => recipeFetchUrl(url)).toThrow("public HTTP(S)"));
  it("normalizes URLs and removes fragments without altering HTTPS host identity", () => {
    expect(recipeFetchUrl("https://EXAMPLE.org:443/r#recipe").href).toBe("https://example.org/r");
  });
  it("pins a validated DNS answer and never forwards an application cookie or credentials", async () => {
    const n = network();
    expect(await fetchRecipePage("https://example.org/r", undefined, n)).toMatchObject({ sourceUrl: "https://example.org/r" });
    expect(n.resolve).toHaveBeenCalledExactlyOnceWith("example.org");
    expect(n.request).toHaveBeenCalledWith(new URL("https://example.org/r"), publicAddress, expect.any(AbortSignal));
  });
  it("rejects private, empty and mixed DNS answers before opening a connection", async () => {
    for (const addresses of [[], [{ address: "10.0.0.1", family: 4 }], [publicAddress, { address: "::1", family: 6 }], [{ address: "8.8.8.8", family: 6 }]]) {
      const n = network(); n.resolve = vi.fn(async () => addresses);
      await expect(fetchRecipePage("https://example.org/r", undefined, n)).rejects.toThrow("blocked");
      expect(n.request).not.toHaveBeenCalled();
    }
  });
  it("validates every redirect and rejects internal targets, unsafe DNS and HTTPS downgrades", async () => {
    for (const location of ["http://169.254.169.254/meta", "https://[::1]/", "http://example.org/", "https://private.example.org/"]) {
      const n = network(); n.request = vi.fn(async () => ({ status: 302, location, html: "" }));
      n.resolve = vi.fn(async host => host === "private.example.org" ? [{ address: "192.168.0.1", family: 4 }] : [publicAddress]);
      await expect(fetchRecipePage("https://example.org/r", undefined, n)).rejects.toThrow("blocked");
      expect(n.request).toHaveBeenCalledTimes(1);
    }
  });
  it("handles relative public redirects, rechecks DNS and bounds redirect loops", async () => {
    const n = network(); n.request = vi.fn().mockResolvedValueOnce({ status: 301, location: "/new", html: "" }).mockResolvedValueOnce({ status: 200, html: "recipe" });
    expect(await fetchRecipePage("https://example.org/r", undefined, n)).toEqual({ sourceUrl: "https://example.org/new", html: "recipe" });
    expect(n.resolve).toHaveBeenCalledTimes(2);
    n.request = vi.fn(async () => ({ status: 302, location: "/loop", html: "" }));
    await expect(fetchRecipePage("https://example.org/r", undefined, n)).rejects.toThrow("redirects too often");
    expect(n.request).toHaveBeenCalledTimes(4);
  });
  it("rejects oversized pages before parsing", async () => {
    const n = network(); n.request = vi.fn(async () => ({ status: 200, html: "x".repeat(RECIPE_PAGE_LIMIT + 1) }));
    await expect(fetchRecipePage("https://example.org/r", undefined, n)).rejects.toThrow("2 MiB");
  });
  it("blocks a same-host redirect when the next DNS answer changes to private space", async () => {
    const n = network();
    n.resolve = vi.fn().mockResolvedValueOnce([publicAddress]).mockResolvedValueOnce([{ address: "10.0.0.1", family: 4 }]);
    n.request = vi.fn(async () => ({ status: 302, location: "/next", html: "" }));
    await expect(fetchRecipePage("https://example.org/r", undefined, n)).rejects.toThrow("blocked");
    expect(n.request).toHaveBeenCalledTimes(1);
  });
  it("bounds DNS and the complete redirect/request lifetime with one deadline", async () => {
    const n = network(); n.resolve = vi.fn(() => new Promise<typeof publicAddress[]>(() => {}));
    const result = expect(fetchRecipePage("https://example.org/r", undefined, n)).rejects.toThrow("timed out");
    await result;
    expect(n.request).not.toHaveBeenCalled();
  }, RECIPE_FETCH_TIMEOUT + 3000);
  it("aborts pending DNS or provider work on request cancellation and ignores late results", async () => {
    const controller = new AbortController(), n = network(); let resolve!: (value: typeof publicAddress[]) => void;
    n.resolve = vi.fn(() => new Promise<typeof publicAddress[]>(done => { resolve = done; }));
    const result = expect(fetchRecipePage("https://example.org/r", controller.signal, n)).rejects.toThrow("cancelled");
    controller.abort(); await result; resolve([publicAddress]); await Promise.resolve();
    expect(n.request).not.toHaveBeenCalled();
  });
});
