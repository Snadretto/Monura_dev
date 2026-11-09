// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import React from "react";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RecipesApp } from "@/components/modules/recipes/recipes-app";
import { RecipeBook } from "@/components/modules/recipes/recipe-book";
import { createHouseholdDraftGuard } from "@/lib/client/household-drafts";
import type { PlanningIngredient, Recipe } from "@/lib/types";

const RICE = "00000000-0000-4000-8000-000000000001";
const SALT = "00000000-0000-4000-8000-000000000002";
const RECIPE_ID = "00000000-0000-4000-8000-000000000010";
const ingredient = (id: string, name: string, unit: PlanningIngredient["unit"] = "g"): PlanningIngredient => ({
  id, name, unit, revision: 1, pantryStandardItemId: null, pantryReferenceId: null, createdAt: "2026-10-18", updatedAt: "2026-10-18"
});
const riceRecipe: Recipe = {
  id: RECIPE_ID, title: "Rice bowl", baseServings: "2", instructions: "Cook slowly.\nServe warm.",
  sourceUrl: "https://recipes.example.invalid/rice", archived: false, revision: 1,
  createdAt: "2026-10-18", updatedAt: "2026-10-18",
  ingredients: [
    { id: "line1", ingredientId: RICE, ingredientName: "Rice", quantity: "300", unit: "g", note: "Rinse" },
    { id: "line2", ingredientId: SALT, ingredientName: "Salt", quantity: null, unit: null, note: "to taste" }
  ]
};
type Call = { method: string; path: string; body: Record<string, unknown> | null; signal?: AbortSignal | null };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

function fixture(initial: Recipe[] = [riceRecipe]) {
  let recipes = structuredClone(initial);
  const ingredients = [ingredient(RICE, "Rice"), ingredient(SALT, "Salt")];
  const calls: Call[] = [];
  const fetch = vi.fn(async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = new URL(String(input), "https://monura.example.invalid");
    const method = init.method || "GET";
    const body = init.body ? JSON.parse(String(init.body)) : null;
    calls.push({ method, path: url.pathname + url.search, body, signal: init.signal });
    if (url.pathname === "/api/recipes/meals" && method === "GET") return json({ meals: [] });
    if (url.pathname === "/api/recipes/ingredients") {
      if (method === "GET") return json({ ingredients });
      if (method === "POST") {
        const entry = ingredient(`00000000-0000-4000-8000-${String(ingredients.length + 1).padStart(12, "0")}`, body.name, body.unit);
        ingredients.push(entry); return json({ ingredient: entry }, 201);
      }
    }
    if (url.pathname === "/api/recipes" && method === "GET") {
      const search = (url.searchParams.get("search") || "").toLowerCase();
      const archived = url.searchParams.get("archived") || "false";
      return json({ recipes: recipes.filter(recipe => (archived === "all" || recipe.archived === (archived === "true")) &&
        (recipe.title.toLowerCase().includes(search) || recipe.ingredients.some(line => line.ingredientName.toLowerCase().includes(search)))) });
    }
    if ((url.pathname === "/api/recipes" && method === "POST") || (url.pathname === `/api/recipes/${RECIPE_ID}` && method === "PATCH")) {
      const old = recipes.find(recipe => recipe.id === RECIPE_ID);
      if (method === "PATCH" && body.expected_revision !== old?.revision) return json({ error: "Recipe changed. Refresh and try again.", code: "planning_conflict" }, 409);
      const recipe: Recipe = {
        ...(old || riceRecipe), title: body.title ?? old?.title, baseServings: body.base_servings ?? old?.baseServings,
        instructions: body.instructions ?? old?.instructions, sourceUrl: body.source_url ?? old?.sourceUrl,
        archived: body.archived ?? old?.archived ?? false, revision: old ? old.revision + 1 : 1,
        ingredients: body.ingredients ? body.ingredients.map((line: { ingredient_id: string; quantity: string | null; unit: PlanningIngredient["unit"] | null; note: string }, index: number) => ({
          id: `line${index}`, ingredientId: line.ingredient_id, ingredientName: ingredients.find(entry => entry.id === line.ingredient_id)!.name,
          quantity: line.quantity, unit: line.unit, note: line.note
        })) : old!.ingredients
      };
      recipes = [recipe]; return json({ recipe }, method === "POST" ? 201 : 200);
    }
    throw new Error(`Unexpected cross-module request: ${method} ${url.pathname}`);
  });
  vi.stubGlobal("fetch", fetch);
  return { calls, fetch, changeRevision: () => { recipes[0].revision++; } };
}

