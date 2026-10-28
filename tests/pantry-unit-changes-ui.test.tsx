// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import React from "react";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PantryApp } from "@/components/modules/pantry/pantry-app";
import type { requestJson } from "@/lib/client/api-client";
import type { PantryItem } from "@/lib/types";

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const item: PantryItem = {
  id: 1, name: "Rice", category: "Pantry", standardItemId: null, storageZone: "Shelf",
  quantity: 1, minimumQuantity: 0.25, unit: "kg", notes: "Keep note", bestBefore: null,
  createdAt: "2026-10-14T12:00:00Z", updatedAt: "2026-10-14T12:00:00Z", expiryState: "none",
  daysUntilExpiry: null, isLowStock: false, isTrackedCategory: true
};

async function editor(unit = "kg", failSave = false) {
  const requests: Array<{ path: string; options: RequestInit }> = [];
  const apiClient = (async (path: string, options: RequestInit = {}) => {
    requests.push({ path, options });
    if (!options.method || options.method === "GET") {
      if (path === "/api/items") return { items: [{ ...item, unit }] };
      if (path === "/api/pantry-standard-items") return { items: [{ id: 10, name: "Catalog rice", unit: "g", category: "Pantry" }] };
      if (path === "/api/zones") return { zones: [{ id: 1, name: "Shelf", acceptanceMode: "universal", floor: "", room: "", details: "" }] };
      if (path === "/api/overview") return { stats: { totalItems: 1 }, categories: ["Pantry"], storageZones: ["Shelf"], alerts: [] };
    }
    if (path === "/api/items/1" && options.method === "PATCH") {
      if (failSave) throw new Error("Synthetic save failure");
      return { item };
    }
    throw new Error(`Unexpected request: ${options.method} ${path}`);
  }) as typeof requestJson;
  render(<PantryApp apiClient={apiClient} section="inventory" onSectionChange={vi.fn()}
    openItemRequest={null} onOpenItemRequestHandled={vi.fn()} />);
  const user = userEvent.setup();
  const card = (await screen.findByRole("heading", { name: "Rice" })).closest("article")!;
  await user.click(within(card).getByRole("button", { name: "Edit" }));
  const dialog = await screen.findByRole("dialog");
  return { user, dialog, requests };
}

describe("Pantry unit changes in the editor", () => {
  it("converts both amounts visibly and submits target quantities", async () => {
    const { user, dialog, requests } = await editor();
    await user.selectOptions(within(dialog).getByLabelText("Unit"), "g");
    expect(within(dialog).getByLabelText("Quantity")).toHaveValue(1000);
    expect(within(dialog).getByLabelText("Reserve target")).toHaveValue(250);
    expect(within(dialog).getByText(/Quantities converted from kg to g/)).toBeVisible();
    await user.click(within(dialog).getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(requests.some(request => request.options.method === "PATCH")).toBe(true));
    const mutation = requests.find(request => request.options.method === "PATCH")!;
    expect(JSON.parse(String(mutation.options.body))).toMatchObject({ unit: "g", quantity: "1000",
      minimum_quantity: "250", confirm_unit_change: true, notes: "Keep note" });
    expect(mutation.options.signal).toBeInstanceOf(AbortSignal);
  });

  it("requires new amounts and explicit confirmation for package units", async () => {
    const { user, dialog, requests } = await editor("pack");
    await user.selectOptions(within(dialog).getByLabelText("Unit"), "g");
    const quantity = within(dialog).getByLabelText("Quantity"), reserve = within(dialog).getByLabelText("Reserve target");
    expect(quantity).toHaveValue(null);
    expect(reserve).toHaveValue(null);
    await user.click(within(dialog).getByRole("button", { name: "Save changes" }));
    expect(requests.some(request => request.options.method === "PATCH")).toBe(false);
    await user.type(quantity, "500");
    await user.type(reserve, "100");
    await user.click(within(dialog).getByRole("button", { name: "Save changes" }));
    expect(requests.some(request => request.options.method === "PATCH")).toBe(false);
    await user.click(within(dialog).getByRole("checkbox", { name: "I confirm the quantity and reserve target in g." }));
    await user.click(within(dialog).getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(requests.some(request => request.options.method === "PATCH")).toBe(true));
    expect(JSON.parse(String(requests.find(request => request.options.method === "PATCH")!.options.body)))
      .toMatchObject({ quantity: "500", minimum_quantity: "100", unit: "g", confirm_unit_change: true });
  });

  it("converts free inventory when assigning a compatible catalog item", async () => {
    const { user, dialog } = await editor();
    await user.selectOptions(within(dialog).getByLabelText("Entry type"), "standardized");
    await user.selectOptions(within(dialog).getByLabelText("Standardized item"), "10");
    expect(within(dialog).getByLabelText("Quantity")).toHaveValue(1000);
    expect(within(dialog).getByLabelText("Reserve target")).toHaveValue(250);
    expect(within(dialog).getByLabelText("Unit")).toHaveValue("g");
  });

  it("preserves a converted draft and its errors when saving fails", async () => {
    const { user, dialog } = await editor("kg", true);
    await user.selectOptions(within(dialog).getByLabelText("Unit"), "g");
    await user.click(within(dialog).getByRole("button", { name: "Save changes" }));
    expect(await within(dialog).findByText("Synthetic save failure")).toBeVisible();
    expect(within(dialog).getByLabelText("Quantity")).toHaveValue(1000);
    expect(within(dialog).getByLabelText("Reserve target")).toHaveValue(250);
    expect(dialog).toHaveAttribute("open");
  });
});
