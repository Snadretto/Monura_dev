import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { test, expect, type Page, type APIRequestContext } from "@playwright/test";
import type { AdminHousehold } from "@/lib/administration-types";
import type { HouseholdSessionPayload } from "@/lib/types";

const fixture = JSON.parse(readFileSync(process.env.MONURA_E2E_FIXTURE!, "utf8"));
async function login(page: Page, user: string, household?: string) {
  await page.goto("/auth/login"); await page.locator("#username").fill(fixture.users[user].username);
  await page.locator("#password").fill(fixture.users[user].password); await page.locator("#kc-login").click();
  await expect(page).toHaveURL(new RegExp(`^${fixture.baseURL}/`));
  if (household) { await page.getByRole("button", { name: household, exact: true }).click(); await expect(page.locator('[data-shell-ready="true"]')).toBeVisible(); }
}
async function api(request: APIRequestContext, path: string, method = "GET", data?: unknown) {
  const session = await (await request.get("/api/session")).json() as HouseholdSessionPayload;
  return request.fetch(path, { method, headers: { Origin: fixture.baseURL, "X-Monura-Context": session.contextRevision!, "X-Monura-CSRF": session.csrfToken! }, ...(data === undefined ? {} : { data }) });
}

test("URL draft review saves a household recipe without stock or shopping side effects", async ({ page, browser }, testInfo) => {
  test.setTimeout(120_000);
  const name = `URL imports ${testInfo.project.name} ${randomUUID().slice(0, 8)}`;
  const adminContext = await browser.newContext({ baseURL: fixture.baseURL });
  const admin = await adminContext.newPage(); await login(admin, "admin");
  const created = await api(admin.request, "/api/admin/households", "POST", { name, moduleIds: ["planning"], reason: "Synthetic URL import acceptance" });
  expect(created.status()).toBe(201); const household = await created.json() as AdminHousehold;
  expect((await api(admin.request, `/api/admin/households/${household.id}/memberships`, "POST", { subject: fixture.users.both.subject, revision: household.revision, reason: "Synthetic URL import acceptance" })).status()).toBe(200);
  try {
    await login(page, "both", name);
    const rejected = await api(page.request, "/api/planning/recipe-import", "POST", { url: "http://127.0.0.1/private" });
    expect(rejected.status()).toBe(400);
    expect((await (await api(page.request, "/api/planning/recipes")).json()).recipes).toEqual([]);
    const domain: string[] = [];
    page.on("request", request => { const path = new URL(request.url()).pathname; if (path.startsWith("/api/")) domain.push(path); });
    // Synthetic public-source preview, then real authorized PostgreSQL confirmation.
    // Transport/parser security and provider extraction have separate offline tests.
    await page.route("**/api/planning/recipe-import", route => route.fulfill({ json: { preview: { sourceUrl: "https://recipes.example.org/synthetic", warnings: [], recipes: [
      { title: "Synthetic imported rice", baseServings: null, originalYield: "1 cake", attribution: "Synthetic kitchen", instructions: "Boil and serve.", warnings: ["Confirm base servings."],
        ingredients: [{ original: "300 g Rice", name: "Rice", quantity: "300", unit: "g" }] },
      { title: "Other recipe", baseServings: "2", originalYield: "2 servings", attribution: "Synthetic kitchen", instructions: "Serve.", warnings: [], ingredients: [] }
    ] } } }));
    await page.getByRole("region", { name: "Available modules" }).locator("article").filter({ has: page.getByRole("heading", { name: "Planning", exact: true }) }).getByRole("button", { name: "Open module", exact: true }).click();
    await page.getByRole("tab", { name: "Recipes", exact: true }).click();
    await page.getByRole("button", { name: "Import recipe from URL", exact: true }).click();
    const importer = page.getByRole("dialog", { name: "Import recipe from URL", exact: true });
    await importer.getByLabel("Recipe page URL").fill("https://recipes.example.org/synthetic");
    await importer.getByRole("button", { name: "Read recipe source" }).click();
    await expect(importer.getByLabel("Choose source recipe")).toHaveValue("");
    await expect(importer.getByLabel("Recipe title")).toHaveCount(0);
    await importer.getByLabel("Choose source recipe").selectOption("0");
    await expect(importer.getByLabel("Base servings")).toHaveValue("");
    await importer.getByLabel("Base servings").fill("4");
    await importer.getByLabel("Ingredient identity").selectOption("new");
    await expect(importer.getByLabel("New ingredient name")).toHaveValue("Rice");
    await expect(importer.getByRole("button", { name: "Save reviewed recipe" })).toBeDisabled();
    await page.keyboard.press("Escape"); await expect(importer).not.toBeVisible();
    await expect(page.getByRole("button", { name: "Resume URL import" })).toBeFocused();
    await page.getByRole("button", { name: "Resume URL import" }).click();
    await expect(importer.getByLabel("Base servings")).toHaveValue("4");
    await importer.getByRole("checkbox", { name: /I reviewed/ }).check();
    await importer.getByRole("button", { name: "Save reviewed recipe" }).click();
    await expect(page.getByRole("heading", { name: "Synthetic imported rice", exact: true })).toBeVisible();
    const saved = (await (await api(page.request, "/api/planning/recipes")).json()).recipes;
    expect(saved).toHaveLength(1);
    expect(saved[0]).toMatchObject({ baseServings: "4", instructions: "Boil and serve.\n\nSource attribution: Synthetic kitchen", sourceUrl: "https://recipes.example.org/synthetic", ingredients: [{ ingredientName: "Rice", quantity: "300", unit: "g" }] });
    expect((await (await api(page.request, "/api/shopping-lists")).json()).lists).toEqual([]);
    expect(domain.every(path => !/^\/api\/(items|overview|zones|pantry-standard-items|planning\/pantry-stock)/.test(path))).toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await testInfo.attach("reviewed-url-import", { body: await page.screenshot({ fullPage: true }), contentType: "image/png" });
  } finally {
    const detail = await (await api(admin.request, `/api/admin/households/${household.id}`)).json() as AdminHousehold;
    const member = detail.members.find(row => row.subject === fixture.users.both.subject);
    if (member) expect((await api(admin.request, `/api/admin/households/${household.id}/memberships/${member.identityId}`, "DELETE", { revision: detail.revision, reason: "Synthetic URL import cleanup" })).status()).toBe(200);
    await adminContext.close();
  }
});
