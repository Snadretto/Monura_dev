import { readFileSync } from "node:fs";
import { test, expect, type Page, type APIRequestContext } from "@playwright/test";
import type { HouseholdSessionPayload } from "@/lib/types";
import type { AdminHousehold } from "@/lib/administration-types";

type Fixture = {
  users: Record<string, { username: string; password: string; subject: string }>;
  households: { a: string; b: string; empty: string };
  baseURL: string; authURL: string; realm: string;
};
const fixture: Fixture = JSON.parse(readFileSync(process.env.MONURA_E2E_FIXTURE!, "utf8"));

async function session(request: APIRequestContext): Promise<HouseholdSessionPayload> {
  const response = await request.get("/api/session");
  expect(response.status()).toBe(200);
  return response.json();
}

async function api(request: APIRequestContext, url: string, method = "GET", data?: unknown,
  override: Record<string, string> = {}, captured?: HouseholdSessionPayload) {
  const current = captured ?? await session(request);
  return request.fetch(url, { method, maxRedirects: 0,
    headers: { Origin: fixture.baseURL, "X-Monura-Context": current.contextRevision, "X-Monura-CSRF": current.csrfToken, ...override },
    ...(data === undefined ? {} : { data }) });
}

async function login(page: Page, user: string, household?: string, destination = "/") {
  await page.goto(`/auth/login?next=${encodeURIComponent(destination)}`);
  await expect(page).toHaveURL(new RegExp(`${fixture.authURL}/realms/`));
  await page.locator("#username").fill(fixture.users[user].username);
  await page.locator("#password").fill(fixture.users[user].password);
  await page.locator("#kc-login").click();
  await expect(page).toHaveURL(new RegExp(`^${fixture.baseURL}/`));
  if (household) {
    await expect(page.getByRole("heading", { name: "Choose your household" })).toBeVisible();
    await page.getByRole("button", { name: household, exact: true }).click();
    await workspace(page);
  }
}

async function workspace(page: Page) {
  await expect(page.locator("[data-household-workspace]")).toBeVisible();
  await expect(page.locator('[data-shell-ready="true"]')).toBeVisible();
}

async function select(page: Page, id: string) {
  await page.getByRole("combobox", { name: "Household", exact: true }).selectOption(id);
  await workspace(page);
  await expect(page.getByRole("combobox", { name: "Household", exact: true })).toHaveValue(id);
}

async function adminChange(admin: APIRequestContext, household: string, endpoint: string, method: string, values: object) {
  const detail = await api(admin, `/api/admin/households/${household}`);
  expect(detail.status()).toBe(200);
  const body: AdminHousehold = await detail.json();
  const response = await api(admin, `/api/admin/households/${household}/${endpoint}`, method,
    { ...values, revision: body.revision, reason: "Synthetic browser acceptance" });
  expect(response.status()).toBe(200);
  return response;
}

test("zero households reveals no domain data and realm registration grants no access", async ({ page }) => {
  await login(page, "outsider");
  await expect(page.getByRole("heading", { name: "No household assigned" })).toBeVisible();
  const current = await session(page.request);
  expect(current.households).toEqual([]);
  expect(current.activeHousehold).toBeNull();
  expect(current.isInstanceAdmin).toBe(false);
  const denied = await api(page.request, "/api/households/select", "POST", { householdId: fixture.households.a });
  expect(denied.status()).toBe(404);
  for (const url of ["/api/items", "/api/shopping-lists", "/api/budget/categories", "/api/vehicles"]) {
    expect((await api(page.request, url)).status()).toBe(409);
  }
  expect((await api(page.request, "/api/admin/households")).status()).toBe(403);
});

test("one household opens automatically and reload preserves it", async ({ page }) => {
  await login(page, "a-only", undefined, "/#planning");
  await workspace(page);
  expect((await session(page.request)).activeHousehold?.id).toBe(fixture.households.a);
  await expect(page.locator(".household-name")).toHaveText("Household A");
  await expect(page.getByRole("combobox", { name: "Household" })).toHaveCount(0);
  await page.reload();
  await workspace(page);
  expect((await session(page.request)).activeHousehold?.id).toBe(fixture.households.a);
  expect((await api(page.request, "/api/households/select", "POST", { householdId: fixture.households.b })).status()).toBe(404);
});

