// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import React from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { StockBookingPanel } from "@/components/modules/pantry/stock-booking-panel";
import { requestJson, type ModuleApiClient } from "@/lib/client/api-client";
import type { StockBooking, StockBookingEvent, StockBookingSource, StockBookingWorkspace } from "@/lib/stock-bookings";

const source: StockBookingSource = { kind: "purchase", id: "11", key: "purchase11", label: "Rice purchase", detail: "1 kg", fingerprint: "a".repeat(64), ingredients: [] };
const item = { id: 1, name: "Rice", category: "Pantry", standardItemId: 7, storageZone: "Shelf", quantity: 1000, unit: "g", minimumQuantity: 0, bestBefore: null, notes: "", createdAt: "2026-12-07", updatedAt: "2026-12-07", expiryState: "none", daysUntilExpiry: null, isLowStock: false, isTrackedCategory: true, fingerprint: "b".repeat(64) } as StockBookingWorkspace["items"][number];
const event: StockBookingEvent = { id: "op1", bookingId: "booking1", revision: 1, action: "post", kind: "purchase", createdAt: "2026-12-07", actorId: "synthetic", reason: "", allocations: [{ itemId: 1, createdAt: item.createdAt, standardItemId: 7, referenceId: "ref7", name: "Rice", zone: "Shelf", bestBefore: null, quantity: "125", unit: "g", ingredientId: null }], skipped: [], changes: [{ itemId: 1, name: "Rice", zone: "Shelf", unit: "g", before: "1000", after: "1125" }] };
const booking: StockBooking = { id: "booking1", source, current: event, events: [event] };
const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status });
function fixture(selected = source, saved: StockBooking[] = []) {
  const workspace: StockBookingWorkspace = { sources: [selected], items: [item], catalog: [{ id: 7, referenceId: "ref7", name: "Rice", category: "Pantry", unit: "g", createdAt: "today", updatedAt: "today" }], zones: [], bookings: saved };
  const writes: { path: string; body: string; signal?: AbortSignal | null }[] = [];
  let failure: "network" | "conflict" | null = null;
  const fetch = vi.fn(async (url: string | URL | Request, options: RequestInit = {}) => {
    if (!options.method || options.method === "GET") return json({ workspace });
    writes.push({ path: String(url), body: String(options.body), signal: options.signal });
    if (failure === "network") { failure = null; throw new TypeError("Connection lost after sending"); }
    if (failure === "conflict") { failure = null; return json({ error: "Stock changed. Refresh and review.", code: "planning_conflict" }, 409); }
    workspace.bookings = [booking]; return json({ result: { booking, replayed: writes.length > 1 } });
  });
  vi.stubGlobal("fetch", fetch);
  return { fetch, writes, fail: (mode: typeof failure) => { failure = mode; } };
}
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
async function fillPurchase() {
  await userEvent.click(screen.getByRole("button", { name: "Put away purchases" }));
  fireEvent.change(await screen.findByLabelText("Booking source"), { target: { value: "11" } });
  fireEvent.change(screen.getByLabelText("Stock position 1"), { target: { value: "1" } });
  fireEvent.change(screen.getByLabelText("Actual quantity 1"), { target: { value: "125" } });
  fireEvent.change(screen.getByLabelText("Unit 1"), { target: { value: "g" } });
  await userEvent.click(screen.getByRole("checkbox"));
}
describe("physical stock confirmation editors", () => {
  it("loads only on demand and posts reviewed quantities rather than a shopping checkmark", async () => {
    const f = fixture(); render(<StockBookingPanel kind="purchase" />);
    expect(f.fetch).not.toHaveBeenCalled(); await fillPurchase();
    expect(f.writes).toHaveLength(0);
    await userEvent.click(screen.getByRole("button", { name: "Confirm stock booking" }));
    await screen.findByRole("status");
    expect(f.writes).toHaveLength(1);
    expect(JSON.parse(f.writes[0].body)).toMatchObject({ confirmed: true, source_id: "11", lines: [{ item_id: 1, quantity: "125", unit: "g" }] });
    expect(f.writes[0].signal).toBeInstanceOf(AbortSignal);
    await screen.findByRole("button", { name: "Correct booking" });
  });
  it("freezes and retries an uncertain confirmation byte for byte across closing the editor", async () => {
    const f = fixture(); f.fail("network"); render(<StockBookingPanel kind="purchase" />); await fillPurchase();
    await userEvent.click(screen.getByRole("button", { name: "Confirm stock booking" }));
    await screen.findByText(/result is uncertain/);
    expect(screen.getByLabelText("Actual quantity 1")).toBeDisabled();
    await userEvent.click(screen.getByRole("button", { name: "Close" }));
    await userEvent.click(screen.getByRole("button", { name: "Put away purchases" }));
    await userEvent.click(screen.getByRole("button", { name: "Retry same confirmation" }));
    await screen.findByText(/Previously saved/);
    expect(f.writes).toHaveLength(2); expect(f.writes[0].body).toBe(f.writes[1].body);
  });
  it("retains editable quantities after a definite conflict and reloads only explicitly", async () => {
    const f = fixture(); f.fail("conflict"); render(<StockBookingPanel kind="purchase" />); await fillPurchase();
    await userEvent.click(screen.getByRole("button", { name: "Confirm stock booking" }));
    await screen.findByRole("alert"); expect(screen.getByLabelText("Actual quantity 1")).toHaveValue(125);
    expect(screen.getByLabelText("Actual quantity 1")).toBeEnabled();
    await userEvent.click(screen.getByRole("button", { name: "Refresh stock and history (discard editor)" }));
    await waitFor(() => expect(screen.queryByLabelText("Actual quantity 1")).not.toBeInTheDocument());
    expect(f.writes).toHaveLength(1);
  });
  it("records an explicit cooking omission and never sends an invented stock identity", async () => {
    const cooking = { ...source, kind: "cooking" as const, id: "meal1", ingredients: [{ id: "rice", name: "Rice", unit: "g", quantity: "300", note: "Rinse", standardItemId: null, referenceId: null }] };
    const f = fixture(cooking); render(<StockBookingPanel kind="cooking" from="2026-12-07" />);
    await userEvent.click(screen.getByRole("button", { name: "Record cooking consumption" }));
    fireEvent.change(await screen.findByLabelText("Booking source"), { target: { value: "meal1" } });
    expect(within(screen.getByLabelText("Stock position 1")).queryByRole("option", { name: /Shelf/ })).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Stock position 1"), { target: { value: "skip" } });
    fireEvent.change(screen.getByLabelText("Omission reason"), { target: { value: "Used freshly purchased portion" } });
    await userEvent.click(screen.getByRole("checkbox")); await userEvent.click(screen.getByRole("button", { name: "Confirm stock booking" }));
    await waitFor(() => expect(f.writes).toHaveLength(1));
    expect(JSON.parse(f.writes[0].body)).toMatchObject({ lines: [], skipped: [{ ingredient_id: "rice", reason: "Used freshly purchased portion" }] });
    expect(String(f.fetch.mock.calls[0][0])).toContain("to=2026-12-13");
  });
  it("opens independent Pantry corrections and reversal without touching the source API", async () => {
    const f = fixture(source, [booking]); render(<StockBookingPanel />);
    await userEvent.click(screen.getByRole("button", { name: "Stock booking history" }));
    await userEvent.click(await screen.findByRole("button", { name: "Reverse booking" }));
    fireEvent.change(screen.getByLabelText("Correction reason (required)"), { target: { value: "Returned purchase" } });
    await userEvent.click(screen.getByRole("checkbox")); await userEvent.click(screen.getByRole("button", { name: "Confirm reversal" }));
    await waitFor(() => expect(f.writes).toHaveLength(1));
    expect(f.writes[0].path).toBe("/api/pantry/stock-bookings/booking1/reverse");
    expect(JSON.parse(f.writes[0].body)).toMatchObject({ expected_revision: 1, reason: "Returned purchase" });
    expect(f.fetch.mock.calls.every(([path]) => String(path).startsWith("/api/pantry/"))).toBe(true);
  });
  it("aborts outstanding workspace reads on household/module disposal", async () => {
    let signal: AbortSignal | undefined;
    const client = vi.fn((_url: string, options?: RequestInit) => { signal = options?.signal as AbortSignal; return new Promise<never>(() => {}); });
    const view = render(<StockBookingPanel apiClient={client} kind="purchase" />);
    await userEvent.click(screen.getByRole("button", { name: "Put away purchases" }));
    expect(signal?.aborted).toBe(false); view.unmount(); expect(signal?.aborted).toBe(true);
  });
  it("disposes a closed uncertain draft when the captured household client changes", async () => {
    const f = fixture(); f.fail("network");
    const a: ModuleApiClient = (url, options) => requestJson(url, options);
    const b: ModuleApiClient = (url, options) => requestJson(url, options);
    const view = render(<StockBookingPanel apiClient={a} kind="purchase" />); await fillPurchase();
    await userEvent.click(screen.getByRole("button", { name: "Confirm stock booking" }));
    await screen.findByText(/result is uncertain/);
    await userEvent.click(screen.getByRole("button", { name: "Close" }));
    view.rerender(<StockBookingPanel apiClient={b} kind="purchase" />);
    expect(f.writes[0].signal?.aborted).toBe(true);
    await userEvent.click(screen.getByRole("button", { name: "Put away purchases" }));
    await screen.findByLabelText("Booking source");
    expect(screen.queryByRole("button", { name: "Retry same confirmation" })).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Actual quantity 1")).not.toBeInTheDocument();
    expect(f.writes).toHaveLength(1);
  });
});
