// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import React from "react";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { WeeklyPlanner } from "@/components/modules/planning/weekly-planner";
import { PlanningApp } from "@/components/modules/planning/planning-app";
import { createHouseholdDraftGuard } from "@/lib/client/household-drafts";
import type { PlannedMeal, ProcurementRun, Recipe, ShoppingList } from "@/lib/types";
const recipe: Recipe = { id: "00000000-0000-4000-8000-000000000001", title: "Rice bowl", baseServings: "2", instructions: "Cook slowly.", sourceUrl: null, archived: false, revision: 1, createdAt: "2026-10-18", updatedAt: "2026-10-18", ingredients: [{ id: "line1", ingredientId: "rice", ingredientName: "Rice", quantity: "300", unit: "g", note: "Rinse" }] };
const list: ShoppingList = { id: 1, name: "Weekly trip", notes: "", totalItems: 0, checkedItems: 0, pendingItems: 0, createdAt: "2026-10-18", updatedAt: "2026-10-18", items: [] };
const makeMeal = (id = "meal1", scheduledOn = "2026-12-28"): PlannedMeal => ({ id, scheduledOn, targetServings: "4", revision: 1, createdAt: "2026-10-18", updatedAt: "2026-10-18", recipeSnapshot: { schemaVersion: 1, recipeId: recipe.id, recipeRevision: 1, title: recipe.title, baseServings: "2", instructions: recipe.instructions, sourceUrl: null, ingredients: structuredClone(recipe.ingredients) } });
const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });
function fixture(initial: PlannedMeal[] = []) {
  let meals = structuredClone(initial), runs: ProcurementRun[] = [], currentRecipe = structuredClone(recipe);
  const calls: { path: string; method: string; body: Record<string, unknown> | null; signal?: AbortSignal | null }[] = [];
  const fetch = vi.fn(async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = new URL(String(input), "https://monura.example.invalid"), path = url.pathname, method = init.method || "GET", body = init.body ? JSON.parse(String(init.body)) : null;
    calls.push({ path: path + url.search, method, body, signal: init.signal });
    if (path === "/api/shopping-lists") return json({ lists: [list] });
    if (path === "/api/planning/recipes") return json({ recipes: [currentRecipe] });
    if (path === `/api/planning/recipes/${recipe.id}`) return json({ recipe: currentRecipe });
    if (path === "/api/planning/meals" && method === "GET") return json({ meals: meals.filter(meal => meal.scheduledOn >= url.searchParams.get("from")! && meal.scheduledOn <= url.searchParams.get("to")!) });
    if (path === "/api/planning/meals" && method === "POST") {
      const meal = { ...makeMeal(`meal${meals.length + 1}`, body.scheduled_on), targetServings: body.target_servings };
      meals.push(meal); return json({ meal }, 201);
    }
    const match = path.match(/^\/api\/planning\/meals\/([^/]+)(\/refresh-recipe)?$/);
    if (match) {
      const meal = meals.find(meal => meal.id === match[1])!;
      if (body.expected_revision !== meal.revision) return json({ error: "Meal changed. Refresh and try again.", code: "planning_conflict" }, 409);
      if (method === "DELETE") { meals = meals.filter(entry => entry !== meal); return json({ deleted: true }); }
      if (match[2]) meal.recipeSnapshot = { ...meal.recipeSnapshot, recipeRevision: currentRecipe.revision, title: currentRecipe.title, ingredients: structuredClone(currentRecipe.ingredients) };
      else { meal.scheduledOn = body.scheduled_on; meal.targetServings = body.target_servings; }
      meal.revision++; runs.forEach(run => { if (run.status === "active") run.revision++; }); return json({ meal });
    }
    if (path === "/api/planning/procurement-runs") {
      if (method === "GET") return json({ runs, activeRunId: runs.find(run => run.status === "active")?.id || null });
      const run: ProcurementRun = { id: "run1", startOn: body.start_on, endOn: body.end_on, shoppingListId: body.shopping_list_id, status: "active", revision: 1, createdAt: "x", updatedAt: "x" };
      runs.push(run); return json({ run }, 201);
    }
    if (path.startsWith("/api/planning/procurement-runs/run1")) {
      const run = runs[0];
      if (body.expected_revision !== run.revision) return json({ error: "Run changed", code: "planning_conflict" }, 409);
      if (path.endsWith("/close")) run.status = "closed";
      else if (path.endsWith("/cancel")) run.status = "cancelled";
      else { run.startOn = body.start_on; run.endOn = body.end_on; run.shoppingListId = body.shopping_list_id; }
      run.revision++; return json({ run });
    }
    throw new Error(`Unexpected cross-module request: ${method} ${path}`);
  });
  vi.stubGlobal("fetch", fetch);
  return { fetch, calls, changeRecipe: () => { currentRecipe = { ...currentRecipe, revision: 2, title: "Updated bowl", ingredients: [{ ...currentRecipe.ingredients[0], quantity: "400" }] }; }, conflict: () => { meals[0].revision++; } };
}
async function selectWeek(date = "2027-01-01") {
  fireEvent.change(screen.getByLabelText("Week containing"), { target: { value: date } });
  await waitFor(() => expect(screen.queryByText("Loading meal plan…")).not.toBeInTheDocument());
}
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe("weekly meal planner", () => {
  it("loads lazily through Planning tabs and plans multiple meals with a scaled preview", async () => {
    const { calls } = fixture(); const user = userEvent.setup();
    render(<PlanningApp />); await screen.findByRole("button", { name: /Weekly trip/ });
    expect(calls).toHaveLength(1);
    await user.click(screen.getByRole("tab", { name: "Week plan" })); await selectWeek();
    expect(screen.getByRole("region", { name: "Monday 2026-12-28" })).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Sunday 2027-01-03" })).toBeInTheDocument();
    for (let index = 0; index < 2; index++) {
      await user.click(screen.getByRole("button", { name: "Plan a meal" }));
      const editor = within(screen.getByRole("dialog", { name: "Plan a meal" }));
      await waitFor(() => expect(editor.getByLabelText("Recipe")).toBeEnabled());
      await user.selectOptions(editor.getByLabelText("Recipe"), recipe.id);
      await user.clear(editor.getByLabelText("Target servings")); await user.type(editor.getByLabelText("Target servings"), "4");
      expect(editor.getByText("600 g")).toBeInTheDocument();
      await user.click(editor.getByRole("button", { name: "Save meal" }));
      await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
      await screen.findAllByRole("article", { name: "Rice bowl on 2026-12-28" });
    }
    expect(screen.getAllByRole("article", { name: "Rice bowl on 2026-12-28" })).toHaveLength(2);
    expect(calls.filter(call => call.method === "POST").map(call => call.body)).toEqual(Array(2).fill({ recipe_id: recipe.id, scheduled_on: "2026-12-28", target_servings: "4" }));
    expect(calls.every(call => call.path === "/api/shopping-lists" || call.path.startsWith("/api/planning/"))).toBe(true);
  });

  it("moves meals across the year boundary and removes only the selected meal", async () => {
    const { calls } = fixture([makeMeal(), makeMeal("meal2")]); const user = userEvent.setup();
    vi.spyOn(window, "confirm").mockReturnValue(true);
    render(<WeeklyPlanner shoppingLists={[list]} />); await selectWeek();
    await user.click(within(screen.getAllByRole("article")[0]).getByRole("button", { name: "Edit meal" }));
    const editor = within(screen.getByRole("dialog", { name: "Edit planned meal" }));
    fireEvent.change(editor.getByLabelText("Meal date"), { target: { value: "2027-01-04" } });
    await user.click(editor.getByRole("button", { name: "Save meal" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(await screen.findAllByRole("article")).toHaveLength(1);
    await user.click(screen.getByRole("button", { name: "Next week" }));
    const card = await screen.findByRole("article", { name: "Rice bowl on 2027-01-04" });
    await user.click(within(card).getByRole("button", { name: "Remove meal" }));
    await waitFor(() => expect(screen.queryByRole("article")).not.toBeInTheDocument());
    expect(calls.find(call => call.method === "DELETE")?.body).toEqual({ expected_revision: 2 });
  });

  it("keeps saved snapshots until explicitly reviewing and confirming the latest version", async () => {
    const { changeRecipe, calls } = fixture([makeMeal()]); const user = userEvent.setup();
    vi.spyOn(window, "confirm").mockReturnValue(true);
    render(<WeeklyPlanner shoppingLists={[list]} />); await selectWeek(); changeRecipe();
    await user.click(screen.getByRole("button", { name: "Edit meal" }));
    const editor = within(screen.getByRole("dialog"));
    expect(editor.getByText("600 g")).toBeInTheDocument();
    await user.click(editor.getByRole("button", { name: "Review current recipe" }));
    expect(await editor.findByText("Updated bowl · revision 2")).toBeInTheDocument();
    expect(editor.getByText("800 g")).toBeInTheDocument();
    expect(calls.filter(call => call.method === "POST")).toEqual([]);
    await user.click(editor.getByRole("button", { name: "Use reviewed recipe version" }));
    const card = await screen.findByRole("article", { name: "Updated bowl on 2026-12-28" });
    await user.click(within(card).getByText("Saved recipe and amounts"));
    expect(within(card).getByText("800 g")).toBeInTheDocument();
    expect(calls.find(call => call.path.endsWith("refresh-recipe"))?.body).toEqual({ expected_revision: 1, expected_recipe_revision: 2 });
  });

  it("keeps invalid/conflicting/closed drafts and includes them in the household guard", async () => {
    const { conflict } = fixture([makeMeal()]); const user = userEvent.setup();
    const { container } = render(<WeeklyPlanner shoppingLists={[list]} />); await selectWeek();
    const guard = createHouseholdDraftGuard(), detach = guard.attach(container);
    try {
      await user.click(screen.getByRole("button", { name: "Edit meal" }));
      let editor = within(screen.getByRole("dialog"));
      await user.clear(editor.getByLabelText("Target servings")); await user.type(editor.getByLabelText("Target servings"), "0");
      await user.click(editor.getByRole("button", { name: "Save meal" }));
      expect(editor.getAllByRole("alert")[0]).toHaveTextContent("positive");
      await user.keyboard("{Escape}"); expect(guard.hasChanges()).toBe(true);
      await user.click(screen.getByRole("button", { name: "Resume meal draft" }));
      editor = within(screen.getByRole("dialog")); expect(editor.getByLabelText("Target servings")).toHaveValue("0");
      await user.clear(editor.getByLabelText("Target servings")); await user.type(editor.getByLabelText("Target servings"), "3"); conflict();
      await user.click(editor.getByRole("button", { name: "Save meal" }));
      expect(await editor.findByText(/Your draft is kept/)).toBeInTheDocument();
      expect(editor.getByLabelText("Target servings")).toHaveValue("3");
      vi.spyOn(window, "confirm").mockReturnValue(true);
      await user.click(editor.getByRole("button", { name: "Discard meal draft" })); expect(guard.hasChanges()).toBe(false);
    } finally { detach(); }
  });

  it("keeps the same active run across weeks, extends its range and explicitly closes it", async () => {
    const { calls } = fixture(); const user = userEvent.setup();
    vi.spyOn(window, "confirm").mockReturnValue(true);
    render(<WeeklyPlanner shoppingLists={[list]} />); await selectWeek();
    await user.click(screen.getByRole("button", { name: "Start procurement run" }));
    let editor = within(screen.getByRole("dialog"));
    await user.selectOptions(editor.getByLabelText("Target shopping list"), "1");
    await user.click(editor.getByRole("button", { name: "Save procurement run" }));
    await screen.findByText("Active run");
    await user.click(screen.getByRole("button", { name: "Next week" }));
    await screen.findByText("Active run");
    expect(calls.filter(call => call.method === "POST")).toHaveLength(1);
    await user.click(screen.getByRole("button", { name: "Edit run range" }));
    editor = within(screen.getByRole("dialog"));
    fireEvent.change(editor.getByLabelText("Run end"), { target: { value: "2027-01-10" } });
    await user.click(editor.getByRole("button", { name: "Save procurement run" }));
    await screen.findByText("Active run");
    expect(within(screen.getByRole("region", { name: "Procurement run" })).getByText("2027-01-10")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Close run" }));
    await screen.findByText(/No active procurement run/);
    expect(calls.find(call => call.path.endsWith("/close"))?.body).toEqual({ expected_revision: 2, inventory_reconciled: true });
  });

  it("retries failed week requests and ignores a late response from an abandoned week", async () => {
    const { fetch } = fixture([makeMeal()]); const user = userEvent.setup();
    fetch.mockImplementationOnce(async () => json({ error: "Temporary planning failure" }, 503));
    render(<WeeklyPlanner shoppingLists={[list]} />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Temporary planning failure");
    await user.click(screen.getByRole("button", { name: "Retry week plan" })); await selectWeek();
    await screen.findByRole("article");
    let finish!: (response: Response) => void; let signal: AbortSignal | null | undefined;
    fetch.mockImplementationOnce((input, init) => { signal = init?.signal; return new Promise(resolve => { finish = resolve; }); });
    await user.click(screen.getByRole("button", { name: "Next week" }));
    await waitFor(() => expect(finish).toBeDefined());
    await user.click(screen.getByRole("button", { name: "Previous week" }));
    await screen.findByRole("article"); expect(signal?.aborted).toBe(true);
    await act(async () => finish(json({ meals: [{ ...makeMeal(), recipeSnapshot: { ...makeMeal().recipeSnapshot, title: "Late stale meal" } }] })));
    expect(screen.queryByText("Late stale meal")).not.toBeInTheDocument();
  });

  it("aborts pending writes on household unmount without exposing the late result", async () => {
    const { fetch } = fixture([makeMeal()]); const user = userEvent.setup();
    const view = render(<WeeklyPlanner shoppingLists={[list]} />); await selectWeek();
    await user.click(screen.getByRole("button", { name: "Edit meal" }));
    let finish!: (response: Response) => void; let signal: AbortSignal | null | undefined;
    fetch.mockImplementationOnce((input, init) => { signal = init?.signal; return new Promise(resolve => { finish = resolve; }); });
    await user.click(screen.getByRole("button", { name: "Save meal" }));
    expect(screen.getByRole("button", { name: "Saving…" })).toBeDisabled();
    view.unmount(); expect(signal?.aborted).toBe(true);
    fixture(); render(<WeeklyPlanner shoppingLists={[list]} />); await selectWeek();
    await act(async () => finish(json({ meal: makeMeal() })));
    expect(screen.queryByRole("article")).not.toBeInTheDocument(); expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
});
