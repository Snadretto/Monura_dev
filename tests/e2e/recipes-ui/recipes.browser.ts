import { test as base, expect, type Page } from "@playwright/test";
import * as actual from "../../../lib/modules";
import catalogData from "../../../lib/recipe-catalog/swiss-starter-catalog.json";
import type { ModuleId } from "../../../lib/modules";
import { buildPlanningStockSnapshot } from "../../../lib/planning-stock";
import { calculateProcurementPreview } from "../../../lib/server/modules/planning/procurement-calculation";
import type { PlannedMeal, Recipe, PlanningIngredient, ShoppingList, ProcurementRun, ProcurementPreview, ProcurementDecisions } from "../../../lib/types";
import { ingredient, recipe, session as initialSession } from "./fixtures";

type Call = { path: string; method: string; body: Record<string, unknown> | null; revision: string | undefined };
async function install(page: Page) {
  const calls: Call[] = [], unexpected: string[] = [], errors: string[] = [];
  const state = {
    session: structuredClone(initialSession), modules: ["recipes"] as ModuleId[],
    recipes: { a: [structuredClone(recipe)], b: [{ ...structuredClone(recipe), title: "Household B dinner" }] } as Record<string, Recipe[]>,
    ingredients: [structuredClone(ingredient)] as PlanningIngredient[], meals: [] as PlannedMeal[],
    imported: [] as { templateId: string; templateVersion: number; recipeId: string }[],
    failBook: false, failSave: false, failSearch: false,
    lists: [] as ShoppingList[], runs: [] as ProcurementRun[], preview: null as ProcurementPreview | null,
    stock: { readAt: "2026-11-09T00:00:00Z", catalog: [{ id: 7, referenceId: "00000000-0000-4000-8000-000000000007", name: "Rice catalog", unit: "g", category: "Pantry", createdAt: "2026-11-09", updatedAt: "2026-11-09" }],
      positions: [{ id: 1, standardItemId: 7, name: "Rice stock", storageZone: "Shelf", quantity: "200", unit: "g", bestBefore: null }] }

  };
  page.on("pageerror", error => errors.push(error.message));
  await page.route("**/api/**", async route => {
    const request = route.request(), url = new URL(request.url()), path = url.pathname, method = request.method();
    const body = request.postDataJSON() as Record<string, unknown> | null;
    const headers = request.headers(), revision = headers["x-monura-context"];
    calls.push({ path, method, body, revision });
    function json(payload: unknown, status = 200) { return route.fulfill({ status, contentType: "application/json", body: JSON.stringify(payload) }); }
    if (path === "/api/session" && method === "GET") return json(state.session);
    if (revision !== state.session.contextRevision || (method !== "GET" && headers["x-monura-csrf"] !== state.session.csrfToken)) {
      unexpected.push(`Wrong captured context: ${method} ${path}`); return json({ error: "Wrong test context" }, 409);
    }
    if (path === "/api/modules" && method === "GET") return json(actual.resolveEffectiveModuleManifest(state.modules));
    if (path === "/api/households/select" && method === "POST") {
      state.session.activeHousehold = state.session.households.find(row => row.id === body?.householdId)!;
      state.session.contextRevision = `synthetic-revision-${body?.householdId}-${calls.length}`;
      return json(state.session);
    }
    if (path === "/api/shopping-lists" && state.modules.includes("planning") && method === "GET") return json({ lists: state.lists });
    if (path === "/api/planning/procurement-runs" && state.modules.includes("planning")) {
      if (method === "GET") return json({ runs: state.runs, activeRunId: state.runs.find(row => row.status === "active")?.id ?? null });
      if (method === "POST") {
        const run: ProcurementRun = { id: "run1", startOn: String(body!.start_on), endOn: String(body!.end_on), shoppingListId: Number(body!.shopping_list_id), revision: 1, status: "active", createdAt: "2026-11-09", updatedAt: "2026-11-09" };
        state.runs.push(run); return json({run},201);
      }
    }
    if (path === "/api/recipes/pantry-stock" && method === "GET" && state.modules.includes("pantry")) return json({snapshot:buildPlanningStockSnapshot({ingredients:state.ingredients,...state.stock,scheduledOn:url.searchParams.get("scheduled_on")!,contextRevision:state.session.contextRevision})});
    if (/^\/api\/recipes\/ingredients\/[^/]+\/pantry-link$/.test(path) && state.modules.includes("pantry")) {
      const row = state.ingredients.find(row => path.split("/")[4] === row.id)!;
      row.revision++; row.pantryStandardItemId = method === "DELETE" ? null : Number(body!.standard_item_id); row.pantryReferenceId = method === "DELETE" ? null : String(body!.reference_id);
      return json({ingredient:row});
    }
    if (/^\/api\/planning\/procurement-runs\/[^/]+\/preview$/.test(path) && method === "POST" && state.modules.includes("pantry") && state.modules.includes("planning")) {
      const run = state.runs[0], list = state.lists[0], decisions: ProcurementDecisions = { expiryDecisions: [], purchaseDecisions: [] };
      const result = calculateProcurementPreview({run,shoppingList:{id:list.id,name:list.name},meals:state.meals,ingredients:state.ingredients,generated:[]},state.stock,decisions);
      state.preview = { id: "preview1", runId: run.id, runRevision: run.revision, shoppingList: {id:list.id,name:list.name}, contextRevision:state.session.contextRevision, contractVersion:1, createdAt:"2026-11-09T00:00:00Z", expiresAt:"9999-11-09T00:15:00Z", decisions, result };
      return json({preview:state.preview},201);
    }
    if (/^\/api\/planning\/procurement-runs\/[^/]+\/confirm$/.test(path) && method === "POST" && state.modules.includes("pantry") && state.modules.includes("planning")) {
      const p = state.preview!, list = state.lists[0], run = state.runs[0], line = p.result.lines[0];
      list.items = [{id:1,shoppingListId:list.id,name:line.name,amount:line.purchase!,unit:line.unit,details:"",notes:"",isChecked:false,source:"recipe_run",runId:run.id,ingredientId:line.ingredientId,structuredQuantity:line.purchase!,runStatus:"active",provenance:p.result.demand.ingredients[0].sources,createdAt:"2026-11-09",updatedAt:"2026-11-09"}];
      list.totalItems = 1; list.pendingItems = 1; run.revision++;
      return json({confirmation:{previewId:p.id,runId:run.id,runRevision:run.revision,shoppingListId:list.id,confirmedAt:"2026-11-09T00:01:00Z",stockReadAt:state.stock.readAt,createdItemIds:[1],updatedItemIds:[],removedItemIds:[],result:p.result,decisions:p.decisions}});
    }
    if (path === "/api/items" && method === "GET" && state.modules.includes("planning") && state.modules.includes("pantry")) return json({items:[]});
    const book = state.recipes[state.session.activeHousehold!.id];
    if (path === "/api/recipes" && method === "GET") {
      if (state.failBook) return json({ error: "Recipes temporarily unavailable" }, 503);
      const search = (url.searchParams.get("search") || "").toLowerCase(), archived = url.searchParams.get("archived");
      return json({ recipes: book.filter(row => (!search || row.title.toLowerCase().includes(search)) && (archived === "all" || row.archived === (archived === "true"))) });
    }
    if (path === "/api/recipes/ingredients" && method === "GET") return json({ ingredients: state.ingredients });
    if (path === "/api/recipes/ingredients" && method === "POST") {
      const added = { ...ingredient, id: `ingredient${state.ingredients.length}`, name: String(body!.name), unit: body!.unit as PlanningIngredient["unit"] };
      state.ingredients.push(added); return json({ ingredient: added }, 201);
    }
    if (path === "/api/recipes/starter-recipes" && method === "GET") return json({ catalog: { ...catalogData, imported: state.imported, links: [], householdIngredients: state.ingredients } });
    if (path === "/api/recipes/starter-recipes" && method === "POST") {
      const templates = catalogData.recipes.filter(row => (body!.template_ids as string[]).includes(row.id));
      const ids: string[] = [];
      for (const template of templates) {
        const saved = { ...structuredClone(recipe), id: template.id, title: template.title, instructions: template.instructions, sourceUrl: template.sourceUrl, baseServings: template.baseServings };
        book.push(saved); ids.push(saved.id); state.imported.push({ templateId: template.id, templateVersion: template.version, recipeId: saved.id });
      }
      return json({ result: { added: ids.length, skipped: 0, recipeIds: ids } });
    }
    if (path === "/api/recipes/sources/search" && method === "POST") return json({ search: {
      provider: "betty-bossi", engine: "brave", status: state.failSearch ? "unavailable" : "ok",
      message: state.failSearch ? "Synthetic search configuration unavailable" : undefined,
      results: state.failSearch ? [] : [{ title: "Synthetic Betty Bossi roast", url: "https://www.bettybossi.ch/de/rezepte/rezept/synthetic-roast-12345678/" }]
    } });
    if (path === "/api/recipes/import" && method === "POST") return json({ preview: {
      sourceUrl: body!.url, warnings: [], recipes: [{ title: "Imported rice", baseServings: "2", instructions: "Cook carefully.", attribution: "Synthetic source", warnings: [],
        ingredients: [{ original: "300 g Rice", name: "Rice", quantity: "300", unit: "g" }] }]
    } });
    const recipeMatch = path.match(/^\/api\/recipes\/(?!meals$|ingredients$|starter-recipes$|import$)([^/]+)$/);
    if ((path === "/api/recipes" && method === "POST") || path === "/api/recipes/import/confirm" || (recipeMatch && method === "PATCH")) {
      if (state.failSave) return json({ error: "Recipe changed. Refresh and try again.", code: "planning_conflict" }, 409);
      const old = recipeMatch ? book.find(row => row.id === recipeMatch[1]) : undefined;
      const saved: Recipe = { ...structuredClone(old || recipe), id: old?.id || `recipe${book.length}`, revision: (old?.revision || 0) + 1,
        title: String(body!.title ?? old?.title), baseServings: String(body!.base_servings ?? old?.baseServings), archived: (body!.archived ?? old?.archived ?? false) as boolean,
        instructions: String(body!.instructions ?? old?.instructions), sourceUrl: (body!.source_url ?? old?.sourceUrl ?? null) as string | null };
      if (body!.ingredients) saved.ingredients = (body!.ingredients as { ingredient_id: string; quantity: string | null; unit: Recipe["ingredients"][number]["unit"]; note: string }[]).map((line, index) => ({
        id: `line${index}`, ingredientId: line.ingredient_id, ingredientName: state.ingredients.find(row => row.id === line.ingredient_id)!.name, quantity: line.quantity, unit: line.unit, note: line.note
      }));
      if (old) book.splice(book.indexOf(old), 1, saved); else book.push(saved);
      return json({ recipe: saved }, old ? 200 : 201);
    }
    if (recipeMatch && method === "GET") return json({ recipe: book.find(row => row.id === recipeMatch[1]) });
    if (path === "/api/recipes/meals" && method === "GET") return json({ meals: state.meals.filter(meal => meal.scheduledOn >= url.searchParams.get("from")! && meal.scheduledOn <= url.searchParams.get("to")!) });
    if (path === "/api/recipes/meals" && method === "POST") {
      const source = book.find(row => row.id === body!.recipe_id)!;
      const meal: PlannedMeal = { id: `meal${state.meals.length}`, scheduledOn: String(body!.scheduled_on), targetServings: String(body!.target_servings), revision: 1, createdAt: "2026-11-09", updatedAt: "2026-11-09",
        recipeSnapshot: { schemaVersion: 1, recipeId: source.id, recipeRevision: source.revision, title: source.title, baseServings: source.baseServings, instructions: source.instructions, sourceUrl: source.sourceUrl, ingredients: structuredClone(source.ingredients) } };
      state.meals.push(meal); return json({ meal }, 201);
    }
    const mealMatch = path.match(/^\/api\/recipes\/meals\/([^/]+)(\/refresh-recipe)?$/);
    if (mealMatch) {
      const meal = state.meals.find(row => row.id === mealMatch[1])!;
      if (method === "DELETE") { state.meals = state.meals.filter(row => row !== meal); return json({ deleted: true }); }
      if (method === "PATCH") { meal.scheduledOn = String(body!.scheduled_on); meal.targetServings = String(body!.target_servings); meal.revision++; return json({ meal }); }
      if (method === "POST" && mealMatch[2]) {
        const source = book.find(row => row.id === meal.recipeSnapshot.recipeId)!;
        meal.recipeSnapshot = { ...meal.recipeSnapshot, title: source.title, recipeRevision: source.revision, ingredients: structuredClone(source.ingredients) };
        meal.revision++; return json({ meal });
      }
    }
    unexpected.push(`${method} ${path}`); return json({ error: "Unexpected test request" }, 500);
  });
  return { state, calls, unexpected, errors };
}
type UI = Awaited<ReturnType<typeof install>>;
const test = base.extend<{ ui: UI }>({ ui: async ({ page }, use) => {
  const ui = await install(page); await use(ui);
  expect(ui.unexpected).toEqual([]); expect(ui.errors).toEqual([]);
} });
async function fits(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
  const dialog = page.getByRole("dialog");
  if (await dialog.count()) {
    const box = await dialog.boundingBox(), viewport = page.viewportSize()!;
    expect(box!.x).toBeGreaterThanOrEqual(-1); expect(box!.x + box!.width).toBeLessThanOrEqual(viewport.width + 1);
    expect(box!.y).toBeGreaterThanOrEqual(-1); expect(box!.height).toBeLessThanOrEqual(viewport.height + 1);
  }
}

