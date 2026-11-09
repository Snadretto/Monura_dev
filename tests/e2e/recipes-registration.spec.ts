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

test("Recipes is explicitly assignable and usable without Planning membership", async ({ page, browser }, testInfo) => {
  const name = `Registered Recipes ${testInfo.project.name} ${randomUUID().slice(0, 8)}`;
  const adminContext = await browser.newContext({ baseURL: fixture.baseURL });
  const admin = await adminContext.newPage(); await login(admin, "admin"); await admin.goto("/admin");
  let household: AdminHousehold | undefined;
  try {
    await expect(admin.getByRole("heading", { name: "Household administration", exact: true })).toBeVisible();
    const choice = admin.getByRole("checkbox", { name: "Recipes", exact: true });
    await expect(choice).toBeEnabled(); await expect(choice).not.toBeChecked(); await choice.check();
    await admin.getByLabel("New household name", { exact: true }).fill(name);
    await admin.getByLabel("Reason for creation", { exact: true }).fill("Synthetic explicit module assignment");
    await admin.getByRole("button", { name: "Create household", exact: true }).click();
    await expect(admin.getByRole("heading", { name: `Manage ${name}`, exact: true })).toBeVisible();
    const registry = await (await api(admin.request, "/api/admin/households")).json();
    const found = registry.households.find((row: { name: string }) => row.name === name);
    household = await (await api(admin.request, `/api/admin/households/${found.id}`)).json() as AdminHousehold;
    expect(household.moduleIds).toEqual(["recipes"]); expect(household.members).toEqual([]);
    await testInfo.attach("registered-recipes-administration", { body: await admin.screenshot({ fullPage: true }), contentType: "image/png" });
    expect((await api(admin.request, `/api/admin/households/${household.id}/memberships`, "POST", { subject: fixture.users.both.subject, revision: household.revision, reason: "Synthetic explicit membership" })).status()).toBe(200);
    await login(page, "both", name);
    const manifest = await (await api(page.request, "/api/modules")).json();
    expect(manifest.enabledModuleIds).toEqual(["recipes"]); expect(manifest.capabilities).toContain("recipes.recipe-book");
    const domainRequests: string[] = [];
    page.on("request", request => { const path = new URL(request.url()).pathname; if (/^\/api\/(planning|shopping-|items|pantry-standard-items)/.test(path)) domainRequests.push(path); });
    await page.evaluate(() => { window.location.hash = "recipes"; });
    await expect(page).toHaveURL(/#recipes$/);
    await expect(page.locator('[data-module="recipes"]')).toHaveCount(1);
    await expect(page.getByRole("tab",{name:"Recipe book",exact:true})).toBeVisible();
    expect(domainRequests).toEqual([]);
    expect((await api(page.request, "/api/recipes")).status()).toBe(200);
    expect((await api(page.request, "/api/shopping-lists")).status()).toBe(404);
  } finally {
    if (household) {
      const current = await (await api(admin.request, `/api/admin/households/${household.id}`)).json() as AdminHousehold;
      const member = current.members.find(row => row.subject === fixture.users.both.subject);
      if (member) expect((await api(admin.request, `/api/admin/households/${household.id}/memberships/${member.identityId}`, "DELETE", { revision: current.revision, reason: "Synthetic registration cleanup" })).status()).toBe(200);
    }
    await adminContext.close();
  }
});
