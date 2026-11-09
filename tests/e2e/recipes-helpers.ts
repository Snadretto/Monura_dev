import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { expect, type Page, type APIRequestContext, type Browser } from "@playwright/test";
import type { AdminHousehold } from "@/lib/administration-types";
import type { ShoppingList } from "@/lib/types";

export const fixture = JSON.parse(readFileSync(process.env.MONURA_E2E_FIXTURE!,"utf8"));
export async function login(page: Page, user: string, household?: string) {
  await page.goto("/auth/login"); await page.locator("#username").fill(fixture.users[user].username);
  await page.locator("#password").fill(fixture.users[user].password); await page.locator("#kc-login").click();
  await expect(page).toHaveURL(new RegExp(`^${fixture.baseURL}/`));
  if (household) { await page.getByRole("button",{name:household,exact:true}).click(); await expect(page.locator('[data-shell-ready="true"]')).toBeVisible(); }
}
export async function api(request: APIRequestContext, path: string, method = "GET", data?: unknown) {
  const s = await (await request.get("/api/session")).json();
  return request.fetch(path,{method,headers:{Origin:fixture.baseURL,"X-Monura-Context":s.contextRevision,"X-Monura-CSRF":s.csrfToken},...(data === undefined ? {} : {data})});
}
export async function shoppingList(request: APIRequestContext, id: number): Promise<ShoppingList> {
  const response=await api(request,"/api/shopping-lists"); expect(response.status()).toBe(200);
  const list=(await response.json()).lists.find((row: ShoppingList)=>row.id === id);
  expect(list).toBeDefined(); return list;
}
export async function household(browser: Browser, page: Page, modules: string[], label: string) {
  const context = await browser.newContext({baseURL:fixture.baseURL}), admin = await context.newPage();
  try {
    await login(admin,"admin");
    const name = `${label} ${randomUUID().slice(0,8)}`;
    const created = await api(admin.request,"/api/admin/households","POST",{name,moduleIds:modules,reason:"Synthetic integrated Recipes acceptance"});
    expect(created.status()).toBe(201); const detail = await created.json() as AdminHousehold;
    expect(detail.members).toEqual([]);
    expect((await api(admin.request,`/api/admin/households/${detail.id}/memberships`,"POST",{subject:fixture.users.both.subject,revision:detail.revision,reason:"Explicit synthetic membership"})).status()).toBe(200);
    await login(page,"both",name);
    return { detail, admin, context, async close() {
      const current = await (await api(admin.request,`/api/admin/households/${detail.id}`)).json() as AdminHousehold;
      await api(admin.request,`/api/admin/households/${detail.id}/activation`,"PATCH",{active:false,revision:current.revision,reason:"Synthetic acceptance cleanup"});
      await context.close();
    } };
  } catch(error) { await context.close(); throw error; }
}
