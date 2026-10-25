import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { test, expect, type Page, type APIRequestContext } from "@playwright/test";
import type { AdminHousehold } from "@/lib/administration-types";
import type { HouseholdSessionPayload } from "@/lib/types";

const fixture = JSON.parse(readFileSync(process.env.MONURA_E2E_FIXTURE!, "utf8"));
async function login(page: Page, user: string, household?: string) {
  await page.goto("/auth/login");
  await page.locator("#username").fill(fixture.users[user].username);
  await page.locator("#password").fill(fixture.users[user].password);
  await page.locator("#kc-login").click();
  await expect(page).toHaveURL(new RegExp(`^${fixture.baseURL}/`));
  if (household) {
    await page.getByRole("button", { name: household, exact: true }).click();
    await expect(page.locator("[data-household-workspace]")).toBeVisible();
    await expect(page.locator('[data-shell-ready="true"]')).toBeVisible();
  }
}
async function api(request: APIRequestContext, path: string, method = "GET", data?: unknown) {
  const session = await (await request.get("/api/session")).json() as HouseholdSessionPayload;
  return request.fetch(path, { method, headers: { Origin: fixture.baseURL, "X-Monura-Context": session.contextRevision!, "X-Monura-CSRF": session.csrfToken! }, ...(data === undefined ? {} : { data }) });
}

test("Swiss starter selection imports all 50, preserves an archived edit and plans a scaled copy", async ({ page, browser }, testInfo) => {
  test.setTimeout(180_000);
  const name = `Swiss starters ${testInfo.project.name} ${randomUUID().slice(0, 8)}`;
  const adminContext = await browser.newContext({ baseURL: fixture.baseURL });
  const admin = await adminContext.newPage(); await login(admin, "admin");
  const created = await api(admin.request, "/api/admin/households", "POST", { name, moduleIds: ["planning"], reason: "Synthetic Swiss starter acceptance" });
  expect(created.status()).toBe(201); const household = await created.json() as AdminHousehold;
  const assignment = await api(admin.request, `/api/admin/households/${household.id}/memberships`, "POST", { subject: fixture.users.both.subject, revision: household.revision, reason: "Synthetic Swiss starter acceptance" });
  expect(assignment.status()).toBe(200);
  try {
    await login(page, "both", name);
    const domain: string[] = [];
    page.on("request", request => { if (new URL(request.url()).pathname.startsWith("/api/")) domain.push(new URL(request.url()).pathname); });
    await page.getByRole("region", { name: "Available modules" }).locator("article").filter({ has: page.getByRole("heading", { name: "Planning", exact: true }) }).getByRole("button", { name: "Open module", exact: true }).click();
    await page.getByRole("tab", { name: "Recipes", exact: true }).click();
    await page.getByRole("button", { name: "Add Swiss starter recipes", exact: true }).click();
    const picker = page.getByRole("dialog", { name: "Add Swiss starter recipes" });
    await expect(picker.getByRole("checkbox")).toHaveCount(50);
    await picker.getByRole("checkbox", { name: "Rösti mit Spiegelei", exact: true }).check();
    await page.keyboard.press("Escape");
    await expect(picker).not.toBeVisible();
    await expect(page.getByRole("button", { name: "Add Swiss starter recipes", exact: true })).toBeFocused();
    await page.getByRole("button", { name: "Add Swiss starter recipes", exact: true }).click();
    await expect(picker.getByRole("checkbox", { name: "Rösti mit Spiegelei", exact: true })).toBeChecked();
    await picker.getByRole("button", { name: "Select all available" }).click();
    await picker.getByRole("button", { name: "Add selected recipes (50)", exact: true }).click();
    await expect(page.getByText("50 starter recipes added. 0 previously added recipes skipped.")).toBeVisible();
    expect(domain.every(path => !/^\/api\/(items|overview|zones|pantry-standard-items|planning\/pantry-stock)/.test(path))).toBe(true);
    await page.getByLabel("Search recipes").fill("Rösti mit Spiegelei");
    await expect(page.getByRole("heading", { name: "Rösti mit Spiegelei", exact: true })).toBeVisible();
    await page.getByLabel("View for servings").fill("1.5");
    await expect(page.locator(".recipe-amounts")).toContainText("375 g");
    await expect(page.locator(".recipe-amounts")).toContainText("1.5 pcs");
    await page.getByRole("button", { name: "Edit recipe", exact: true }).click();
    const editor = page.getByRole("dialog", { name: "Edit recipe", exact: true });
    await editor.getByLabel("Recipe title").fill("Family Rösti");
    await editor.getByRole("button", { name: "Save recipe", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Family Rösti", exact: true })).toBeVisible();
    page.once("dialog", dialog => dialog.accept());
    await page.getByRole("button", { name: "Archive recipe", exact: true }).click();
    await expect(page.getByText("Recipe archived.")).toBeVisible();
    await page.getByRole("button", { name: "Add Swiss starter recipes", exact: true }).click();
    await expect(picker.getByRole("checkbox", { name: "Rösti mit Spiegelei · Already added", exact: true })).toBeDisabled();
    await expect(picker.getByRole("button", { name: "Select all available" })).toBeDisabled();
    await expect(picker.getByRole("button", { name: "Add selected recipes (0)", exact: true })).toBeDisabled();
    await picker.getByRole("button", { name: "Discard selection" }).click();
    await page.getByLabel("Show recipes").selectOption("true");
    await page.getByLabel("Search recipes").fill("Family Rösti");
    await expect(page.getByRole("heading", { name: "Family Rösti", exact: true })).toBeVisible();
    page.once("dialog", dialog => dialog.accept());
    await page.getByRole("button", { name: "Restore recipe", exact: true }).click();
    await page.getByRole("tab", { name: "Week plan", exact: true }).click();
    await page.getByRole("button", { name: "Plan a meal", exact: true }).click();
    const meal = page.getByRole("dialog", { name: "Plan a meal", exact: true });
    await meal.getByRole("combobox").selectOption({ label: "Family Rösti" });
    await meal.getByLabel("Target servings").fill("1.5");
    await meal.getByRole("button", { name: "Save meal", exact: true }).click();
    await expect(meal).not.toBeVisible();
    await expect(page.getByRole("region", { name: "Weekly meal plan" })).toContainText("Family Rösti");
    expect((await (await api(page.request, "/api/planning/recipes?archived=all")).json()).recipes).toHaveLength(50);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await testInfo.attach("swiss-starter-week-plan", { body: await page.screenshot({ fullPage: true }), contentType: "image/png" });
  } finally {
    const detail = await (await api(admin.request, `/api/admin/households/${household.id}`)).json() as AdminHousehold;
    const member = detail.members.find(row => row.subject === fixture.users.both.subject);
    if (member) {
      const removed = await api(admin.request, `/api/admin/households/${household.id}/memberships/${member.identityId}`, "DELETE", { revision: detail.revision, reason: "Synthetic Swiss starter cleanup" });
      expect(removed.status()).toBe(200);
    }
    await adminContext.close();
  }
});
