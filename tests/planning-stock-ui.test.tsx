// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import React from "react";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PlanningStockExtension } from "@/components/modules/pantry/planning-stock-extension";
import { WeeklyPlanner } from "@/components/modules/planning/weekly-planner";
import { RecipeEditor } from "@/components/modules/planning/recipe-editor";
import { buildPlanningStockSnapshot } from "@/lib/planning-stock";
import { createHouseholdDraftGuard } from "@/lib/client/household-drafts";
import { requestJson } from "@/lib/client/api-client";
import type { PlanningIngredient } from "@/lib/types";
const uuid = "00000000-0000-4000-8000-000000000075";
const initial: PlanningIngredient = { id: uuid, name: "Rice", unit: "g", revision: 1, pantryStandardItemId: null, pantryReferenceId: null, createdAt: "x", updatedAt: "x" };
const catalog = [{ id: 7, referenceId: uuid, name: "Rice", unit: "kg", category: "Pantry", createdAt: "x", updatedAt: "x" }, { id: 8, referenceId: "water", name: "Water", unit: "ml", category: "Pantry", createdAt: "x", updatedAt: "x" }];
const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });
function fixture() {
  let ingredient = { ...initial };
  const calls: { path: string; method: string; body: Record<string, unknown> | null }[] = [];
  const fetch = vi.fn(async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = new URL(String(input), "https://monura.example.invalid"), path = url.pathname, method = init.method || "GET", body = init.body ? JSON.parse(String(init.body)) : null;
    calls.push({ path: path + url.search, method, body });
    if (path === "/api/planning/pantry-stock") return json({ snapshot: buildPlanningStockSnapshot({ ingredients: [ingredient], catalog, positions: [
      { id: 1, standardItemId: 7, name: "Rice", storageZone: "Shelf", quantity: "0.2", unit: "kg", bestBefore: null },
      { id: 2, standardItemId: 7, name: "Rice", storageZone: "Cellar", quantity: "300", unit: "g", bestBefore: "2026-10-18" },
      { id: 3, standardItemId: null, name: "Loose rice", storageZone: "Shelf", quantity: "1", unit: "pack", bestBefore: null }
    ], scheduledOn: url.searchParams.get("scheduled_on")!, readAt: "2026-10-19T10:00:00Z", contextRevision: "revision-a" }) });
    if (path === `/api/planning/ingredients/${uuid}/pantry-link`) {
      ingredient = { ...ingredient, revision: ingredient.revision + 1, pantryStandardItemId: method === "DELETE" ? null : body.standard_item_id, pantryReferenceId: method === "DELETE" ? null : body.reference_id }; return json({ ingredient });
    }
    if (path === "/api/planning/ingredients") return json({ ingredients: [ingredient] });
    if (path === "/api/planning/procurement-runs") return json({ runs: [], activeRunId: null });
    if (path === "/api/planning/meals") return json({ meals: [] });
    throw new Error(`Unexpected cross-module request: ${method} ${path}`);
  });
  vi.stubGlobal("fetch", fetch); return { fetch, calls, prelink: () => { ingredient = { ...ingredient, pantryStandardItemId: 7, pantryReferenceId: uuid }; } };
}
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
describe("ingredient stock integration UI", () => {
  it("reads only on request, requires explicit linking and exposes zones, free units and MHD review", async () => {
    const { calls } = fixture(); const user = userEvent.setup(), changed = vi.fn();
    render(<PlanningStockExtension scheduledOn="2026-10-19" onLinkChange={changed} />);
    expect(calls).toEqual([]);
    await user.click(screen.getByRole("button", { name: "Review ingredient stock" }));
    await screen.findByText("No confirmed Pantry link");
    await user.click(screen.getByRole("button", { name: "Link Pantry item" }));
    const editor = within(screen.getByRole("dialog"));
    expect(editor.getByLabelText("Pantry item")).toHaveFocus();
    expect(editor.getByRole("option", { name: "Water (ml)" })).toBeDisabled();
    await user.selectOptions(editor.getByLabelText("Pantry item"), uuid);
    expect(calls.filter(call => call.method === "PUT")).toEqual([]);
    await user.click(editor.getByRole("button", { name: "Confirm stock link" }));
    await screen.findByText("Eligible stock: 200 g");
    expect(changed).toHaveBeenCalledTimes(1);
    await user.click(screen.getByText("Stock across zones"));
    expect(screen.getByText("Cellar", { selector: "strong" })).toBeInTheDocument();
    expect(screen.getAllByText(/Best-before is before the cooking date/)).toHaveLength(2);
    await user.click(screen.getByText("Unassigned stock (1)")); expect(screen.getByText(/Loose rice/)).toBeInTheDocument();
    expect(calls.find(call => call.method === "PUT")?.body).toEqual({ expected_revision: 1, standard_item_id: 7, reference_id: uuid });
    fireEvent.change(screen.getByLabelText("Stock review date"), { target: { value: "2026-10-18" } });
    await screen.findByText("Eligible stock: 500 g");
  });
  it("preserves a closed/conflicting link draft and participates in the household guard", async () => {
    const { fetch } = fixture(); const user = userEvent.setup();
    const { container } = render(<PlanningStockExtension scheduledOn="2026-10-19" />);
    const guard = createHouseholdDraftGuard(), detach = guard.attach(container);
    try {
      await user.click(screen.getByRole("button", { name: "Review ingredient stock" })); await screen.findByText("No confirmed Pantry link");
      await user.click(screen.getByRole("button", { name: "Link Pantry item" }));
      await user.selectOptions(screen.getByLabelText("Pantry item"), uuid);
      await user.keyboard("{Escape}"); expect(guard.hasChanges()).toBe(true);
      await user.click(screen.getByRole("button", { name: "Resume stock link draft" })); expect(screen.getByLabelText("Pantry item")).toHaveValue(uuid);
      fetch.mockImplementationOnce(async () => json({ error: "Ingredient changed", code: "planning_conflict" }, 409));
      await user.click(screen.getByRole("button", { name: "Confirm stock link" }));
      expect(await screen.findByRole("alert")).toHaveTextContent("Your selection is kept"); expect(screen.getByLabelText("Pantry item")).toHaveValue(uuid);
      await user.keyboard("{Escape}");
      await user.click(screen.getByRole("button", { name: "Refresh ingredient stock" })); await screen.findByText("No confirmed Pantry link");
      expect(guard.hasChanges()).toBe(true);
      await user.click(screen.getByRole("button", { name: "Resume stock link draft" }));
      vi.spyOn(window, "confirm").mockReturnValue(true); await user.click(screen.getByRole("button", { name: "Discard link draft" })); expect(guard.hasChanges()).toBe(false);
    } finally { detach(); }
  });
  it("keeps an operational stock error local to the optional extension and retries", async () => {
    const { fetch } = fixture(); const user = userEvent.setup();
    render(<WeeklyPlanner shoppingLists={[]} stockExtension={(date, changed) => <PlanningStockExtension scheduledOn={date} onLinkChange={changed} />} />);
    await screen.findByText(/No active procurement run/);
    fetch.mockImplementationOnce(async () => json({ error: "Stock temporarily unavailable; no stock assumed" }, 503));
    await user.click(screen.getByRole("button", { name: "Review ingredient stock" })); expect(await screen.findByRole("alert")).toHaveTextContent("no stock assumed");
    expect(screen.getByRole("button", { name: "Plan a meal" })).toBeEnabled();
    await user.click(screen.getByRole("button", { name: "Retry ingredient stock" })); await screen.findByText("No confirmed Pantry link");
  });
  it("ignores a late stock response after a changed week and aborts an unmounted write", async () => {
    const { fetch } = fixture(); const user = userEvent.setup();
    const view = render(<PlanningStockExtension scheduledOn="2026-10-19" />);
    let finish!: (response: Response) => void; let signal: AbortSignal | null | undefined;
    fetch.mockImplementationOnce((input, init) => { signal = init?.signal; return new Promise(resolve => { finish = resolve; }); });
    await user.click(screen.getByRole("button", { name: "Review ingredient stock" }));
    view.rerender(<PlanningStockExtension scheduledOn="2026-10-26" />); await screen.findByText("No confirmed Pantry link"); expect(signal?.aborted).toBe(true);
    await act(async () => finish(json({ snapshot: { scheduledOn: "Late old week" } }))); expect(screen.queryByText(/Late old week/)).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Link Pantry item" })); await user.selectOptions(screen.getByLabelText("Pantry item"), uuid);
    fetch.mockImplementationOnce((input, init) => { signal = init?.signal; return new Promise(resolve => { finish = resolve; }); });
    await user.click(screen.getByRole("button", { name: "Confirm stock link" })); expect(screen.getByRole("button", { name: "Saving…" })).toBeDisabled();
    view.unmount(); expect(signal?.aborted).toBe(true); await act(async () => finish(json({ ingredient: initial })));
  });
  it("removes a saved link from the recipe editor using Planning only", async () => {
    const { prelink, calls } = fixture(); prelink(); const user = userEvent.setup(); vi.spyOn(window, "confirm").mockReturnValue(true);
    render(<RecipeEditor recipe={null} open apiClient={requestJson} onClose={() => {}} onDiscard={() => {}} onSaved={() => {}} />);
    await waitFor(() => expect(screen.getByLabelText("Ingredient", { exact: true })).toBeEnabled());
    await user.selectOptions(screen.getByLabelText("Ingredient", { exact: true }), uuid);
    await user.click(screen.getByRole("button", { name: "Remove saved stock link for Rice" }));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Remove saved stock link for Rice" })).not.toBeInTheDocument());
    expect(calls.map(call => call.path)).toEqual(["/api/planning/ingredients", `/api/planning/ingredients/${uuid}/pantry-link`]);
    expect(calls[1]).toMatchObject({ method: "DELETE", body: { expected_revision: 1 } });
  });
});
