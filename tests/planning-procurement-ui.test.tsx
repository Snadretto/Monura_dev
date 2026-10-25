// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import React from "react";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PlanningProcurementExtension } from "@/components/modules/pantry/planning-procurement-extension";
import { createHouseholdDraftGuard } from "@/lib/client/household-drafts";
import { calculateProcurementPreview } from "@/lib/server/modules/planning/procurement-calculation";
import { validateProcurementPreview } from "@/lib/server/modules/planning/procurement-validation";
import type { ProcurementConfirmation, ProcurementPreview } from "@/lib/types";
import { PROCUREMENT_PREVIEW_ID, procurementFixture } from "./helpers/procurement-fixture";

const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });
function fixture() {
  const f = procurementFixture(), calls: { path: string; body: Record<string, unknown>; signal?: AbortSignal | null }[] = [];
  let preview: ProcurementPreview;
  const fetch = vi.fn(async (url: string | URL | Request, init: RequestInit = {}) => {
    const path = String(url), body = JSON.parse(String(init.body)); calls.push({ path, body, signal: init.signal });
    if (path.endsWith("/preview")) {
      const { decisions } = validateProcurementPreview(body);
      preview = { id: PROCUREMENT_PREVIEW_ID, runId: f.input.run.id, runRevision: f.input.run.revision, shoppingList: f.input.shoppingList,
        contextRevision: "context-a", contractVersion: 1, createdAt: "2026-10-19T00:00:00Z", expiresAt: "9999-10-19T00:15:00Z", decisions,
        result: calculateProcurementPreview(f.input, f.stock, decisions) };
      return json({ preview }, 201);
    }
    if (path.endsWith("/confirm")) {
      const confirmation: ProcurementConfirmation = { previewId: preview.id, runId: f.input.run.id, runRevision: 2, shoppingListId: 7,
        confirmedAt: "2026-10-19T00:01:00Z", stockReadAt: f.stock.readAt, stockFingerprint: "stock", inputFingerprint: "input",
        createdItemIds: [1], updatedItemIds: [], removedItemIds: [], result: preview.result, decisions: preview.decisions };
      return json({ confirmation });
    }
    throw new Error(`Unexpected request ${path}`);
  });
  vi.stubGlobal("fetch", fetch); return { f, fetch, calls };
}
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
describe("explicit shopping preview UI", () => {
  it("reads only after a request and confirms the concrete target, amounts and origins separately", async () => {
    const { f, calls } = fixture(), changed = vi.fn(), user = userEvent.setup();
    render(<PlanningProcurementExtension run={f.input.run} revisionKey="1" disabled={false} onChanged={changed} />);
    expect(calls).toEqual([]);
    await user.click(screen.getByRole("button", { name: "Preview shopping needs" }));
    const dialog = within(await screen.findByRole("dialog"));
    expect(await dialog.findByText("Target shopping list: Weekly shopping")).toBeVisible();
    expect(dialog.getAllByText("350 g", { selector: "dd" })).toHaveLength(2);
    await user.click(dialog.getByText("Amounts, rounding and meal origins"));
    expect(dialog.getByText(/2026-10-27 · Another rice dish/)).toBeVisible();
    expect(calls.filter(call => call.path.endsWith("/confirm"))).toHaveLength(0);
    await user.click(dialog.getByRole("button", { name: "Confirm shopping update" }));
    expect(await dialog.findByText("Shopping list updated")).toBeVisible(); expect(changed).toHaveBeenCalledTimes(1);
    expect(calls[1].body).toEqual({ preview_id: PROCUREMENT_PREVIEW_ID, expected_revision: 1, acknowledgements: [], expiry_decisions: [], purchase_decisions: [] });
    expect(dialog.getByText("Pantry stock was not changed.")).toBeVisible();
  });
  it("requires purchase clarification, a new decision preview and individual acknowledgements", async () => {
    const { f, calls } = fixture(), user = userEvent.setup();
    f.input.generated.push({ itemId: 1, generationId: "gen", ingredientId: "rice", name: "Rice", quantity: "350", unit: "g", provenance: [], checked: true, amount: "350", details: "", notes: "", updatedAt: "x" });
    render(<PlanningProcurementExtension run={f.input.run} revisionKey="1" disabled={false} onChanged={() => {}} />);
    await user.click(screen.getByRole("button", { name: "Preview shopping needs" }));
    const dialog = within(await screen.findByRole("dialog")); await dialog.findByText("Picked: Rice · 350 g");
    expect(dialog.getByRole("button", { name: "Confirm shopping update" })).toBeDisabled();
    await user.selectOptions(dialog.getByLabelText("Purchase handling for Rice"), "purchased_not_stocked");
    expect(dialog.getByLabelText("Available purchased quantity for Rice")).toHaveValue("350");
    expect(calls.filter(call => call.path.endsWith("/confirm"))).toHaveLength(0);
    await user.click(dialog.getByRole("button", { name: "Update shopping preview" }));
    await waitFor(() => expect(dialog.getByLabelText(/Review a purchase already marked picked/)).toBeEnabled());
    expect(dialog.getByRole("button", { name: "Confirm shopping update" })).toBeDisabled();
    await user.click(dialog.getByLabelText(/Review a purchase already marked picked/));
    await user.click(dialog.getByRole("button", { name: "Confirm shopping update" }));
    await dialog.findByText("Shopping list updated");
    expect(calls.at(-1)!.body.purchase_decisions).toEqual([{ shopping_item_id: 1, decision: "purchased_not_stocked", quantity: "350", accept_surplus: false }]);
  });
  it("keeps expiry decisions and closed drafts and rejects a stale confirmation without auto retry", async () => {
    const { f, fetch, calls } = fixture(), user = userEvent.setup();
    f.stock = { ...f.stock, positions: [{ ...f.stock.positions[0], quantity: "0.7", bestBefore: "2026-10-20" }] };
    const view = render(<PlanningProcurementExtension run={f.input.run} revisionKey="1" disabled={false} onChanged={() => {}} />);
    const guard = createHouseholdDraftGuard(), detach = guard.attach(view.container);
    try {
      await user.click(screen.getByRole("button", { name: "Preview shopping needs" }));
      const dialog = within(await screen.findByRole("dialog"));
      await user.click(await dialog.findByLabelText(/Include Rice: 0.7 kg in Shelf/));
      await user.keyboard("{Escape}"); expect(screen.queryByRole("dialog")).not.toBeInTheDocument(); expect(guard.hasChanges()).toBe(true);
      await user.click(screen.getByRole("button", { name: "Open shopping review" }));
      expect(dialog.getByLabelText(/Include Rice/)).toBeChecked();
      await user.click(dialog.getByRole("button", { name: "Update shopping preview" }));
      await waitFor(() => expect(dialog.getByLabelText(/Review stock whose best-before/)).toBeEnabled());
      await user.click(dialog.getByLabelText(/Review stock whose best-before/));
      fetch.mockImplementationOnce(async () => json({ error: "Stock changed. Create and review a new preview." }, 409));
      await user.click(dialog.getByRole("button", { name: "Confirm shopping update" }));
      expect(await dialog.findByRole("alert")).toHaveTextContent("Stock changed");
      expect(dialog.getByRole("button", { name: "Confirm shopping update" })).toBeDisabled();
      expect(dialog.getByLabelText(/Include Rice/)).toBeChecked();
      expect(fetch.mock.calls.filter(([path]) => String(path).endsWith("/confirm"))).toHaveLength(1);
      vi.spyOn(window, "confirm").mockReturnValue(true);
      await user.click(dialog.getByRole("button", { name: "Discard shopping review" })); expect(guard.hasChanges()).toBe(false);
    } finally { detach(); }
  });
  it("recovers an uncertain commit by explicitly retrying the identical confirmation body", async () => {
    const { f, fetch, calls } = fixture(), user = userEvent.setup(), changed = vi.fn();
    render(<PlanningProcurementExtension run={f.input.run} revisionKey="1" disabled={false} onChanged={changed} />);
    await user.click(screen.getByRole("button", { name: "Preview shopping needs" }));
    const dialog = within(await screen.findByRole("dialog")); await dialog.findByText("Target shopping list: Weekly shopping");
    let attempted!: string;
    fetch.mockImplementationOnce(async (url, init) => { attempted = String(init?.body); throw new TypeError("Connection lost after commit"); });
    await user.click(dialog.getByRole("button", { name: "Confirm shopping update" }));
    await dialog.findByText(/The outcome is uncertain/); expect(changed).not.toHaveBeenCalled();
    expect(dialog.getByRole("button", { name: "Update shopping preview" })).toBeDisabled();
    await user.click(dialog.getByRole("button", { name: "Retry same confirmation" }));
    await dialog.findByText("Shopping list updated"); expect(JSON.stringify(calls.at(-1)!.body)).toBe(attempted);
    expect(changed).toHaveBeenCalledTimes(1);
  });
  it("invalidates local revisions, ignores late reads after run changes and aborts unmounted writes", async () => {
    const { f, fetch } = fixture(), user = userEvent.setup(), changed = vi.fn();
    const view = render(<PlanningProcurementExtension run={f.input.run} revisionKey="1" disabled={false} onChanged={changed} />);
    await user.click(screen.getByRole("button", { name: "Preview shopping needs" }));
    const dialog = within(await screen.findByRole("dialog")); await dialog.findByText("Target shopping list: Weekly shopping");
    view.rerender(<PlanningProcurementExtension run={f.input.run} revisionKey="2" disabled={false} onChanged={changed} />);
    expect(dialog.getByRole("button", { name: "Confirm shopping update" })).toBeDisabled();
    let finish!: (value: Response) => void, signal: AbortSignal | null | undefined;
    fetch.mockImplementationOnce((url, init) => { signal = init?.signal; return new Promise(resolve => { finish = resolve; }); });
    await user.click(dialog.getByRole("button", { name: "Update shopping preview" }));
    expect(dialog.getByRole("button", { name: "Close shopping review" })).toBeDisabled();
    view.unmount(); expect(signal?.aborted).toBe(true);
    await act(async () => finish(json({ preview: { shoppingList: { name: "Late household" } } })));
    expect(changed).not.toHaveBeenCalled(); expect(screen.queryByText(/Late household/)).not.toBeInTheDocument();
  });
  it("keeps stock outages local and never assumes a purchasable empty inventory", async () => {
    const { f, fetch } = fixture(), user = userEvent.setup();
    render(<><button type="button">Edit meals independently</button><PlanningProcurementExtension run={f.input.run} revisionKey="1" disabled={false} onChanged={() => {}} /></>);
    fetch.mockImplementationOnce(async () => json({ error: "Pantry stock unavailable; retry later" }, 503));
    await user.click(screen.getByRole("button", { name: "Preview shopping needs" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Pantry stock unavailable");
    expect(screen.queryByRole("button", { name: "Confirm shopping update" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Edit meals independently" })).toBeEnabled();
  });
});
