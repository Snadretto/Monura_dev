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

// Functional API coverage has moved to the Recipes-only PostgreSQL/HTTP suite.
// #91 introduces the owning UI; this real browser keeps the production gate honest.
test("URL import canonical and legacy endpoints remain gated while Planning shopping stays usable", async ({ page, browser }, testInfo) => {
  const name = `Staged URL import ${testInfo.project.name} ${randomUUID().slice(0,8)}`;
  const adminContext = await browser.newContext({baseURL:fixture.baseURL});
  const admin = await adminContext.newPage(); await login(admin,"admin");
  const created = await api(admin.request,"/api/admin/households","POST",{name,moduleIds:["planning","recipes"],reason:"Synthetic staged Recipes API acceptance"});
  expect(created.status()).toBe(201); const household = await created.json() as AdminHousehold;
  expect((await api(admin.request,`/api/admin/households/${household.id}/memberships`,"POST",{subject:fixture.users.both.subject,revision:household.revision,reason:"Synthetic explicit member"})).status()).toBe(200);
  try {
    await login(page,"both",name);
    const before = await api(page.request,"/api/shopping-lists"); expect(before.status()).toBe(200);
    const snapshot = await before.json();
    { const response = await api(page.request,"/api/planning/recipe-import","POST",{reviewed:true,url:"http://127.0.0.1/private"}); expect(response.status()).toBe(404); expect(await response.json()).toEqual({error:"Not found."}); }
    { const response = await api(page.request,"/api/recipes/import","POST",{reviewed:true,url:"http://127.0.0.1/private"}); expect(response.status()).toBe(404); expect(await response.json()).toEqual({error:"Not found."}); }
    { const response = await api(page.request,"/api/planning/recipe-import/confirm","POST",{reviewed:true,url:"http://127.0.0.1/private"}); expect(response.status()).toBe(404); expect(await response.json()).toEqual({error:"Not found."}); }
    { const response = await api(page.request,"/api/recipes/import/confirm","POST",{reviewed:true,url:"http://127.0.0.1/private"}); expect(response.status()).toBe(404); expect(await response.json()).toEqual({error:"Not found."}); }
    expect((await api(page.request,"/api/planning/recipes")).status()).toBe(404);
    expect((await api(page.request,"/api/recipes")).status()).toBe(404);
    expect(await (await api(page.request,"/api/shopping-lists")).json()).toEqual(snapshot);
    const list = await api(page.request,"/api/shopping-lists","POST",{name:"Independent shopping",notes:"Recipes remains gated"});
    expect(list.status()).toBe(201);
  } finally {
    const current = await (await api(admin.request,`/api/admin/households/${household.id}`)).json() as AdminHousehold;
    await api(admin.request,`/api/admin/households/${household.id}/activation`,"PATCH",{active:false,revision:current.revision,reason:"Synthetic cleanup"});
    await adminContext.close();
  }
});
