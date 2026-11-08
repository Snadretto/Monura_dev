// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import React from "react";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RecipeBook } from "@/components/modules/planning/recipe-book";
import { requestJson } from "@/lib/client/api-client";
import { createHouseholdDraftGuard } from "@/lib/client/household-drafts";
import type { RecipeImportPreview } from "@/lib/planning-import";
import type { PlanningIngredient, Recipe } from "@/lib/types";

const ID = "00000000-0000-4000-8000-000000000001";
const rice: PlanningIngredient = { id: ID, name: "Rice", unit: "kg", revision: 3, pantryStandardItemId: null, pantryReferenceId: null, createdAt: "2026-11-08", updatedAt: "2026-11-08" };
const preview: RecipeImportPreview = { sourceUrl: "https://recipes.example.org/rice", warnings: [], recipes: [{ title: "Imported dinner", baseServings: null, originalYield: "1 cake", attribution: "Synthetic kitchen",
  instructions: "Cook and serve.", warnings: ["Confirm base servings."], ingredients: [{ original: "300 g Rice", name: "Rice", quantity: "300", unit: "g" }, { original: "1 EL Oil", name: "1 EL Oil", quantity: null, unit: null }] }] };
type Call = { path: string; init: RequestInit; body: Record<string, unknown> | null };
function fixture(result = preview) {
  const calls: Call[] = []; const recipes: Recipe[] = [];
  let failure = "";
  const client = vi.fn(async (path: string, init: RequestInit = {}) => {
    calls.push({ path, init, body: init.body ? JSON.parse(String(init.body)) : null });
    if (path.startsWith("/api/planning/recipes?")) return { recipes };
    if (path === "/api/planning/ingredients") return { ingredients: [rice] };
    if (path === "/api/planning/recipe-import") return { preview: structuredClone(result) };
    if (path === "/api/planning/recipe-import/confirm") {
      if (failure) throw new Error(failure);
      const body = JSON.parse(String(init.body));
      const recipe: Recipe = { id: ID, title: body.title, baseServings: body.base_servings, instructions: body.instructions, sourceUrl: body.source_url, revision: 1, archived: false,
        createdAt: "2026-11-08", updatedAt: "2026-11-08", ingredients: [{ id: ID, ingredientId: ID, ingredientName: "Rice", quantity: "300", unit: "g", note: "300 g Rice" }] };
      recipes.push(recipe); return { recipe };
    }
    throw new Error(`Unexpected cross-module request ${path}`);
  }) as unknown as typeof requestJson;
  return { client, calls, fail: (reason: string) => { failure = reason; } };
}
async function openImport() {
  await userEvent.click(screen.getByRole("button", { name: "Import recipe from URL" }));
  const editor = within(screen.getByRole("dialog", { name: "Import recipe from URL" }));
  await userEvent.type(editor.getByLabelText("Recipe page URL"), preview.sourceUrl);
  return editor;
}
async function review(editor: ReturnType<typeof within>) {
  await userEvent.type(editor.getByLabelText("Base servings"), "4");
  const first = within(editor.getByRole("group", { name: "Imported ingredient 1" }));
  await userEvent.selectOptions(first.getByLabelText("Ingredient identity"), ID);
  const second = within(editor.getByRole("group", { name: "Imported ingredient 2" }));
  await userEvent.selectOptions(second.getByLabelText("Ingredient identity"), "new");
  await userEvent.clear(second.getByLabelText("New ingredient name"));
  await userEvent.type(second.getByLabelText("New ingredient name"), "Oil");
  await userEvent.selectOptions(second.getByLabelText("Preferred unit"), "ml");
  await userEvent.click(editor.getByRole("checkbox", { name: /I reviewed/ }));
}
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe("URL import review and household lifetime", () => {
  it("requires explicit ingredient identities and review, then saves one complete household recipe", async () => {
    const f = fixture(); render(<RecipeBook apiClient={f.client} />);
    const editor = await openImport();
    await userEvent.click(editor.getByRole("button", { name: "Read recipe source" }));
    await editor.findByDisplayValue("Imported dinner");
    expect(editor.getByLabelText("Base servings")).toHaveValue("");
    expect(editor.getByText("Source yield: 1 cake")).toBeInTheDocument();
    expect(editor.getByRole("button", { name: "Save reviewed recipe" })).toBeDisabled();
    const first = within(editor.getByRole("group", { name: "Imported ingredient 1" }));
    expect(first.getByLabelText("Ingredient identity")).toHaveValue("");
    expect(first.getByLabelText("Quantity")).toHaveValue("300");
    expect(within(editor.getByRole("group", { name: "Imported ingredient 2" })).getByRole("checkbox")).toBeChecked();
    expect(f.calls.filter(call => call.path.endsWith("/confirm"))).toEqual([]);
    await review(editor);
    await userEvent.click(editor.getByRole("button", { name: "Save reviewed recipe" }));
    await screen.findByRole("heading", { name: "Imported dinner" });
    const saved = f.calls.find(call => call.path.endsWith("/confirm"))!;
    expect(saved.body).toMatchObject({ reviewed: true, base_servings: "4", source_url: preview.sourceUrl, attribution: "Synthetic kitchen", ingredients: [
      { ingredient_id: ID, expected_revision: 3, quantity: "300", unit: "g", note: "300 g Rice" },
      { name: "Oil", preferred_unit: "ml", quantity: null, unit: null, note: "1 EL Oil" }
    ] });
    expect(saved.init.signal).toBeInstanceOf(AbortSignal);
    expect(f.calls.every(call => call.path.startsWith("/api/planning/"))).toBe(true);
  });
  it("keeps multiple candidates unselected and makes the chosen one editable", async () => {
    const f = fixture({ ...preview, recipes: [preview.recipes[0], { ...preview.recipes[0], title: "Second dinner" }] });
    render(<RecipeBook apiClient={f.client} />); const editor = await openImport();
    await userEvent.click(editor.getByRole("button", { name: "Read recipe source" }));
    const choice = await editor.findByLabelText("Choose source recipe");
    expect(choice).toHaveValue(""); expect(editor.queryByLabelText("Recipe title")).not.toBeInTheDocument();
    await userEvent.selectOptions(choice, "1");
    expect(editor.getByLabelText("Recipe title")).toHaveValue("Second dinner");
    await userEvent.clear(editor.getByLabelText("Recipe title")); await userEvent.type(editor.getByLabelText("Recipe title"), "My adaptation");
    expect(f.calls.some(call => call.path.endsWith("/confirm"))).toBe(false);
  });
  it("retains a closed draft and includes it in the household discard guard", async () => {
    const f = fixture(); const view = render(<RecipeBook apiClient={f.client} />); const guard = createHouseholdDraftGuard(), detach = guard.attach(view.container);
    const editor = await openImport(); await userEvent.click(editor.getByRole("button", { name: "Read recipe source" }));
    await editor.findByDisplayValue("Imported dinner");
    await userEvent.type(editor.getByLabelText("Base servings"), "4");
    await userEvent.keyboard("{Escape}");
    expect(guard.hasChanges()).toBe(true); expect(screen.getByRole("button", { name: "New recipe" })).toBeDisabled();
    await userEvent.click(screen.getByRole("button", { name: "Resume URL import" }));
    expect(screen.getByLabelText("Base servings")).toHaveValue("4");
    vi.spyOn(window, "confirm").mockReturnValue(true);
    await userEvent.click(screen.getByRole("button", { name: "Discard import draft" }));
    await waitFor(() => expect(guard.hasChanges()).toBe(false)); detach();
  });
  it("offers manual entry with the source when structured data is missing", async () => {
    const f = fixture({ ...preview, recipes: [], warnings: ["No supported Schema.org Recipe data found."] }); render(<RecipeBook apiClient={f.client} />);
    const editor = await openImport(); await userEvent.click(editor.getByRole("button", { name: "Read recipe source" }));
    await editor.findByText("No supported Schema.org Recipe data found.");
    await userEvent.click(editor.getByRole("button", { name: "Enter manually with source link" }));
    expect(editor.getByLabelText("Source URL")).toHaveValue(preview.sourceUrl);
    expect(editor.getByLabelText("Base servings")).toHaveValue("");
    expect(f.calls.some(call => call.path.endsWith("/confirm"))).toBe(false);
  });
  it("keeps a rejected save editable and clears review after an edit or conflict", async () => {
    const f = fixture(); f.fail("Ingredient changed."); render(<RecipeBook apiClient={f.client} />);
    const editor = await openImport(); await userEvent.click(editor.getByRole("button", { name: "Read recipe source" })); await editor.findByDisplayValue("Imported dinner");
    await review(editor); await userEvent.type(editor.getByLabelText("Recipe title"), " adapted");
    expect(editor.getByRole("checkbox", { name: /I reviewed/ })).not.toBeChecked();
    await userEvent.click(editor.getByRole("checkbox", { name: /I reviewed/ }));
    await userEvent.click(editor.getByRole("button", { name: "Save reviewed recipe" }));
    await editor.findByText(/Ingredient changed.*Your draft is kept/);
    expect(editor.getByLabelText("Recipe title")).toHaveValue("Imported dinner adapted");
    expect(editor.getByRole("checkbox", { name: /I reviewed/ })).not.toBeChecked();
    await userEvent.click(editor.getByRole("button", { name: "Refresh ingredient choices" }));
    await waitFor(() => expect(f.calls.filter(call => call.path.endsWith("/ingredients"))).toHaveLength(2));
    expect(editor.getByLabelText("Base servings")).toHaveValue("4");
  });
  it("aborts on household unmount and ignores provider results arriving afterwards", async () => {
    const f = fixture(); let finish!: (value: unknown) => void, signal: AbortSignal | null | undefined;
    const client = ((path: string, init?: RequestInit): Promise<unknown> => path === "/api/planning/recipe-import" ? new Promise<unknown>(resolve => { finish = resolve; signal = init?.signal; }) : f.client(path, init)) as typeof requestJson;
    const view = render(<RecipeBook apiClient={client} />); const editor = await openImport();
    await userEvent.click(editor.getByRole("button", { name: "Read recipe source" }));
    view.unmount(); expect(signal?.aborted).toBe(true);
    await act(async () => { finish({ preview }); });
    expect(screen.queryByDisplayValue("Imported dinner")).not.toBeInTheDocument();
    expect(f.calls.some(call => call.path.endsWith("/confirm"))).toBe(false);
  });
});