test("multiple households require fresh selection on every login, including direct links", async ({ page, context }) => {
  await login(page, "both", undefined, "/budget");
  await expect(page.getByRole("heading", { name: "Choose your household" })).toBeVisible();
  expect((await session(page.request)).activeHousehold).toBeNull();
  await page.getByRole("button", { name: "Household B", exact: true }).click();
  await workspace(page);
  expect((await session(page.request)).activeHousehold?.id).toBe(fixture.households.b);
  // Remove only Monura's cookie. A new verified OIDC login with live Keycloak SSO
  // must still ask rather than reusing the prior household selection.
  // Unload the old workspace first: its pending requests or session revalidation
  // can legitimately redirect after cookie removal and abort the explicit login.
  await page.goto("about:blank");
  await context.clearCookies({ name: "monura_session" });
  await page.goto("/auth/login");
  await expect(page.getByRole("heading", { name: "Choose your household" })).toBeVisible();
  expect((await session(page.request)).activeHousehold).toBeNull();
});

test("empty module selection opens Home without domain requests", async ({ page }) => {
  const domain: string[] = [];
  page.on("request", request => {
    if (/\/api\/(items|overview|zones|shopping|budget|vehicles)/.test(request.url())) domain.push(request.url());
  });
  await login(page, "empty");
  await workspace(page);
  await expect(page.getByText(/No modules/i).first()).toBeVisible();
  expect((await (await api(page.request, "/api/modules")).json()).enabledModuleIds).toEqual([]);
  for (const url of ["/api/items", "/api/shopping-lists", "/api/budget/categories", "/api/vehicles"]) {
    expect((await api(page.request, url)).status()).toBe(404);
  }
  expect(domain).toEqual([]);
});