test("Recipes launcher, complete recipe editing, guarded tabs, scaling and archive work without foreign requests", async ({ page, ui }, info) => {
  await page.goto("/#home");
  const card = page.getByRole("region", { name: "Available modules" }).getByRole("article").filter({ has: page.getByRole("heading", { name: "Recipes", exact: true }) });
  await card.getByRole("button", { name: "Open module" }).click();
  await expect(page.getByRole("heading", { name: "Rice bowl", exact: true })).toBeVisible(); await fits(page);
  expect(ui.calls.filter(row => row.path === "/api/recipes/meals")).toHaveLength(0);
  await page.getByRole("button", { name: "New recipe", exact: true }).click();
  let editor = page.getByRole("dialog", { name: "New recipe", exact: true });
  await expect(editor.getByLabel("Recipe title")).toBeFocused();
  await editor.getByLabel("Recipe title").fill("Browser dinner");
  await editor.getByRole("combobox", { name: "Ingredient", exact: true }).selectOption(ingredient.id);
  await editor.getByLabel("Quantity", { exact: true }).fill("250");
  await fits(page); await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "Resume recipe draft" })).toBeFocused();
  await page.getByRole("tab", { name: "Recipe book" }).focus(); await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("tab", { name: "Week plan" })).toBeFocused();
  await expect(page.getByRole("heading", { name: "Plan meals for your household" })).toBeVisible(); await fits(page);
  await page.keyboard.press("ArrowLeft"); await page.getByRole("button", { name: "Resume recipe draft" }).click();
  editor = page.getByRole("dialog"); await expect(editor.getByLabel("Recipe title")).toHaveValue("Browser dinner");
  await editor.getByRole("button", { name: "Save recipe", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Browser dinner", exact: true })).toBeVisible();
  await page.getByLabel("View for servings").fill("4"); await expect(page.getByText("500 g", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Edit recipe", exact: true }).click();
  editor = page.getByRole("dialog"); await editor.getByLabel("Preparation").fill("Cook and serve.");
  await editor.getByRole("button", { name: "Save recipe", exact: true }).click();
  await expect(page.getByText("Cook and serve.", { exact: true })).toBeVisible();
  page.once("dialog", dialog => dialog.accept()); await page.getByRole("button", { name: "Archive recipe", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Browser dinner", exact: true })).toHaveCount(0);
  await page.getByLabel("Show recipes").selectOption("true"); await expect(page.getByRole("heading", { name: "Browser dinner", exact: true })).toBeVisible();
  page.once("dialog", dialog => dialog.accept()); await page.getByRole("button", { name: "Restore recipe", exact: true }).click();
  await expect(page.getByText("Recipe restored.", { exact: true })).toBeVisible();
  await page.getByLabel("Show recipes").selectOption("false");
  await page.getByRole("button", { name: /^Browser dinner 2 servings/ }).click();
  await expect(page.getByRole("heading", { name: "Browser dinner", exact: true })).toBeVisible();
  await page.evaluate(() => window.scrollTo(0, 0));
  await info.attach("recipes-book", { body: await page.screenshot({ fullPage: true }), contentType: "image/png" });
  expect(ui.calls.every(row => ["/api/session", "/api/modules"].includes(row.path) || row.path.startsWith("/api/recipes"))).toBe(true);
});

test("all 50 Swiss choices stay explicit and closed selection drafts survive", async ({ page, ui }, info) => {
  await page.goto("/#recipes"); await page.getByRole("button", { name: "Add Swiss starter recipes" }).click();
  let editor = page.getByRole("dialog"); await expect(editor.getByRole("checkbox")).toHaveCount(50);
  expect(ui.calls.filter(row => row.method !== "GET")).toHaveLength(0);
  await editor.getByRole("button", { name: "Select all available" }).click();
  await expect(editor.getByRole("button", { name: "Add selected recipes (50)" })).toBeEnabled();
  await editor.getByRole("button", { name: "Clear selection" }).click();
  await editor.getByRole("checkbox", { name: "Rösti mit Spiegelei", exact: true }).check();
  await fits(page); await page.keyboard.press("Escape");
  await page.getByRole("tab", { name: "Week plan" }).click(); await page.getByRole("tab", { name: "Recipe book" }).click();
  await page.getByRole("button", { name: "Add Swiss starter recipes" }).click(); editor = page.getByRole("dialog");
  await expect(editor.getByRole("checkbox", { name: "Rösti mit Spiegelei", exact: true })).toBeChecked();
  expect(ui.calls.filter(row => row.method !== "GET")).toHaveLength(0);
  await editor.getByRole("button", { name: "Add selected recipes (1)" }).click();
  await expect(page.getByRole("heading", { name: "Rösti mit Spiegelei", exact: true })).toBeVisible();
  expect(ui.calls.filter(row => row.method === "POST").map(row => row.body)).toEqual([{ catalog_version: 1, template_ids: [catalogData.recipes.find(row => row.title === "Rösti mit Spiegelei")!.id], resolutions: [] }]);
  await page.evaluate(() => window.scrollTo(0, 0));
  await info.attach("swiss-recipe", { body: await page.screenshot({ fullPage: true }), contentType: "image/png" });
});

test("Betty Bossi search shows indexed results in Monura and hands off to explicit review", async ({ page, ui }, info) => {
  await page.goto("/#recipes"); await page.getByRole("button", { name: "Search Betty Bossi", exact: true }).click();
  const editor = page.getByRole("dialog");
  await editor.getByLabel("Betty Bossi search").fill("Schweinebraten");
  expect(ui.calls.some(row => row.path === "/api/recipes/sources/search")).toBe(false);
  await editor.getByRole("checkbox", { name: /I agree to follow/ }).check();
  await editor.getByRole("button", { name: "Find Betty Bossi recipes" }).click();
  await expect(editor.getByText("Synthetic Betty Bossi roast", { exact: true })).toBeVisible();
  expect(ui.calls.filter(row => row.path === "/api/recipes/sources/search").map(row => row.body)).toEqual([{ provider: "betty-bossi", query: "Schweinebraten", terms_accepted: true }]);
  await fits(page); await info.attach("betty-bossi-search", { body: await page.screenshot(), contentType: "image/png" });
  await editor.getByRole("button", { name: "Use recipe link" }).click();
  await expect(editor.getByLabel("Recipe page URL")).toHaveValue("https://www.bettybossi.ch/de/rezepte/rezept/synthetic-roast-12345678/");
  expect(ui.calls.some(row => row.path === "/api/recipes/import")).toBe(false);
  await editor.getByRole("button", { name: "Read recipe source" }).click();
  await expect(editor.getByLabel("Recipe title")).toHaveValue("Imported rice");
  expect(ui.calls.some(row => row.path.endsWith("/confirm"))).toBe(false);
  ui.state.failSearch = true; await editor.getByRole("button", { name: "Find Betty Bossi recipes" }).click();
  await expect(editor.getByRole("alert")).toContainText("Synthetic search configuration unavailable");
  await expect(editor.getByLabel("Recipe title")).toHaveValue("Imported rice");
  await page.keyboard.press("Escape"); await page.getByRole("button", { name: "Resume URL import" }).click();
  await expect(page.getByRole("dialog").getByLabel("Recipe title")).toHaveValue("Imported rice");
  await expect(page.getByText("Synthetic Betty Bossi roast", { exact: true })).toHaveCount(0);
});

test("URL import keeps source content unconfirmed until identity and review are explicit", async ({ page, ui }, info) => {
  await page.goto("/#recipes"); await page.getByRole("button", { name: "Import recipe from URL", exact: true }).click();
  let editor = page.getByRole("dialog"); await editor.getByLabel("Recipe page URL").fill("https://recipes.example.invalid/dinner");
  await editor.getByRole("button", { name: "Read recipe source" }).click();
  await expect(editor.getByLabel("Recipe title")).toHaveValue("Imported rice");
  await expect(editor.getByLabel("Ingredient identity")).toHaveValue("");
  await expect(editor.getByRole("button", { name: "Save reviewed recipe" })).toBeDisabled();
  expect(ui.calls.some(row => row.path.endsWith("/confirm"))).toBe(false);
  await editor.getByLabel("Ingredient identity").selectOption(ingredient.id);
  await fits(page); await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Resume URL import" }).click(); editor = page.getByRole("dialog");
  await expect(editor.getByLabel("Ingredient identity")).toHaveValue(ingredient.id);
  await editor.getByRole("checkbox", { name: /I reviewed/ }).check();
  await info.attach("url-import-review", { body: await page.screenshot(), contentType: "image/png" });
  await editor.getByRole("button", { name: "Save reviewed recipe" }).click();
  await expect(page.getByRole("heading", { name: "Imported rice", exact: true })).toBeVisible();
  expect(ui.calls.filter(row => row.path.endsWith("/confirm"))).toHaveLength(1);
});

test("weekly meals preserve snapshots until review, then move and remove explicitly", async ({ page, ui }, info) => {
  await page.goto("/#recipes"); await page.getByRole("tab", { name: "Week plan" }).click();
  await page.getByLabel("Week containing").fill("2027-01-01"); await page.getByRole("button", { name: "Plan a meal", exact: true }).click();
  let editor = page.getByRole("dialog"); await editor.getByRole("combobox", { name: "Recipe", exact: true }).selectOption(recipe.id);
  await editor.getByLabel("Target servings").fill("4"); await expect(editor.getByText("600 g", { exact: true })).toBeVisible();
  await fits(page); await editor.getByRole("button", { name: "Save meal" }).click();
  await expect(page.getByRole("article", { name: "Rice bowl on 2026-12-28", exact: true })).toBeVisible();
  ui.state.recipes.a[0] = { ...ui.state.recipes.a[0], title: "Updated bowl", revision: 2, ingredients: [{ ...recipe.ingredients[0], quantity: "400" }] };
  await page.getByRole("button", { name: "Edit meal" }).click(); editor = page.getByRole("dialog");
  await expect(editor.getByText("Rice bowl", { exact: true })).toBeVisible();
  await editor.getByRole("button", { name: "Review current recipe" }).click();
  await expect(editor.getByText("Updated bowl · revision 2", { exact: true })).toBeVisible();
  expect(ui.calls.some(row => row.path.endsWith("/refresh-recipe"))).toBe(false);
  page.once("dialog", dialog => dialog.accept()); await editor.getByRole("button", { name: "Use reviewed recipe version" }).click();
  await expect(page.getByRole("article", { name: "Updated bowl on 2026-12-28", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Edit meal" }).click(); editor = page.getByRole("dialog");
  await editor.getByLabel("Meal date").fill("2027-01-04"); await editor.getByRole("button", { name: "Save meal" }).click();
  await page.getByRole("button", { name: "Next week" }).click();
  await expect(page.getByRole("article", { name: "Updated bowl on 2027-01-04", exact: true })).toBeVisible(); await fits(page);
  await page.evaluate(() => window.scrollTo(0, 0));
  await info.attach("recipes-week", { body: await page.screenshot({ fullPage: true }), contentType: "image/png" });
  page.once("dialog", dialog => dialog.accept()); await page.getByRole("button", { name: "Remove meal" }).click();
  await expect(page.getByRole("article")).toHaveCount(0);
  expect(ui.calls.every(row => ["/api/session", "/api/modules"].includes(row.path) || row.path.startsWith("/api/recipes"))).toBe(true);
});

test("module and household switches guard closed drafts; recipe failures leave shopping usable", async ({ page, ui }) => {
  ui.state.modules = ["recipes", "planning"];
  await page.goto("/#recipes"); await page.getByRole("button", { name: "New recipe", exact: true }).click();
  await page.getByLabel("Recipe title").fill("Private draft"); await page.keyboard.press("Escape");
  page.once("dialog", dialog => dialog.dismiss()); await page.evaluate(() => { location.hash = "planning"; });
  await expect(page).toHaveURL(/#recipes$/); await expect(page.getByRole("button", { name: "Resume recipe draft" })).toBeVisible();
  page.once("dialog", dialog => dialog.dismiss()); await page.getByLabel("Household", { exact: true }).selectOption("b");
  expect(ui.calls.filter(row => row.path === "/api/households/select")).toHaveLength(0);
  page.once("dialog", dialog => dialog.accept()); await page.getByLabel("Household", { exact: true }).selectOption("b");
  await expect(page.getByRole("heading", { name: "Household B dinner", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Resume recipe draft" })).toHaveCount(0);
  ui.state.failBook = true; await page.getByRole("button", { name: "Refresh recipes" }).click();
  await expect(page.getByRole("alert")).toContainText("Recipes temporarily unavailable");
  await page.evaluate(() => { location.hash = "planning"; });
  await expect(page.getByText("No shopping lists yet.", { exact: true })).toBeVisible();
  await expect(page.getByRole("tab", { name: "Week plan" })).toHaveCount(0);
  await expect(page.getByRole("tab", { name: "Recipe book" })).toHaveCount(0);
});


test("Recipes plus Pantry links only after explicit confirmation and never requests Planning", async ({page,ui}) => {
  ui.state.modules = ["recipes","pantry"];
  await page.goto("/#recipes"); await page.getByRole("tab",{name:"Week plan"}).click();
  await expect(page.getByRole("region",{name:"Meal shopping integration"})).toHaveCount(0);
  await page.getByRole("button",{name:"Review ingredient stock"}).click();
  await expect(page.getByText("No confirmed Pantry link",{exact:true})).toBeVisible();
  await page.getByRole("button",{name:"Link Pantry item",exact:true}).click();
  const editor = page.getByRole("dialog");
  await editor.getByRole("combobox",{name:"Pantry item"}).selectOption(ui.state.stock.catalog[0].referenceId);
  expect(ui.calls.filter(row => row.method === "PUT")).toHaveLength(0);
  await fits(page); await page.keyboard.press("Escape");
  await page.getByRole("button",{name:"Resume stock link draft"}).click();
  await expect(editor.getByRole("combobox",{name:"Pantry item"})).toHaveValue(ui.state.stock.catalog[0].referenceId);
  await editor.getByRole("button",{name:"Confirm stock link"}).click();
  await expect(page.getByText("Eligible stock: 200 g",{exact:true})).toBeVisible();
  expect(ui.calls.filter(row => row.method === "PUT")).toHaveLength(1);
  expect(ui.calls.some(row => row.path.startsWith("/api/planning/") || row.path.startsWith("/api/shopping-"))).toBe(false);
});

test("three-owner meal shopping review names its target and persists only after explicit confirmation", async ({page,ui},info) => {
  ui.state.modules = ["recipes","planning","pantry"];
  ui.state.lists = [{id:1,name:"Weekly shopping",notes:"",items:[],totalItems:0,pendingItems:0,checkedItems:0,createdAt:"2026-11-09",updatedAt:"2026-11-09"}];
  ui.state.ingredients[0] = {...ui.state.ingredients[0],pantryStandardItemId:7,pantryReferenceId:ui.state.stock.catalog[0].referenceId};
  await page.goto("/#recipes"); await page.getByRole("tab",{name:"Week plan"}).click();
  await page.getByRole("button",{name:"Plan a meal",exact:true}).click();
  let editor = page.getByRole("dialog"); await editor.getByRole("combobox",{name:"Recipe",exact:true}).selectOption(recipe.id);
  await editor.getByRole("button",{name:"Save meal"}).click(); await expect(editor).toHaveCount(0);
  await page.getByRole("button",{name:"Start procurement run"}).click(); editor = page.getByRole("dialog");
  await editor.getByRole("combobox",{name:"Target shopping list"}).selectOption("1");
  await editor.getByRole("button",{name:"Save procurement run"}).click(); await expect(page.getByText("Active run",{exact:true})).toBeVisible();
  expect(ui.calls.some(row => row.path.endsWith("/preview") || row.path.endsWith("/confirm"))).toBe(false);
  await page.getByRole("button",{name:"Preview shopping needs"}).click(); editor = page.getByRole("dialog");
  await expect(editor.getByText("Target shopping list: Weekly shopping",{exact:true})).toBeVisible();
  await expect(editor.getByRole("button",{name:"Confirm shopping update"})).toBeEnabled();
  expect(ui.state.lists[0].items).toEqual([]); await fits(page);
  await info.attach("three-owner-shopping-review",{body:await page.screenshot(),contentType:"image/png"});
  await editor.getByRole("button",{name:"Confirm shopping update"}).click();
  await expect(editor.getByText("Shopping list updated",{exact:true})).toBeVisible();
  expect(ui.state.lists[0].items[0].amount).toBe("100");
  expect(ui.calls.filter(row => row.path.endsWith("/confirm"))).toHaveLength(1);
  await page.keyboard.press("Escape"); await page.evaluate(() => {location.hash="planning";});
  await expect(page.getByText(/From meal planning/)).toBeVisible();
});
