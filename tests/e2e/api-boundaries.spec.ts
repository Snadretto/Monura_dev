import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { test, expect } from "@playwright/test";
import { guardedRouteSource, RECIPES_ROUTE_ALIASES } from "../helpers/recipes-route-inventory";

const fixture = JSON.parse(readFileSync(process.env.MONURA_E2E_FIXTURE!, "utf8"));
function routes(directory = "app/api"): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    const file = path.join(directory, entry.name);
    return entry.isDirectory() ? routes(file) : entry.name === "route.ts" ? [file] : [];
  });
}
const owners = {
  pantry: /^app\/api\/(items|zones|pantry-standard-items|overview)(\/|$)/,
  planning: /^app\/api\/(shopping-(lists|items)(\/|$)|planning\/)/,
  budget: /^app\/api\/budget\//,
  vehicles: /^app\/api\/vehicles\//,
  recipes: /^app\/api\/recipes\//
};

// Discover supported methods, not guessed URLs/methods that could merely return 405.
// Unit boundary inventory independently rejects any unowned/new domain route.
for (const [owner, pattern] of Object.entries(owners)) {
  test(`${owner}: every domain HTTP method rejects unauthenticated and unassigned access`, async ({ page, playwright }) => {
    test.setTimeout(180_000);
    await page.goto("/auth/login");
    await page.locator("#username").fill(fixture.users.empty.username);
    await page.locator("#password").fill(fixture.users.empty.password);
    await page.locator("#kc-login").click();
    // The first login also hydrates a cold Next development bundle and opens the
    // real PostgreSQL-backed realm. Subsequent interaction assertions stay at 15s.
    await expect(page.locator("[data-household-workspace]")).toBeVisible({timeout:30_000});
    const current = await (await page.request.get("/api/session")).json();
    const anonymous = await playwright.request.newContext({ baseURL: fixture.baseURL });
    const inventory: { url: string; method: string }[] = [];
    for (const file of routes().filter(file => file in RECIPES_ROUTE_ALIASES ? owner === "recipes" : pattern.test(file)).sort()) {
      const source = guardedRouteSource(file);
      const methods = new Set([...source.matchAll(/export (?:async )?function (GET|POST|PATCH|PUT|DELETE)\b/g)].map(match => match[1]));
      for (const alias of source.matchAll(/export \{\s*\w+ as (GET|POST|PATCH|PUT|DELETE)\s*\}/g)) methods.add(alias[1]);
      expect(methods.size, `No supported methods discovered: ${file}`).toBeGreaterThan(0);
      const url = file.replace(/^app/, "").replace(/\/route\.ts$/, "").replace(/\[[^\]]+\]/g, "1");
      for (const method of methods) inventory.push({ url, method });
    }
    expect(inventory.length).toBeGreaterThan(0);
    try {
      for (const { url, method } of inventory) {
        const options = { method, maxRedirects: 0, ...(method === "GET" ? {} : { data: {} }) };
        const unauthenticated = await anonymous.fetch(url, options);
        expect(unauthenticated.status(), `${method} ${url} anonymous`).toBe(401);
        const denied = await page.request.fetch(url, { ...options, headers: {
          Origin: fixture.baseURL, "X-Monura-Context": current.contextRevision,
          "X-Monura-CSRF": current.csrfToken, "X-Household-Id": fixture.households.a
        } });
        expect(denied.status(), `${method} ${url} unassigned`).toBe(404);
        expect(await denied.json()).toEqual({ error: "Not found." });
        expect(denied.headers()["cache-control"]).toContain("no-store");
      }
      await test.info().attach(`${owner}-http-inventory`, { body: JSON.stringify(inventory, null, 2), contentType: "application/json" });
    } finally { await anonymous.dispose(); }
  });
}
