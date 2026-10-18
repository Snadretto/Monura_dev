import { randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import * as planning from "@/lib/server/modules/planning/service";
import { queryHouseholdDatabase, type HouseholdContext } from "@/lib/server/households/context";
import { createSession, getActiveSession, removeSession, selectSessionHousehold } from "@/lib/server/auth";
import { KEYCLOAK_REDIRECT_URI } from "@/lib/server/config";
import { scaleRecipeQuantity, quantityDecimal } from "@/lib/quantities";
import * as mealsRoute from "@/app/api/planning/meals/route";
import * as mealRoute from "@/app/api/planning/meals/[id]/route";
import * as refreshRoute from "@/app/api/planning/meals/[id]/refresh-recipe/route";
import * as runsRoute from "@/app/api/planning/procurement-runs/route";
import * as runRoute from "@/app/api/planning/procurement-runs/[id]/route";
import * as closeRoute from "@/app/api/planning/procurement-runs/[id]/close/route";
import * as cancelRoute from "@/app/api/planning/procurement-runs/[id]/cancel/route";
import { postgresPantryPlanningFixture } from "./helpers/postgres-pantry-planning-fixture";
const describePg = process.env.MONURA_TEST_DATABASE_URL ? describe.sequential : describe.skip;
const params = (id: string) => ({ params: Promise.resolve({ id }) });
describePg("household meals, snapshots and one active procurement run", () => {
  let f: Awaited<ReturnType<typeof postgresPantryPlanningFixture>>;
  const sessions: string[] = [];
  beforeAll(async () => { f = await postgresPantryPlanningFixture(["planning"]); });
  beforeEach(async () => { sessions.splice(0).forEach(removeSession); await f.reset(); });
  afterAll(async () => { sessions.forEach(removeSession); await f?.close(); });
  const run = <T>(work: (context: HouseholdContext) => Promise<T>, household?: string) => f.run(household ?? f.a, "planning", work);
  async function seed(household?: string) { return run(async context => {
    const ingredient = await planning.createPlanningIngredient(context, { name: "Rice", unit: "g" });
    const recipe = await planning.createRecipe(context, { title: "Rice bowl", base_servings: "2", instructions: "Cook", ingredients: [{ ingredient_id: ingredient.id, quantity: "300", unit: "g", note: "Rinse" }] });
    const list = await planning.createShoppingList(context, { name: "Shopping" });
    return { ingredient, recipe, list };
  }, household); }
  const mealInput = (id: string, date = "2026-10-19") => ({ recipe_id: id, scheduled_on: date, target_servings: "4" });
  async function start(listId: number) { return run(context => planning.createProcurementRun(context, { start_on: "2026-10-19", end_on: "2026-11-01", shopping_list_id: listId })); }

  it("stores ordered snapshots and multiple meals on a date with exact scaling", async () => {
    const { ingredient, recipe } = await seed();
    const salt = await run(context => planning.createPlanningIngredient(context, { name: "Salt", unit: "g" }));
    await run(context => planning.updateRecipe(context, recipe.id, { expected_revision: 1, ingredients: [
      { ingredient_id: ingredient.id, quantity: "300", unit: "g", note: "Rinse" }, { ingredient_id: salt.id, quantity: null, unit: null, note: "to taste" }
    ] }));
    const first = (await run(context => planning.createPlannedMeal(context, mealInput(recipe.id))))!;
    const second = (await run(context => planning.createPlannedMeal(context, mealInput(recipe.id))))!;
    expect(first).toMatchObject({ scheduledOn: "2026-10-19", targetServings: "4", revision: 1, recipeSnapshot: { schemaVersion: 1, recipeRevision: 2, ingredients: [{ quantity: "300" }, { quantity: null, unit: null, note: "to taste" }] } });
    expect(quantityDecimal(scaleRecipeQuantity(first.recipeSnapshot.ingredients[0].quantity, "g", first.recipeSnapshot.baseServings, first.targetServings))).toBe("600");
    expect((await run(context => planning.fetchPlannedMeals(context, "2026-10-19", "2026-10-25"))).map(meal => meal.id)).toEqual([first.id, second.id]);
    expect(first).not.toHaveProperty("householdId");
  });

  it("preserves snapshots after edits/archive and replaces them only with both reviewed revisions", async () => {
    const { ingredient, recipe } = await seed();
    const meal = (await run(context => planning.createPlannedMeal(context, mealInput(recipe.id))))!;
    await run(context => planning.updatePlanningIngredient(context, ingredient.id, { expected_revision: 1, name: "Brown rice" }));
    await run(context => planning.updateRecipe(context, recipe.id, { expected_revision: 1, title: "New bowl", ingredients: [{ ingredient_id: ingredient.id, quantity: "400", unit: "g", note: "" }] }));
    expect(await run(context => planning.getPlannedMeal(context, meal.id))).toEqual(meal);
    await expect(run(context => planning.refreshPlannedMeal(context, meal.id, { expected_revision: 1, expected_recipe_revision: 1 }))).rejects.toThrow("changed");
    const refreshed = await run(context => planning.refreshPlannedMeal(context, meal.id, { expected_revision: 1, expected_recipe_revision: 2 }));
    expect(refreshed).toMatchObject({ revision: 2, targetServings: "4", recipeSnapshot: { recipeRevision: 2, title: "New bowl", ingredients: [{ ingredientName: "Brown rice", quantity: "400" }] } });
    await run(context => planning.updateRecipe(context, recipe.id, { expected_revision: 2, archived: true }));
    expect(await run(context => planning.getPlannedMeal(context, meal.id))).toEqual(refreshed);
    await expect(run(context => planning.createPlannedMeal(context, mealInput(recipe.id)))).rejects.toThrow("Restore");
    await expect(run(context => planning.refreshPlannedMeal(context, meal.id, { expected_revision: 2, expected_recipe_revision: 3 }))).rejects.toThrow("Restore");
    expect(await run(context => planning.updatePlannedMeal(context, meal.id, { expected_revision: 2, target_servings: "3" }))).toMatchObject({ revision: 3, targetServings: "3" });
  });

  it("protects ingredient identity/dimension even after it disappears from the live recipe", async () => {
    const { ingredient, recipe } = await seed();
    const meal = (await run(context => planning.createPlannedMeal(context, mealInput(recipe.id))))!;
    const other = await run(context => planning.createPlanningIngredient(context, { name: "Water", unit: "ml" }));
    await run(context => planning.updateRecipe(context, recipe.id, { expected_revision: 1, ingredients: [{ ingredient_id: other.id, quantity: "100", unit: "ml" }] }));
    await expect(run(context => planning.deletePlanningIngredient(context, ingredient.id, { expected_revision: 1 }))).rejects.toThrow("planned meals");
    await expect(run(context => planning.updatePlanningIngredient(context, ingredient.id, { expected_revision: 1, unit: "ml" }))).rejects.toThrow("planned meals");
    await expect(f.pool.query("UPDATE planning_ingredients SET unit='ml',dimension='volume' WHERE id=$1", [ingredient.id])).rejects.toMatchObject({ code: "23503" });
    await expect(f.pool.query("DELETE FROM planning_recipes WHERE id=$1", [recipe.id])).rejects.toMatchObject({ code: "23503" });
    await run(context => planning.deletePlannedMeal(context, meal.id, { expected_revision: 1 }));
    expect(await run(context => planning.deletePlanningIngredient(context, ingredient.id, { expected_revision: 1 }))).toBe(true);
  });

  it("invalidates run revisions for entering/leaving dates, refreshes and deletions, across both weeks", async () => {
    const { recipe, list } = await seed();
    const active = await start(list.id), previewRevision = active.revision;
    const meal = (await run(context => planning.createPlannedMeal(context, mealInput(recipe.id, "2026-10-18"))))!;
    expect((await run(context => planning.fetchProcurementRuns(context)))[0].revision).toBe(1);
    await run(context => planning.updatePlannedMeal(context, meal.id, { expected_revision: 1, scheduled_on: "2026-10-27" }));
    expect((await run(context => planning.fetchProcurementRuns(context)))[0].revision).toBe(2);
    await expect(run(context => planning.updateProcurementRun(context, active.id, { expected_revision: previewRevision, end_on: "2026-11-08" }))).rejects.toThrow("changed");
    await run(context => planning.updateRecipe(context, recipe.id, { expected_revision: 1, title: "Updated recipe" }));
    expect((await run(context => planning.fetchProcurementRuns(context)))[0].revision).toBe(2);
    await run(context => planning.refreshPlannedMeal(context, meal.id, { expected_revision: 2, expected_recipe_revision: 2 }));
    expect((await run(context => planning.fetchProcurementRuns(context)))[0].revision).toBe(3);
    await run(context => planning.updatePlannedMeal(context, meal.id, { expected_revision: 3, scheduled_on: "2026-11-02" }));
    expect((await run(context => planning.fetchProcurementRuns(context)))[0].revision).toBe(4);
    await run(context => planning.deletePlannedMeal(context, meal.id, { expected_revision: 4 }));
    expect((await run(context => planning.fetchProcurementRuns(context)))[0].revision).toBe(4);
    const included = (await run(context => planning.createPlannedMeal(context, mealInput(recipe.id))))!;
    await run(context => planning.deletePlannedMeal(context, included.id, { expected_revision: 1 }));
    expect((await run(context => planning.fetchProcurementRuns(context)))[0].revision).toBe(6);
  });

  it("serializes concurrent meal writes and active run creation", async () => {
    const { recipe, list } = await seed();
    const created = await Promise.allSettled([start(list.id), start(list.id)]);
    expect(created.filter(result => result.status === "fulfilled")).toHaveLength(1);
    const meal = (await run(context => planning.createPlannedMeal(context, mealInput(recipe.id))))!;
    const writes = await Promise.allSettled(["3", "5"].map(target_servings => run(context => planning.updatePlannedMeal(context, meal.id, { expected_revision: 1, target_servings }))));
    expect(writes.filter(result => result.status === "fulfilled")).toHaveLength(1);
    expect((await run(context => planning.getPlannedMeal(context, meal.id)))?.revision).toBe(2);
    expect((await run(context => planning.fetchProcurementRuns(context)))[0].revision).toBe(3);
    await expect(f.pool.query("INSERT INTO planning_procurement_runs(id,household_id,start_on,end_on,shopping_list_id,created_at,updated_at) VALUES($1,$2,'2026-10-19','2026-10-25',$3,'x','x')", [randomUUID(), f.a, list.id])).rejects.toMatchObject({ code: "23505" });
  });

  it("protects the active target list, permits terminal history cleanup and requires explicit closure", async () => {
    const { list } = await seed(); const active = await start(list.id);
    await expect(run(context => planning.deleteShoppingList(context, list.id))).rejects.toThrow("Close or cancel");
    await expect(run(context => planning.finishProcurementRun(context, active.id, { expected_revision: 1 }, "closed"))).rejects.toThrow("confirmed");
    await run(context => planning.finishProcurementRun(context, active.id, { expected_revision: 1, inventory_reconciled: true }, "closed"));
    await expect(run(context => planning.updateProcurementRun(context, active.id, { expected_revision: 2, end_on: "2026-11-08" }))).rejects.toThrow();
    expect(await run(context => planning.deleteShoppingList(context, list.id))).toBe(true);
    expect((await run(context => planning.fetchProcurementRuns(context)))[0]).toMatchObject({ status: "closed", shoppingListId: null });
    const nextList = await run(context => planning.createShoppingList(context, { name: "Next trip" }));
    const next = await start(nextList.id);
    await run(context => planning.finishProcurementRun(context, next.id, { expected_revision: 1, remove_open_generated: true }, "cancelled"));
    expect(await run(context => planning.getShoppingList(context, nextList.id))).not.toBeNull();
  });

  it("isolates all new records and rejects foreign composite references", async () => {
    const a = await seed(), b = await seed(f.b);
    const foreignMeal = (await run(context => planning.createPlannedMeal(context, mealInput(b.recipe.id)), f.b))!;
    const foreignRun = await run(context => planning.createProcurementRun(context, { start_on: "2026-10-19", end_on: "2026-10-25", shopping_list_id: b.list.id }), f.b);
    expect(await run(context => planning.fetchPlannedMeals(context, "2026-10-19", "2026-10-25"))).toEqual([]);
    expect(await run(context => planning.getPlannedMeal(context, foreignMeal.id))).toBeNull();
    expect(await run(context => planning.updatePlannedMeal(context, foreignMeal.id, { expected_revision: 1, target_servings: "3" }))).toBeNull();
    expect(await run(context => planning.deletePlannedMeal(context, foreignMeal.id, { expected_revision: 1 }))).toBe(false);
    expect(await run(context => planning.refreshPlannedMeal(context, foreignMeal.id, { expected_revision: 1, expected_recipe_revision: 1 }))).toBeNull();
    expect(await run(context => planning.createPlannedMeal(context, mealInput(b.recipe.id)))).toBeNull();
    expect(await run(context => planning.updateProcurementRun(context, foreignRun.id, { expected_revision: 1, end_on: "2026-10-26" }))).toBeNull();
    await expect(run(context => planning.createProcurementRun(context, { start_on: "2026-10-19", end_on: "2026-10-25", shopping_list_id: b.list.id }))).rejects.toThrow("existing shopping list");
    const meal = (await run(context => planning.createPlannedMeal(context, mealInput(a.recipe.id))))!;
    await expect(f.pool.query("UPDATE planning_meals SET recipe_id=$1 WHERE id=$2", [b.recipe.id, meal.id])).rejects.toMatchObject({ code: "23503" });
    await expect(f.pool.query("UPDATE planning_meal_ingredients SET ingredient_id=$1 WHERE meal_id=$2", [b.ingredient.id, meal.id])).rejects.toMatchObject({ code: "23503" });
    for (const table of ["planning_meals", "planning_meal_ingredients", "planning_procurement_runs"]) expect((await run(context => queryHouseholdDatabase(context, "planning", `SELECT id FROM ${table} WHERE household_id=$1`, [f.b]))).rows).toEqual([]);
  });

  it("rolls back snapshot replacement and run invalidation after an injected line failure", async () => {
    const { recipe, list } = await seed(); await start(list.id);
    const meal = (await run(context => planning.createPlannedMeal(context, mealInput(recipe.id))))!;
    await run(context => planning.updateRecipe(context, recipe.id, { expected_revision: 1, title: "Changed" }));
    await f.pool.query("CREATE FUNCTION fail_meal_line() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'synthetic meal failure'; END $$");
    await f.pool.query("CREATE TRIGGER fail_meal_line BEFORE INSERT ON planning_meal_ingredients FOR EACH ROW EXECUTE FUNCTION fail_meal_line()");
    await expect(run(context => planning.refreshPlannedMeal(context, meal.id, { expected_revision: 1, expected_recipe_revision: 2 }))).rejects.toThrow("synthetic meal failure");
    expect(await run(context => planning.getPlannedMeal(context, meal.id))).toEqual(meal);
    expect((await run(context => planning.fetchProcurementRuns(context)))[0].revision).toBe(2);
  });

  it("rolls back meal edits and deletion if invalidating the run fails", async () => {
    const { recipe, list } = await seed();
    const meal = (await run(context => planning.createPlannedMeal(context, mealInput(recipe.id))))!;
    await start(list.id);
    await f.pool.query("CREATE FUNCTION reject_run_revision() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'synthetic revision failure'; END $$");
    await f.pool.query("CREATE TRIGGER reject_run_revision BEFORE UPDATE ON planning_procurement_runs FOR EACH ROW EXECUTE FUNCTION reject_run_revision()");
    await expect(run(context => planning.updatePlannedMeal(context, meal.id, { expected_revision: 1, target_servings: '5' }))).rejects.toThrow("synthetic revision failure");
    expect(await run(context => planning.getPlannedMeal(context, meal.id))).toEqual(meal);
    await expect(run(context => planning.deletePlannedMeal(context, meal.id, { expected_revision: 1 }))).rejects.toThrow("synthetic revision failure");
    expect(await run(context => planning.getPlannedMeal(context, meal.id))).toEqual(meal);
    expect((await run(context => planning.fetchProcurementRuns(context)))[0].revision).toBe(1);
  });

  it("checks the 1000-meal cap when starting, extending, adding or moving into a run", async () => {
    const { recipe, list } = await seed();
    await f.pool.query(`INSERT INTO planning_meals(id,household_id,recipe_id,scheduled_on,target_servings,recipe_revision,title,base_servings,created_at,updated_at)
      SELECT md5('synthetic-'||n)::uuid,$1,$2,'2026-10-19',2,1,'Fixture',2,'x','x' FROM generate_series(1,1000) n`, [f.a, recipe.id]);
    const active = await start(list.id);
    await expect(run(context => planning.createPlannedMeal(context, mealInput(recipe.id)))).rejects.toThrow("1000");
    const outside = (await run(context => planning.createPlannedMeal(context, mealInput(recipe.id, "2026-11-02"))))!;
    await expect(run(context => planning.updatePlannedMeal(context, outside.id, { expected_revision: 1, scheduled_on: "2026-10-20" }))).rejects.toThrow("1000");
    await expect(run(context => planning.updateProcurementRun(context, active.id, { expected_revision: 1, end_on: "2026-11-02" }))).rejects.toThrow("1000");
    await run(context => planning.finishProcurementRun(context, active.id, { expected_revision: 1, remove_open_generated: true }, "cancelled"));
    await expect(run(context => planning.createProcurementRun(context, { start_on: "2026-10-19", end_on: "2026-11-02", shopping_list_id: list.id }))).rejects.toThrow("1000");
  });

  it("validates dates, finite ranges and scaled bounds before persisting", async () => {
    const { recipe } = await seed();
    await expect(run(context => planning.createPlannedMeal(context, { ...mealInput(recipe.id), scheduled_on: "2026-02-29" }))).rejects.toThrow("valid calendar");
    await run(context => planning.updateRecipe(context, recipe.id, { expected_revision: 1, base_servings: "0.001", ingredients: [{ ingredient_id: recipe.ingredients[0].ingredientId, quantity: "1000000", unit: "kg" }] }));
    await expect(run(context => planning.createPlannedMeal(context, { ...mealInput(recipe.id), target_servings: "1000" }))).rejects.toThrow("1000000000000");
    expect(await run(context => planning.fetchPlannedMeals(context, "2026-01-01", "2026-12-31"))).toEqual([]);
    for (const date of ["2026-12-31", "2027-01-01", "2000-02-29", "9999-12-31"]) {
      const meal = await run(context => planning.createPlannedMeal(context, { ...mealInput(recipe.id, date), target_servings: "0.001" }));
      expect(meal?.scheduledOn).toBe(date);
    }
  });

  it("serves admitted private HTTP meal/run CRUD, rejects foreign/stale payloads and enforces CSRF", async () => {
    const { recipe, list } = await seed();
    const sessionId = await createSession({ access_token: "synthetic", expires_in: 3600 }, { username: "both", displayName: "Synthetic", email: "member@example.invalid" }, { issuer: f.issuer, subject: "both" }, "nonce");
    sessions.push(sessionId); await selectSessionHousehold(sessionId, f.a, (await getActiveSession(sessionId)).session!.revision);
    const origin = new URL(KEYCLOAK_REDIRECT_URI).origin;
    async function request(path: string, method = "GET", body?: unknown, overrides: Record<string, string> = {}) {
      const session = (await getActiveSession(sessionId)).session!;
      return new NextRequest(origin + path, { method, headers: { cookie: `monura_session=${sessionId}`, origin, "content-type": "application/json", "X-Monura-Context": session.revision, "X-Monura-CSRF": session.csrfToken, ...overrides }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    }
    const response = await mealsRoute.POST(await request("/api/planning/meals", "POST", mealInput(recipe.id)));
    expect(response.status).toBe(201); expect(response.headers.get("cache-control")).toBe("private, no-store"); expect(response.headers.get("vary")).toBe("Cookie");
    const meal = (await response.json()).meal;
    expect((await mealsRoute.GET(await request("/api/planning/meals?from=2026-10-19&to=2026-10-25"))).status).toBe(200);
    expect((await mealRoute.GET(await request(`/api/planning/meals/${meal.id}`), params(meal.id))).status).toBe(200);
    expect((await mealRoute.PATCH(await request(`/api/planning/meals/${meal.id}`, "PATCH", { expected_revision: 1, target_servings: "5" }), params(meal.id))).status).toBe(200);
    const stale = await mealRoute.PATCH(await request(`/api/planning/meals/${meal.id}`, "PATCH", { expected_revision: 1, target_servings: "5" }), params(meal.id));
    expect(stale.status).toBe(409); expect((await stale.json()).code).toBe("planning_conflict");
    expect((await refreshRoute.POST(await request(`/api/planning/meals/${meal.id}/refresh-recipe`, "POST", { expected_revision: 2, expected_recipe_revision: 1 }), params(meal.id))).status).toBe(200);
    const runResponse = await runsRoute.POST(await request("/api/planning/procurement-runs", "POST", { start_on: "2026-10-19", end_on: "2026-10-25", shopping_list_id: list.id }));
    const active = (await runResponse.json()).run; expect(runResponse.status).toBe(201);
    expect((await runsRoute.GET(await request("/api/planning/procurement-runs"))).status).toBe(200);
    expect((await runRoute.PATCH(await request("/api/planning/procurement-runs/" + active.id, "PATCH", { expected_revision: 1, end_on: "2026-11-01" }), params(active.id))).status).toBe(200);
    expect((await closeRoute.POST(await request("/api/planning/procurement-runs/" + active.id + "/close", "POST", { expected_revision: 2, inventory_reconciled: true }), params(active.id))).status).toBe(200);
    const next = await start(list.id);
    expect((await cancelRoute.POST(await request("/api/planning/procurement-runs/" + next.id + "/cancel", "POST", { expected_revision: 1, remove_open_generated: true }), params(next.id))).status).toBe(200);
    expect((await mealRoute.DELETE(await request(`/api/planning/meals/${meal.id}`, "DELETE", { expected_revision: 3 }), params(meal.id))).status).toBe(200);
    expect((await mealRoute.GET(await request("/api/planning/meals/" + meal.id), params(meal.id))).status).toBe(404);
    expect((await mealsRoute.POST(await request("/api/planning/meals", "POST", mealInput(recipe.id), { "X-Monura-CSRF": "wrong" }))).status).toBe(403);
    expect((await mealsRoute.POST(await request("/api/planning/meals", "POST", { ...mealInput(recipe.id), recipe_snapshot: {} }))).status).toBe(400);
  });
});