async function openNew() {
  await userEvent.click(screen.getByRole("button", { name: "New recipe" }));
  const dialog = screen.getByRole("dialog", { name: "New recipe" });
  await waitFor(() => expect(within(dialog).getByRole("button", { name: "Save recipe" })).toBeEnabled());
  return within(dialog);
}

afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe("household recipe book", () => {
  it("opens its own book, lazily loads the week and keeps closed recipe drafts across keyboard tabs", async () => {
    const { calls } = fixture();
    const user = userEvent.setup();
    render(<RecipesApp />);
    await screen.findByRole("heading", { name: "Rice bowl" });
    expect(calls.map(call => call.path)).toEqual(["/api/recipes?search=&archived=false"]);
    await openNew();
    await user.type(screen.getByLabelText("Recipe title"), "Recipe draft");
    await user.keyboard("{Escape}");
    screen.getByRole("tab", { name: "Recipe book" }).focus();
    await user.keyboard("{ArrowRight}");
    await screen.findByRole("heading", { name: "Plan meals for your household" });
    expect(screen.getByRole("tab", { name: "Week plan" })).toHaveFocus();
    await user.keyboard("{ArrowLeft}");
    await user.click(screen.getByRole("button", { name: "Resume recipe draft" }));
    expect(screen.getByLabelText("Recipe title")).toHaveValue("Recipe draft");
    expect(calls.every(call => call.path.startsWith("/api/recipes"))).toBe(true);
  });

  it("creates a full recipe using reusable and new ingredients, then searches, edits, archives and restores it", async () => {
    const { calls } = fixture([]);
    const user = userEvent.setup();
    vi.spyOn(window, "confirm").mockReturnValue(true);
    render(<RecipeBook />);
    await screen.findByText("No recipes yet.");
    let editor = await openNew();
    expect(editor.getByLabelText("Recipe title")).toHaveFocus();
    await user.type(editor.getByLabelText("Recipe title"), "Rice dinner");
    await user.selectOptions(editor.getByLabelText("Ingredient", { exact: true }), RICE);
    await user.type(editor.getByLabelText("Quantity"), "300");
    await user.click(editor.getByRole("button", { name: "Add ingredient row" }));
    let row = within(editor.getByRole("group", { name: "Ingredient 2" }));
    await user.selectOptions(row.getByLabelText("Ingredient", { exact: true }), SALT);
    await user.click(row.getByLabelText("No measured quantity (manual check)"));
    await user.type(row.getByLabelText("Note (required)"), "to taste");
    await user.click(editor.getByRole("button", { name: "Add ingredient row" }));
    await user.type(editor.getByLabelText("New ingredient name"), "Water");
    await user.selectOptions(editor.getByLabelText("Preferred unit"), "ml");
    await user.click(editor.getByRole("button", { name: "Create ingredient" }));
    await editor.findByText("Water created and available in the ingredient list.");
    row = within(editor.getByRole("group", { name: "Ingredient 3" }));
    expect(row.getByLabelText("Ingredient", { exact: true })).toHaveDisplayValue("Water");
    expect(row.getByLabelText("Unit")).toHaveValue("ml");
    await user.type(row.getByLabelText("Quantity"), "500");
    await user.type(editor.getByLabelText("Preparation"), "Cook and serve.");
    await user.type(editor.getByLabelText("Source URL (optional)"), "https://recipes.example.invalid/rice");
    await user.click(editor.getByRole("button", { name: "Save recipe" }));
    await screen.findByRole("heading", { name: "Rice dinner" });
    expect(screen.getByText("Manual check")).toBeInTheDocument();
    expect(screen.getByText("to taste")).toBeInTheDocument();
    const creation = calls.find(call => call.path === "/api/recipes" && call.method === "POST")!;
    expect(creation.body).toMatchObject({ title: "Rice dinner", base_servings: "2", instructions: "Cook and serve." });
    expect((creation.body!.ingredients as unknown[])[1]).toEqual({ ingredient_id: SALT, quantity: null, unit: null, note: "to taste" });
    await user.type(screen.getByLabelText("Search recipes"), "Water");
    await waitFor(() => expect(calls.at(-1)?.path).toContain("search=Water"));
    await screen.findByRole("heading", { name: "Rice dinner" });
    await user.click(screen.getByRole("button", { name: "Edit recipe" }));
    editor = within(screen.getByRole("dialog", { name: "Edit recipe" }));
    await waitFor(() => expect(editor.getByRole("button", { name: "Save recipe" })).toBeEnabled());
    await user.clear(editor.getByLabelText("Recipe title")); await user.type(editor.getByLabelText("Recipe title"), "Updated dinner");
    await user.click(editor.getByRole("button", { name: "Move ingredient 3 up" }));
    await user.click(editor.getByRole("button", { name: "Save recipe" }));
    await screen.findByRole("heading", { name: "Updated dinner" });
    const edit = calls.find(call => call.method === "PATCH" && call.body?.title === "Updated dinner")!;
    expect(edit.body?.expected_revision).toBe(1);
    expect((edit.body?.ingredients as Array<{ ingredient_id: string }>)[2].ingredient_id).toBe(SALT);
    await user.click(screen.getByRole("button", { name: "Archive recipe" }));
    await screen.findByText("No recipes yet.");
    await user.selectOptions(screen.getByLabelText("Show recipes"), "true");
    await screen.findByRole("heading", { name: "Updated dinner" });
    await user.click(screen.getByRole("button", { name: "Restore recipe" }));
    await screen.findByText("No matching recipes.");
    await user.selectOptions(screen.getByLabelText("Show recipes"), "false");
    await screen.findByRole("heading", { name: "Updated dinner" });
  }, 20000);

  it("scales exact amounts for a preview without writes and keeps notes unquantified", async () => {
    const { calls } = fixture(); const user = userEvent.setup();
    render(<RecipeBook />); await screen.findByRole("heading", { name: "Rice bowl" });
    const servings = screen.getByLabelText("View for servings");
    await user.clear(servings); await user.type(servings, "4");
    expect(screen.getByText("600 g")).toBeInTheDocument();
    expect(screen.getByText("Manual check")).toBeInTheDocument();
    await user.clear(servings); await user.type(servings, "0");
    expect(screen.getByRole("alert")).toHaveTextContent("positive");
    expect(screen.queryByText("600 g")).not.toBeInTheDocument();
    expect(calls.every(call => call.method === "GET")).toBe(true);
  });

  it("keeps invalid input and closed drafts, restores focus, and guards structural edits", async () => {
    fixture(); const user = userEvent.setup();
    const { container } = render(<RecipeBook />);
    const guard = createHouseholdDraftGuard(); const detach = guard.attach(container);
    try {
      await screen.findByRole("heading", { name: "Rice bowl" });
      let editor = await openNew();
      await user.type(editor.getByLabelText("Recipe title"), "Draft dinner");
      await user.selectOptions(editor.getByLabelText("Ingredient", { exact: true }), RICE);
      await user.type(editor.getByLabelText("Quantity"), "-1");
      await user.click(editor.getByRole("button", { name: "Save recipe" }));
      expect(editor.getByRole("alert")).toHaveTextContent("decimal string");
      expect(editor.getByLabelText("Quantity")).toHaveValue("-1");
      expect(guard.hasChanges()).toBe(true);
      await user.keyboard("{Escape}");
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Resume recipe draft" })).toHaveFocus();
      expect(guard.hasChanges()).toBe(true);
      await user.click(screen.getByRole("button", { name: "Resume recipe draft" }));
      editor = within(screen.getByRole("dialog"));
      expect(editor.getByLabelText("Recipe title")).toHaveValue("Draft dinner");
      const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
      await user.click(editor.getByRole("button", { name: "Discard draft" }));
      expect(screen.getByRole("dialog")).toBeInTheDocument();
      confirm.mockReturnValue(true);
      await user.click(editor.getByRole("button", { name: "Discard draft" }));
      expect(guard.hasChanges()).toBe(false);
      editor = await openNew();
      expect(guard.hasChanges()).toBe(false);
      await user.click(editor.getByRole("button", { name: "Add ingredient row" }));
      expect(guard.hasChanges()).toBe(true);
      expect(within(editor.getByRole("group", { name: "Ingredient 2" })).getByLabelText("Ingredient", { exact: true })).toHaveFocus();
      await user.click(editor.getByRole("button", { name: "Remove ingredient 2" }));
      expect(editor.getByRole("button", { name: "Add ingredient row" })).toHaveFocus();
    } finally { detach(); }
  });

  it("preserves a stale edit on conflict and never retries it automatically", async () => {
    const { calls, changeRevision } = fixture(); const user = userEvent.setup();
    render(<RecipeBook />); await screen.findByRole("heading", { name: "Rice bowl" });
    await user.click(screen.getByRole("button", { name: "Edit recipe" }));
    const editor = within(screen.getByRole("dialog"));
    await waitFor(() => expect(editor.getByRole("button", { name: "Save recipe" })).toBeEnabled());
    await user.type(editor.getByLabelText("Recipe title"), " draft"); changeRevision();
    await user.click(editor.getByRole("button", { name: "Save recipe" }));
    expect(await editor.findByRole("alert")).toHaveTextContent("Your draft is kept");
    expect(editor.getByLabelText("Recipe title")).toHaveValue("Rice bowl draft");
    expect(calls.filter(call => call.method === "PATCH")).toHaveLength(1);
  });

  it("isolates load failures and supports retry for recipes and the ingredient catalog", async () => {
    const { fetch } = fixture(); const user = userEvent.setup();
    fetch.mockImplementationOnce(async () => json({ error: "Recipes temporarily unavailable" }, 503));
    render(<RecipeBook />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Recipes temporarily unavailable");
    await user.click(screen.getByRole("button", { name: "Retry recipes" }));
    await screen.findByRole("heading", { name: "Rice bowl" });
    fetch.mockImplementationOnce(async () => json({ error: "Ingredients temporarily unavailable" }, 503));
    await user.click(screen.getByRole("button", { name: "New recipe" }));
    const editor = within(screen.getByRole("dialog"));
    expect(await editor.findByRole("alert")).toHaveTextContent("Ingredients temporarily unavailable");
    await user.type(editor.getByLabelText("Recipe title"), "Kept while retrying");
    await user.click(editor.getByRole("button", { name: "Retry ingredients" }));
    await waitFor(() => expect(editor.getByRole("button", { name: "Save recipe" })).toBeEnabled());
    expect(editor.getByLabelText("Recipe title")).toHaveValue("Kept while retrying");
  });

  it("ignores superseded search responses even when the transport ignores cancellation", async () => {
    const { fetch, calls } = fixture(); const user = userEvent.setup();
    render(<RecipeBook />); await screen.findByRole("heading", { name: "Rice bowl" });
    let finish!: (response: Response) => void;
    let oldSignal: AbortSignal | null | undefined;
    fetch.mockImplementationOnce((input, init) => { oldSignal = init?.signal; return new Promise(resolve => { finish = resolve; }); });
    fireEvent.change(screen.getByLabelText("Search recipes"), { target: { value: "old" } });
    await waitFor(() => expect(finish).toBeDefined());
    fireEvent.change(screen.getByLabelText("Search recipes"), { target: { value: "Rice" } });
    await screen.findByRole("heading", { name: "Rice bowl" });
    expect(oldSignal?.aborted).toBe(true);
    await act(async () => finish(json({ recipes: [{ ...riceRecipe, title: "Late old result" }] })));
    expect(screen.queryByText("Late old result")).not.toBeInTheDocument();
    expect(calls.at(-1)?.path).toContain("search=Rice");
  });

  it("aborts an in-flight save on household unmount and never shows its late result in a new mount", async () => {
    const { fetch } = fixture(); const user = userEvent.setup();
    const oldView = render(<RecipeBook />); await screen.findByRole("heading", { name: "Rice bowl" });
    await user.click(screen.getByRole("button", { name: "Edit recipe" }));
    const editor = within(screen.getByRole("dialog"));
    await waitFor(() => expect(editor.getByRole("button", { name: "Save recipe" })).toBeEnabled());
    let finish!: (response: Response) => void; let signal: AbortSignal | null | undefined;
    fetch.mockImplementationOnce((input, init) => { signal = init?.signal; return new Promise(resolve => { finish = resolve; }); });
    await user.click(editor.getByRole("button", { name: "Save recipe" }));
    expect(editor.getByRole("button", { name: "Saving…" })).toBeDisabled();
    await user.keyboard("{Escape}"); expect(screen.getByRole("dialog")).toBeInTheDocument();
    oldView.unmount(); expect(signal?.aborted).toBe(true);
    fixture([{ ...riceRecipe, title: "Household B recipe" }]);
    render(<RecipeBook />); await screen.findByRole("heading", { name: "Household B recipe" });
    await act(async () => finish(json({ recipe: { ...riceRecipe, title: "Late household A save" } })));
    expect(screen.queryByText("Late household A save")).not.toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
});
