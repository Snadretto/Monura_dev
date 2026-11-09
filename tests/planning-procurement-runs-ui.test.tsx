// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import React from "react";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { ProcurementRuns } from "@/components/modules/planning/procurement-runs";
import type { ProcurementRun, ShoppingList } from "@/lib/types";

afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
it("retains Planning-owned run creation, range editing, closed drafts and explicit completion independently of Recipes", async () => {
  const list: ShoppingList = { id: 1, name: "Weekly trip", notes: "", totalItems: 0, checkedItems: 0, pendingItems: 0, items: [], createdAt: "x", updatedAt: "x" };
  let run: ProcurementRun | null = null;
  const calls: { path: string; method: string; body: Record<string, unknown> | null }[] = [];
  vi.stubGlobal("fetch", vi.fn(async (input: string, init: RequestInit = {}) => {
    const method = init.method || "GET", body = init.body ? JSON.parse(String(init.body)) : null;
    calls.push({ path: input, method, body });
    if (!input.startsWith("/api/planning/procurement-runs")) throw new Error(`Foreign request: ${input}`);
    if (method !== "GET") {
      run = method === "POST" && !input.endsWith("/close")
        ? { id: "run1", startOn: body.start_on, endOn: body.end_on, shoppingListId: body.shopping_list_id, status: "active", revision: 1, createdAt: "x", updatedAt: "x" }
        : { ...run!, revision: run!.revision + 1, ...(input.endsWith("/close") ? { status: "closed" as const } : { startOn: body.start_on, endOn: body.end_on }) };
    }
    return new Response(JSON.stringify(method === "GET" ? { runs: run ? [run] : [] } : { run }), { status: method === "POST" ? 201 : 200 });
  }));
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(true), user = userEvent.setup();
  const view = render(<ProcurementRuns from="2026-12-28" to="2027-01-03" lists={[list]} />);
  await screen.findByText(/No active procurement run/);
  await user.click(screen.getByRole("button", { name: "Start procurement run" }));
  await user.selectOptions(screen.getByLabelText("Target shopping list"), "1");
  await user.keyboard("{Escape}");
  await user.click(screen.getByRole("button", { name: "Resume run draft" }));
  expect(screen.getByLabelText("Target shopping list")).toHaveValue("1");
  await user.click(screen.getByRole("button", { name: "Save procurement run" }));
  await screen.findByText("Active run");
  view.rerender(<ProcurementRuns from="2027-01-04" to="2027-01-10" lists={[list]} />);
  expect(screen.getByText("Active run")).toBeInTheDocument();
  expect(calls.filter(call => call.method === "POST")).toHaveLength(1);
  await user.click(screen.getByRole("button", { name: "Edit run range" }));
  fireEvent.change(screen.getByLabelText("Run end"), { target: { value: "2027-01-10" } });
  await user.click(screen.getByRole("button", { name: "Save procurement run" }));
  await screen.findByText("Active run");
  expect(within(screen.getByRole("region", { name: "Procurement run" })).getByText("2027-01-10")).toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Close run" }));
  await screen.findByText(/No active procurement run/);
  expect(confirm).toHaveBeenCalledWith(expect.stringContaining("physical stock changes"));
  expect(calls.find(call => call.path.endsWith("/close"))?.body).toEqual({ expected_revision: 2, inventory_reconciled: true });
});
