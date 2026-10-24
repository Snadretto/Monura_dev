// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import React from "react";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RecipeBook } from "@/components/modules/planning/recipe-book";
import { createHouseholdDraftGuard } from "@/lib/client/household-drafts";
import { requestJson } from "@/lib/client/api-client";
import data from "@/lib/server/modules/planning/swiss-starter-catalog.json";
import type { StarterCatalog } from "@/lib/planning-starters";
import type { PlanningIngredient } from "@/lib/types";

const roesti = data.recipes.find(row => row.title === "Rösti mit Spiegelei")!;
const potato = data.ingredients.find(row => row.name === "Kartoffeln")!;
const existing: PlanningIngredient = { id: "00000000-0000-4000-8000-000000000001", name: "Kartoffeln", unit: "kg", revision: 3,
  pantryStandardItemId: null, pantryReferenceId: null, createdAt: "2026-10-25", updatedAt: "2026-10-25" };
const catalog = (householdIngredients: PlanningIngredient[] = []): StarterCatalog => ({ ...structuredClone(data) as Omit<StarterCatalog, "imported" | "links" | "householdIngredients">, imported: [], links: [], householdIngredients });
type Call = { path: string; method: string; body: Record<string, unknown> | null; signal?: AbortSignal | null };
function fixture(c = catalog()) {
  const calls: Call[] = [];
  let fail = false;
  const client = vi.fn(async (path: string, init: RequestInit = {}) => {
    const call = { path, method: init.method || "GET", body: init.body ? JSON.parse(String(init.body)) : null, signal: init.signal }; calls.push(call);
    if (path.startsWith("/api/planning/recipes?")) return { recipes: [] };
    if (path === "/api/planning/starter-recipes" && call.method === "GET") return { catalog: c };
    if (path === "/api/planning/starter-recipes" && call.method === "POST") {
      if (fail) throw new Error("Ingredient changed. Refresh and retry.");
      return { result: { added: (call.body!.template_ids as string[]).length, skipped: 0, recipeIds: [] } };
    }
    throw new Error(`Unexpected cross-module request: ${path}`);
  }) as unknown as typeof requestJson;
  return { calls, client, fail: (value: boolean) => { fail = value; } };
}
async function open() {
  await userEvent.click(screen.getByRole("button", { name: "Add Swiss starter recipes" }));
  const dialog = screen.getByRole("dialog", { name: "Add Swiss starter recipes" });
  await within(dialog).findByRole("button", { name: "Select all available" });
  return within(dialog);
}
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe("explicit Swiss starter selection", () => {
  it("loads only on demand, previews all content and imports the exact subset without Pantry", async () => {
    const f = fixture(), changed = vi.fn(); render(<RecipeBook apiClient={f.client} onChanged={changed} />);
    await screen.findByText("No recipes yet."); expect(f.calls).toHaveLength(1);
    const dialog = await open();
    expect(dialog.getAllByRole("checkbox")).toHaveLength(50);
    await userEvent.click(dialog.getByText(`View recipe: ${roesti.title}`));
    expect(dialog.getByText(`View recipe: ${roesti.title}`).closest("details")).toHaveTextContent(roesti.instructions.split("\n\n")[1]);
    await userEvent.click(dialog.getByRole("checkbox", { name: roesti.title }));
    await userEvent.click(dialog.getByRole("button", { name: "Add selected recipes (1)" }));
    await screen.findByText("1 starter recipes added. 0 previously added recipes skipped.");
    expect(f.calls.find(call => call.method === "POST")!.body).toEqual({ catalog_version: 1, template_ids: [roesti.id], resolutions: [] });
    expect(changed).toHaveBeenCalledTimes(1);
    expect(f.calls.every(call => call.path.startsWith("/api/planning/"))).toBe(true);
  });
  it("selects all available recipes, skips imported archived copies and clears the selection", async () => {
    const c = catalog(); c.imported = [{ templateId: roesti.id, templateVersion: 1, recipeId: existing.id }];
    const f = fixture(c); render(<RecipeBook apiClient={f.client} />); const dialog = await open();
    expect(dialog.getByRole("checkbox", { name: `${roesti.title} · Already added` })).toBeDisabled();
    await userEvent.click(dialog.getByRole("button", { name: "Select all available" }));
    expect(dialog.getByRole("button", { name: "Add selected recipes (49)" })).toBeEnabled();
    await userEvent.click(dialog.getByRole("button", { name: "Clear selection" }));
    expect(dialog.getByRole("button", { name: "Add selected recipes (0)" })).toBeDisabled();
    await userEvent.click(dialog.getByRole("button", { name: "Select all available" }));
    await userEvent.click(dialog.getByRole("button", { name: "Add selected recipes (49)" }));
    expect(f.calls.find(call => call.method === "POST")!.body!.template_ids).toHaveLength(49);
  });
  it("asks explicitly before reusing existing ingredient names and sends their revision", async () => {
    const f = fixture(catalog([existing])); render(<RecipeBook apiClient={f.client} />); const dialog = await open();
    await userEvent.click(dialog.getByRole("checkbox", { name: roesti.title }));
    expect(dialog.getByLabelText("Ingredient choice: Kartoffeln")).toHaveValue("");
    await userEvent.click(dialog.getByRole("button", { name: "Add selected recipes (1)" }));
    expect(f.calls.some(call => call.method === "POST")).toBe(false);
    await userEvent.click(dialog.getByRole("button", { name: "Reuse compatible name matches" }));
    await userEvent.click(dialog.getByRole("button", { name: "Add selected recipes (1)" }));
    expect(f.calls.find(call => call.method === "POST")!.body!.resolutions).toEqual([{ template_ingredient_id: potato.id, ingredient_id: existing.id, expected_revision: 3 }]);
  });
  it("allows a deliberate new name for an incompatible ingredient", async () => {
    const f = fixture(catalog([{ ...existing, unit: "ml" }])); render(<RecipeBook apiClient={f.client} />); const dialog = await open();
    await userEvent.click(dialog.getByRole("checkbox", { name: roesti.title }));
    const choice = dialog.getByLabelText("Ingredient choice: Kartoffeln");
    expect(within(choice).queryByRole("option", { name: /Reuse Kartoffeln/ })).not.toBeInTheDocument();
    await userEvent.selectOptions(choice, "new"); await userEvent.type(dialog.getByLabelText("New name for Kartoffeln"), "Röstikartoffeln");
    await userEvent.click(dialog.getByRole("button", { name: "Add selected recipes (1)" }));
    expect(f.calls.find(call => call.method === "POST")!.body!.resolutions).toEqual([{ template_ingredient_id: potato.id, name: "Röstikartoffeln" }]);
  });
  it("retains a closed selection as a household draft, supports refresh/retry and clears it on success", async () => {
    const f = fixture(), guard = createHouseholdDraftGuard(); const view = render(<RecipeBook apiClient={f.client} />); const detach = guard.attach(view.container);
    try {
      let dialog = await open(); await userEvent.click(dialog.getByRole("checkbox", { name: roesti.title }));
      expect(guard.hasChanges()).toBe(true);
      await userEvent.click(dialog.getByRole("button", { name: "Close selection" }));
      expect(guard.hasChanges()).toBe(true); dialog = await open();
      expect(dialog.getByRole("checkbox", { name: roesti.title })).toBeChecked();
      f.fail(true); await userEvent.click(dialog.getByRole("button", { name: "Add selected recipes (1)" }));
      expect(await dialog.findByRole("alert")).toHaveTextContent("Ingredient changed");
      await userEvent.click(dialog.getByRole("button", { name: "Refresh starter recipes" }));
      await waitFor(() => expect(dialog.getByRole("button", { name: "Add selected recipes (1)" })).toBeEnabled());
      f.fail(false); await userEvent.click(dialog.getByRole("button", { name: "Add selected recipes (1)" }));
      await screen.findByText("1 starter recipes added. 0 previously added recipes skipped."); expect(guard.hasChanges()).toBe(false);
    } finally { detach(); }
  });
  it("aborts an old household import and ignores adapters that deliver a late result after switching", async () => {
    const a = fixture(), b = fixture(), changed = vi.fn(); let finish!: (value: unknown) => void;
    const delayed = vi.fn((path: string, init: RequestInit = {}) => init.method === "POST" ? new Promise(resolve => { finish = resolve; a.calls.push({ path, method: "POST", body: null, signal: init.signal }); }) : a.client(path, init)) as unknown as typeof requestJson;
    const view = render(<RecipeBook key="a" apiClient={delayed} onChanged={changed} />); const dialog = await open();
    await userEvent.click(dialog.getByRole("checkbox", { name: roesti.title }));
    fireEvent.click(dialog.getByRole("button", { name: "Add selected recipes (1)" }));
    await waitFor(() => expect(finish).toBeDefined());
    view.rerender(<RecipeBook key="b" apiClient={b.client} onChanged={changed} />);
    expect(a.calls.find(call => call.method === "POST")!.signal!.aborted).toBe(true);
    await act(async () => finish({ result: { added: 1, skipped: 0, recipeIds: [] } }));
    expect(changed).not.toHaveBeenCalled(); expect(screen.queryByText(/starter recipes added/)).not.toBeInTheDocument();
    expect(b.calls.some(call => call.method === "POST")).toBe(false);
  });
});