test("instance admin uses live directory without implicit domain membership", async ({ page }) => {
  await login(page, "admin");
  await expect(page.getByRole("heading", { name: "No household assigned" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Administration" })).toBeVisible();
  const directory = await api(page.request, "/api/admin/directory/users?search=e2e");
  expect(directory.status()).toBe(200);
  expect((await directory.json()).users.map((user: { subject: string }) => user.subject)).toContain(fixture.users.both.subject);
  expect((await api(page.request, "/api/households/select", "POST", { householdId: fixture.households.a })).status()).toBe(404);
  const created = await api(page.request, "/api/admin/households", "POST", { name: "No implicit modules", moduleIds: [], reason: "Synthetic browser acceptance" });
  expect(created.status()).toBe(201);
  expect(await created.json()).toMatchObject({ moduleIds: [], members: [] });
  const invalid = await api(page.request, "/api/admin/households", "POST", { name: "Invalid", moduleIds: ["not-installed"], reason: "Synthetic browser acceptance" });
  expect(invalid.status()).toBe(400);
  expect((await session(page.request)).households).toEqual([]);
});

test("admin creates a user in Monura, first login changes its password, and membership is explicit", async ({ page, browser }) => {
  const username = `created-${crypto.randomUUID()}`;
  const temporary = `temporary-${crypto.randomUUID()}`, permanent = `chosen-${crypto.randomUUID()}`;
  await login(page, "admin");
  await page.goto("/admin");
  await page.getByLabel("New username", { exact: true }).fill(username);
  await page.getByLabel("First name", { exact: true }).fill("Synthetic");
  await page.getByLabel("Last name", { exact: true }).fill("Created");
  await page.getByLabel("Email address", { exact: true }).fill(`${username}@example.invalid`);
  await page.getByLabel("Temporary password", { exact: true }).fill(temporary);
  await page.getByLabel("Confirm temporary password", { exact: true }).fill(temporary);
  await page.getByLabel("Reason for account creation").fill("Synthetic approved account");
  const creation = page.waitForResponse(response => response.url().endsWith("/api/admin/users") && response.request().method() === "POST");
  await page.getByRole("button", { name: "Create user account", exact: true }).click();
  const created = await creation;
  expect(created.status()).toBe(201);
  const user = await created.json();
  await expect(page.getByLabel("Temporary password", { exact: true })).toHaveValue("");

  const context = await browser.newContext();
  try {
    const newcomer = await context.newPage();
    await newcomer.goto(`${fixture.baseURL}/auth/login`);
    await newcomer.locator("#username").fill(username);
    await newcomer.locator("#password").fill(temporary);
    await newcomer.locator("#kc-login").click();
    await newcomer.locator("#password-new").fill(permanent);
    await newcomer.locator("#password-confirm").fill(permanent);
    await newcomer.locator('#kc-passwd-update-form [type="submit"]').click();
    await expect(newcomer.getByRole("heading", { name: "No household assigned" })).toBeVisible();
    expect((await session(newcomer.request)).isInstanceAdmin).toBe(false);

    await page.getByRole("button", { name: "Empty household", exact: true }).click();
    await page.getByLabel("Search users", { exact: true }).fill(username);
    await page.getByRole("button", { name: "Search Keycloak", exact: true }).click();
    await page.getByRole("radio").check();
    await expect(page.getByRole("button", { name: "Assign selected user" })).toBeDisabled();
    await page.getByLabel("Reason for assigning this user").fill("Synthetic explicit membership");
    page.once("dialog", dialog => dialog.accept());
    const assignment = page.waitForResponse(response => response.url().endsWith(`/households/${fixture.households.empty}/memberships`) && response.request().method() === "POST");
    await page.getByRole("button", { name: "Assign selected user" }).click();
    expect((await assignment).status()).toBe(200);
    await newcomer.goto(fixture.baseURL);
    // A grant does not silently change an already-open session's selection.
    await expect(newcomer.getByRole("heading", { name: "Choose your household" })).toBeVisible();
    await newcomer.getByRole("button", { name: "Empty household", exact: true }).click();
    await workspace(newcomer);
    expect((await session(newcomer.request)).activeHousehold?.id).toBe(fixture.households.empty);
    expect(user.subject).toBeTruthy();
  } finally { await context.close(); }
});

test("native selector supports keyboard A→B→A and appearance remains available", async ({ page }) => {
  await login(page, "both", "Household A");
  await workspace(page);
  const picker = page.getByRole("combobox", { name: "Household", exact: true });
  await picker.focus();
  await picker.press("ArrowDown");
  await workspace(page);
  await expect(picker).toHaveValue(fixture.households.b);
  await expect(picker).toBeFocused();
  await picker.press("ArrowUp");
  await workspace(page);
  await expect(picker).toHaveValue(fixture.households.a);
  await expect(picker).toBeFocused();
  await page.getByLabel("Account and appearance").click();
  const toggle = page.getByRole("button", { name: /Switch to .* mode/ });
  const before = await page.locator("html").getAttribute("data-theme");
  await toggle.click();
  const theme = before === "dark" ? "light" : "dark";
  await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
  await page.getByLabel("Account and appearance").click();
  await expect(page.locator("body")).toHaveCSS("color", theme === "dark" ? "rgb(255, 255, 255)" : "rgb(44, 44, 44)");
  await expect(page.locator("body")).toHaveCSS("background-color", theme === "dark" ? "rgb(25, 22, 23)" : "rgb(250, 248, 247)");
  await page.reload();
  await workspace(page);
  await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
  await expect(page.locator("body")).toHaveCSS("background-color", theme === "dark" ? "rgb(25, 22, 23)" : "rgb(250, 248, 247)");
  await page.screenshot({ path: `${process.env.MONURA_E2E_ARTIFACTS}/${test.info().project.name}-home-${theme}.png`, animations: "disabled" });
});

test("native draft confirmation cancels or discards without moving the draft", async ({ page }) => {
  await login(page, "both", "Household A");
  await workspace(page);
  await page.goto("/#planning");
  await expect(page.getByRole("button", { name: "Create list", exact: true })).toBeVisible();
  await page.getByLabel("List name", { exact: true }).fill("Unsaved A draft");
  page.once("dialog", dialog => { expect(dialog.type()).toBe("confirm"); void dialog.dismiss(); });
  await page.getByRole("combobox", { name: "Household", exact: true }).selectOption(fixture.households.b);
  await expect(page.getByRole("combobox", { name: "Household", exact: true })).toHaveValue(fixture.households.a);
  await expect(page.getByLabel("List name", { exact: true })).toHaveValue("Unsaved A draft");
  page.once("dialog", dialog => void dialog.accept());
  await select(page, fixture.households.b);
  await expect(page.getByLabel("List name", { exact: true })).toHaveValue("");
  expect((await (await api(page.request, "/api/shopping-lists")).json()).lists).not.toEqual(expect.arrayContaining([expect.objectContaining({ name: "Unsaved A draft" })]));
});

test("real tabs invalidate old forms and stale requests cannot write in the new household", async ({ page, context }) => {
  await login(page, "both", "Household A");
  await workspace(page);
  const captured = await session(page.request);
  const other = await context.newPage();
  await other.goto("/#planning");
  await workspace(other);
  await other.getByLabel("List name", { exact: true }).fill("Old tab draft");
  await select(page, fixture.households.b);
  await expect(other.getByRole("alert").filter({ hasText: /selection changed in another tab/i })).toBeVisible();
  await expect(other.getByRole("button", { name: "Create list", exact: true })).toHaveCount(0);
  const stale = await api(other.request, "/api/shopping-lists", "POST", { name: "Stale write", notes: "" }, {}, captured);
  expect(stale.status()).toBe(409);
  await other.getByRole("button", { name: "Open current household" }).click();
  await workspace(other);
  await expect(other.getByRole("combobox", { name: "Household", exact: true })).toHaveValue(fixture.households.b);
  await expect(other.getByLabel("List name", { exact: true })).toHaveValue("");
  await other.close();
});

test("slow old household responses cannot populate the new workspace", async ({ page }) => {
  await login(page, "both", "Household A");
  await workspace(page);
  const originalRevision = (await session(page.request)).contextRevision;
  let release!: () => void;
  let entered!: () => void;
  const blocked = new Promise<void>(resolve => { release = resolve; });
  const intercepted = new Promise<void>(resolve => { entered = resolve; });
  await page.route("**/api/shopping-lists", async route => {
    if (route.request().headers()["x-monura-context"] !== originalRevision) return route.continue();
    const response = await route.fetch();
    entered();
    await blocked;
    await route.fulfill({ response, json: { lists: [{ id: 999999, name: "LATE A SECRET", notes: "", items: [] }] } }).catch(() => {});
  });
  await page.getByRole("region", { name: "Available modules" }).locator("article")
    .filter({ has: page.getByRole("heading", { name: "Planning", exact: true }) })
    .getByRole("button", { name: "Open module", exact: true }).click();
  await intercepted;
  try { await select(page, fixture.households.b); } finally { release(); await page.unrouteAll({ behavior: "wait" }); }
  await expect(page.getByText("LATE A SECRET")).toHaveCount(0);
});

test("live module changes close existing sessions and preserve another household", async ({ page, browser }) => {
  await login(page, "both", "Household B");
  await workspace(page);
  const adminContext = await browser.newContext({ baseURL: fixture.baseURL });
  const admin = await adminContext.newPage();
  await login(admin, "admin");
  try {
    await adminChange(admin.request, fixture.households.b, "modules", "PUT", { moduleIds: ["budget", "vehicles"] });
    expect((await api(page.request, "/api/items")).status()).toBe(404);
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await expect(page.getByRole("button", { name: "Open current household" })).toBeVisible();
    await page.getByRole("button", { name: "Open current household" }).click();
    await workspace(page);
    await expect(page.getByRole("navigation", { name: "Modules", exact: true }).getByRole("button", { name: "Pantry", exact: true })).toHaveCount(0);
    await select(page, fixture.households.a);
    expect((await (await api(page.request, "/api/modules")).json()).enabledModuleIds).toContain("pantry");
    await page.goto("/#vehicles");
    await workspace(page);
  } finally {
    await adminChange(admin.request, fixture.households.b, "modules", "PUT", { moduleIds: ["pantry", "planning", "budget", "vehicles"] });
    await adminContext.close();
  }
});

test("membership revocation closes an existing browser without choosing a replacement", async ({ page, browser }) => {
  await login(page, "both", "Household A");
  await workspace(page);
  const adminContext = await browser.newContext({ baseURL: fixture.baseURL });
  const admin = await adminContext.newPage();
  await login(admin, "admin");
  try {
    const detail: AdminHousehold = await (await api(admin.request, `/api/admin/households/${fixture.households.a}`)).json();
    const identity = detail.members.find(member => member.subject === fixture.users.both.subject)!;
    await adminChange(admin.request, fixture.households.a, `memberships/${identity.identityId}`, "DELETE", {});
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await expect(page.getByRole("button", { name: "Open current household" })).toBeVisible();
    const current = await session(page.request);
    expect(current.activeHousehold).toBeNull();
    expect(current.households.map(household => household.id)).not.toContain(fixture.households.a);
    expect((await api(page.request, "/api/items")).status()).toBe(409);
  } finally {
    await adminChange(admin.request, fixture.households.a, "memberships", "POST", { subject: fixture.users.both.subject });
    await adminContext.close();
  }
});

test("household deactivation revokes access and explicit reactivation retains assignments", async ({ page, browser }) => {
  await login(page, "b-only");
  await workspace(page);
  const adminContext = await browser.newContext({ baseURL: fixture.baseURL });
  const admin = await adminContext.newPage();
  await login(admin, "admin");
  try {
    await adminChange(admin.request, fixture.households.b, "activation", "PATCH", { active: false });
    expect((await session(page.request)).activeHousehold).toBeNull();
    expect((await api(page.request, "/api/vehicles")).status()).toBe(409);
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await expect(page.getByRole("button", { name: "Open current household" })).toBeVisible();
  } finally {
    await adminChange(admin.request, fixture.households.b, "activation", "PATCH", { active: true });
    await adminContext.close();
  }
  // Reactivation does not silently select a household in the old session.
  expect((await session(page.request)).activeHousehold).toBeNull();
  await page.goto("/households");
  await page.getByRole("button", { name: "Household B", exact: true }).click();
  await workspace(page);
  expect((await (await api(page.request, "/api/modules")).json()).enabledModuleIds).toHaveLength(4);
});

test("logout clears the browser session and rejects old API calls", async ({ page }) => {
  await login(page, "a-only");
  await workspace(page);
  const current = await session(page.request);
  await page.goto(current.logoutUrl);
  await expect.poll(async () => (await page.request.get("/api/session")).status()).toBe(401);
  const denied = await page.request.get("/api/items", { headers: { "X-Monura-Context": current.contextRevision } });
  expect(denied.status()).toBe(401);
});

for (const family of [
  { name: "Pantry definitions", url: "/api/pantry-standard-items", single: "item", collection: "items", payload: { category: "Pantry", unit: "kg" }, update: { unit: "g" } },
  { name: "Pantry zones", url: "/api/zones", single: "zone", collection: "zones", payload: { floor: "", room: "", details: "", acceptance_mode: "universal" }, update: { details: "Updated A" } },
  { name: "Planning lists", url: "/api/shopping-lists", single: "list", collection: "lists", payload: { notes: "" }, update: { notes: "Updated A" } },
  { name: "Budget categories", url: "/api/budget/categories", single: "category", collection: "categories", payload: { kind: "expense", parent_id: null, monthly_budget: 100, target_monthly_budget: 200 }, update: { monthly_budget: 50 } },
  { name: "Vehicles", url: "/api/vehicles", single: "vehicle", collection: "vehicles", payload: { vehicle_type: "car", ownership_type: "owned", energy_type: "petrol", acquisition_date: "2026-01-01", acquisition_odometer_km: 1000 }, update: { name: "Updated A car" } }
]) {
  test(`${family.name}: shared A access, equal names in B, foreign writes denied over HTTP`, async ({ page, browser }) => {
    await login(page, "a-only");
    await workspace(page);
    const bContext = await browser.newContext({ baseURL: fixture.baseURL });
    const b = await bContext.newPage();
    const sharedContext = await browser.newContext({ baseURL: fixture.baseURL });
    const shared = await sharedContext.newPage();
    const name = `Same ${family.name} ${Date.now()}`;
    let aId: number | undefined, bId: number | undefined;
    try {
      await login(b, "b-only");
      await login(shared, "both", "Household A");
      for (const [owner, assign] of [[page, (id: number) => { aId = id; }], [b, (id: number) => { bId = id; }]] as const) {
        const created = await api(owner.request, family.url, "POST", { ...family.payload, name });
        expect(created.status()).toBe(201);
        assign((await created.json())[family.single].id);
      }
      const aList = await api(page.request, family.url);
      expect(aList.headers()["cache-control"]).toContain("no-store");
      expect(aList.headers()["vary"]).toContain("Cookie");
      expect((await aList.json())[family.collection].filter((row: { name: string }) => row.name === name).map((row: { id: number }) => row.id)).toEqual([aId]);
      expect((await (await api(shared.request, family.url)).json())[family.collection].map((row: { id: number }) => row.id)).toContain(aId);
      for (const [method, data] of [["PATCH", family.update], ["DELETE", undefined]] as const) {
        const denied = await api(page.request, `${family.url}/${bId}`, method, data, { "X-Household-Id": fixture.households.b });
        expect(denied.status()).toBe(404);
        expect(await denied.text()).not.toContain(name);
      }
      if (family.name === "Pantry definitions") {
        const before = (await aList.json())[family.collection].find((row: { id: number }) => row.id === aId);
        const incompatible = await api(shared.request, `${family.url}/${aId}`, "PATCH", { unit: "bag" });
        expect(incompatible.status()).toBe(400);
        const unchanged = (await (await api(shared.request, family.url)).json())[family.collection];
        expect(unchanged.find((row: { id: number }) => row.id === aId)).toEqual(before);
      }
      const updated = await api(shared.request, `${family.url}/${aId}`, "PATCH", family.update);
      expect(updated.status()).toBe(200);
      if (family.name === "Pantry definitions") expect((await updated.json()).item.unit).toBe("g");
      const bRows = (await (await api(b.request, family.url)).json())[family.collection];
      expect(bRows.find((row: { id: number }) => row.id === bId).name).toBe(name);
      if (family.name === "Pantry definitions") expect(bRows.find((row: { id: number }) => row.id === bId).unit).toBe("kg");
      if (family.name === "Vehicles") {
        const documents: number[] = [];
        for (const [owner, id] of [[page, aId], [b, bId]] as const) {
          const current = await session(owner.request);
          const uploaded = await owner.request.post(`/api/vehicles/${id}/documents`, {
            headers: { Origin: fixture.baseURL, "X-Monura-Context": current.contextRevision, "X-Monura-CSRF": current.csrfToken },
            multipart: { document_type: "invoice", title: name, notes: "",
              file: { name: "synthetic.pdf", mimeType: "application/pdf", buffer: Buffer.from(`%PDF-1.7\nPrivate vehicle ${id}`) } }
          });
          expect(uploaded.status()).toBe(201);
          documents.push((await uploaded.json()).documents.documents[0].id);
        }
        const downloaded = await api(shared.request, `/api/vehicles/${aId}/documents/${documents[0]}/file`);
        expect(downloaded.status()).toBe(200);
        expect(downloaded.headers()["cache-control"]).toBe("private, no-store");
        expect(downloaded.headers()["x-content-type-options"]).toBe("nosniff");
        expect(await downloaded.body()).toEqual(Buffer.from(`%PDF-1.7\nPrivate vehicle ${aId}`));
        for (const url of [`/api/vehicles/${bId}/documents/${documents[1]}/file`, `/api/vehicles/${aId}/documents/${documents[1]}/file`]) {
          expect((await api(page.request, url)).status()).toBe(404);
        }
        const draft = await api(page.request, `/api/vehicles/${aId}/ocr-drafts`, "POST", {
          document_id: documents[0], target_event_type: "service", raw_text: "Garage\n10.07.2026\nOil 10.00\nTotal 10.00"
        });
        expect(draft.status()).toBe(201);
        const draftId = (await draft.json()).ocr.drafts[0].id;
        expect((await api(b.request, `/api/vehicles/${bId}/ocr-drafts/${draftId}/confirm`, "POST")).status()).toBe(404);
        expect((await api(page.request, `/api/vehicles/${aId}/ocr-drafts`, "POST", {
          document_id: documents[1], target_event_type: "service", raw_text: "Foreign document"
        })).status()).toBe(404);
        expect((await api(shared.request, `/api/vehicles/${aId}/ocr-drafts/${draftId}/confirm`, "POST")).status()).toBe(200);
        expect((await api(shared.request, `/api/vehicles/${aId}/ocr-drafts/${draftId}/confirm`, "POST")).status()).toBe(404);
      }
      if (family.name === "Budget categories") {
        const exported = await api(page.request, "/api/budget/export?format=json");
        expect(exported.status()).toBe(200);
        const body = await exported.json();
        expect(JSON.stringify(body)).toContain(name);
        expect(body.categories.map((row: { id: number }) => row.id)).not.toContain(bId);
      }
    } finally {
      if (aId) expect((await api(page.request, `${family.url}/${aId}`, "DELETE")).status()).toBe(200);
      if (bId) expect((await api(b.request, `${family.url}/${bId}`, "DELETE")).status()).toBe(200);
      await sharedContext.close();
      await bContext.close();
    }
  });
}

test("HTTP mutations reject missing CSRF, foreign Origin, extra ownership and stale revision", async ({ page }) => {
  await login(page, "both", "Household A");
  await workspace(page);
  const data = { name: "Must not exist", notes: "" };
  const invalidHeaders: Record<string, string>[] = [{ "X-Monura-CSRF": "forged" }, { Origin: "https://attacker.invalid" }, { "X-Monura-Context": "stale" }];
  for (const headers of invalidHeaders) {
    const response = await api(page.request, "/api/shopping-lists", "POST", data, headers);
    expect(response.status()).toBe(headers["X-Monura-Context"] ? 409 : 403);
  }
  expect((await api(page.request, "/api/shopping-lists", "POST", { ...data, household_id: fixture.households.b })).status()).toBe(400);
  for (const id of [fixture.households.a, fixture.households.b]) {
    if ((await session(page.request)).activeHousehold?.id !== id) await select(page, id);
    expect((await (await api(page.request, "/api/shopping-lists")).json()).lists.map((row: { name: string }) => row.name)).not.toContain(data.name);
  }
});

test("a pending save blocks the selector and the saved record stays in A", async ({ page }) => {
  await login(page, "both", "Household A");
  await page.goto("/#planning");
  await workspace(page);
  const name = `Captured A save ${Date.now()}`;
  let release!: () => void;
  let entered!: () => void;
  const blocked = new Promise<void>(resolve => { release = resolve; });
  const intercepted = new Promise<void>(resolve => { entered = resolve; });
  await page.route("**/api/shopping-lists", async route => {
    if (route.request().method() !== "POST") return route.continue();
    const response = await route.fetch();
    entered();
    await blocked;
    await route.fulfill({ response });
  });
  await page.getByLabel("List name", { exact: true }).fill(name);
  await page.getByRole("button", { name: "Create list", exact: true }).click();
  await intercepted;
  try {
    await expect(page.getByRole("combobox", { name: "Household", exact: true })).toBeDisabled();
    await expect(page.getByRole("status").filter({ hasText: "Saving…" })).toBeVisible();
  } finally { release(); }
  await expect(page.getByRole("combobox", { name: "Household", exact: true })).toBeEnabled();
  await expect(page.getByLabel("List name", { exact: true })).toHaveValue("");
  await page.unroute("**/api/shopping-lists");
  await select(page, fixture.households.b);
  expect((await (await api(page.request, "/api/shopping-lists")).json()).lists.map((row: { name: string }) => row.name)).not.toContain(name);
  await select(page, fixture.households.a);
  const lists = (await (await api(page.request, "/api/shopping-lists")).json()).lists;
  const saved = lists.find((row: { name: string }) => row.name === name);
  expect(saved).toBeTruthy();
  expect((await api(page.request, `/api/shopping-lists/${saved.id}`, "DELETE")).status()).toBe(200);
});

test("focus revalidation catches a missed tab notice and removes the old draft", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, "BroadcastChannel", { value: undefined });
    Storage.prototype.setItem = () => { throw new Error("Synthetic blocked storage"); };
  });
  await login(page, "both", "Household A");
  await page.goto("/#planning");
  await workspace(page);
  await page.getByLabel("List name", { exact: true }).fill("Missed notice draft");
  expect((await api(page.request, "/api/households/select", "POST", { householdId: fixture.households.b })).status()).toBe(200);
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(page.getByRole("button", { name: "Open current household" })).toBeVisible();
  await expect(page.getByLabel("List name", { exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Open current household" }).click();
  await workspace(page);
  await expect(page.getByLabel("List name", { exact: true })).toHaveValue("");
  await expect(page.getByRole("combobox", { name: "Household", exact: true })).toHaveValue(fixture.households.b);
});
