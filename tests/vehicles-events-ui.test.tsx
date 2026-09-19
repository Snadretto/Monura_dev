// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import React from "react";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { VehicleEventsPanel } from "@/components/modules/vehicles/vehicle-events-panel";
import type { Vehicle, VehicleEvent, VehicleEventSummary } from "@/lib/types";

afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
const VEHICLE: Vehicle = { id: 7, name: "Test car", vehicleType: "car", manufacturer: "Volvo", model: "V60", variant: "", modelYear: 2024, vin: "", registrationNumber: "ZH 7", ownershipType: "owned", acquisitionDate: "2026-01-01", acquisitionOdometerKm: 1000, acquisitionCostRappen: 0, energyType: "petrol", notes: "", createdAt: "2026-01-01T00:00:00Z", updatedAt: "2026-01-01T00:00:00Z" };
const EMPTY: VehicleEventSummary = { vehicleId: 7, totalCostRappen: 0, latestService: null, serviceReminderDue: false, entries: [] };
const EXISTING: VehicleEvent = {
  id: 1, vehicleId: 7, eventType: "service", occurredOn: "2026-07-01", odometerKm: 70000,
  provider: "Garage", description: "Annual service", modificationStatus: null, cleaningScope: null,
  totalCostRappen: 25000, documentId: null, documentTitle: null, nextDueOn: null,
  nextDueOdometerKm: null, serviceDue: false,
  items: [{ id: 1, description: "Labour", costRappen: 20000 }, { id: 2, description: "Oil", costRappen: 5000 }],
  createdAt: "2026-07-01T00:00:00Z", updatedAt: "2026-07-01T00:00:00Z"
};

async function renderCostValidationPanel(editing = false) {
  const user = userEvent.setup();
  const writes: Array<{ method: string; path: string; body: Record<string, unknown> }> = [];
  const onCostsChanged = vi.fn();
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input : input.url, "http://localhost");
    const method = (init?.method || "GET").toUpperCase();
    if (method === "GET" && url.pathname.endsWith("/events")) {
      return Response.json({ events: editing ? { ...EMPTY, totalCostRappen: 25000, latestService: EXISTING, entries: [EXISTING] } : EMPTY });
    }
    if (method === "GET" && url.pathname.endsWith("/documents")) {
      return Response.json({ documents: { vehicleId: 7, vignetteCostRappen: 0, vignettes: [], documents: [] } });
    }
    if (method === "POST" || method === "PUT") {
      writes.push({ method, path: url.pathname, body: JSON.parse(String(init?.body)) });
      return Response.json({ events: EMPTY });
    }
    throw new Error(`Unexpected request: ${method} ${url.pathname}`);
  }));
  render(<VehicleEventsPanel vehicle={VEHICLE} onCostsChanged={onCostsChanged} />);
  if (editing) await user.click(await screen.findByRole("button", { name: "Edit" }));
  else {
    await screen.findByText("No service or vehicle events yet.");
    await user.type(screen.getByLabelText("Description"), "New vehicle event");
  }
  return { user, writes, onCostsChanged };
}

describe("Vehicle service event UI", () => {
  it.each(["service", "repair", "cleaning", "modification", "insurance"])(
    "blocks an unnamed cost before submitting a new %s event and preserves the draft",
    async (eventType) => {
      const { user, writes, onCostsChanged } = await renderCostValidationPanel();
      await user.selectOptions(screen.getByLabelText("Type"), eventType);
      await user.type(screen.getByLabelText("Cost (CHF)"), "120");
      await user.click(screen.getByRole("button", { name: "Add event" }));

      const error = screen.getByRole("alert");
      expect(error).toHaveTextContent("Cost item 1: Enter a description for the amount.");
      expect(screen.getByLabelText("Cost item")).toHaveAttribute("aria-invalid", "true");
      expect(screen.getByLabelText("Cost item")).toHaveAccessibleDescription(error.textContent!);
      expect(screen.getByLabelText("Cost item")).toHaveFocus();
      expect(screen.getByLabelText("Cost (CHF)")).toHaveValue(120);
      expect(screen.getByLabelText("Description")).toHaveValue("New vehicle event");
      expect(screen.getByLabelText("Type")).toHaveValue(eventType);
      expect(writes).toEqual([]);
      expect(onCostsChanged).not.toHaveBeenCalled();
      expect(screen.getByRole("button", { name: "Add event" })).toBeEnabled();
    }
  );

  it.each(["", "   "])("validates an explicit zero with description %j and allows correction", async (description) => {
    const { user, writes, onCostsChanged } = await renderCostValidationPanel();
    if (description) await user.type(screen.getByLabelText("Cost item"), description);
    await user.type(screen.getByLabelText("Cost (CHF)"), "0");
    await user.click(screen.getByRole("button", { name: "Add event" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Cost item 1:");
    expect(screen.getByLabelText("Cost (CHF)")).toHaveValue(0);
    expect(screen.getByLabelText("Cost item")).toHaveValue(description);
    expect(writes).toEqual([]);
    expect(onCostsChanged).not.toHaveBeenCalled();

    await user.type(screen.getByLabelText("Cost item"), "Complimentary inspection");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByLabelText("Cost item")).not.toHaveAttribute("aria-invalid", "true");
    await user.click(screen.getByRole("button", { name: "Add event" }));
    await screen.findByText("Vehicle event added.");
    expect(writes).toHaveLength(1);
    expect(writes[0]?.body.items).toEqual([{ description: "Complimentary inspection", cost: "0" }]);
    expect(onCostsChanged).toHaveBeenCalledTimes(1);
  });

  it("identifies an invalid row among valid and unused rows without dropping its amount", async () => {
    const { user, writes } = await renderCostValidationPanel();
    await user.type(screen.getByLabelText("Cost item"), "Labour");
    await user.type(screen.getByLabelText("Cost (CHF)"), "200");
    await user.click(screen.getByRole("button", { name: "Add cost item" }));
    await user.click(screen.getByRole("button", { name: "Add cost item" }));
    await user.type(screen.getAllByLabelText("Cost item")[2]!, "   ");
    await user.type(screen.getAllByLabelText("Cost (CHF)")[2]!, "120.50");
    await user.click(screen.getByRole("button", { name: "Add event" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Cost item 3:");
    expect(screen.getAllByLabelText("Cost item")[2]).toHaveFocus();
    expect(screen.getAllByLabelText("Cost item")[0]).toHaveValue("Labour");
    expect(screen.getAllByLabelText("Cost (CHF)")[0]).toHaveValue(200);
    expect(screen.getAllByLabelText("Cost (CHF)")[2]).toHaveValue(120.5);
    expect(writes).toEqual([]);

    await user.type(screen.getAllByLabelText("Cost item")[2]!, "Oil");
    await user.click(screen.getByRole("button", { name: "Add event" }));
    await screen.findByText("Vehicle event added.");
    expect(writes[0]?.body.items).toEqual([{ description: "Labour", cost: "200" }, { description: "Oil", cost: "120.5" }]);
  });

  it.each(["50", "0"])("protects existing positions when editing an unnamed %s CHF row", async (cost) => {
    const { user, writes, onCostsChanged } = await renderCostValidationPanel(true);
    const description = screen.getAllByLabelText("Cost item")[1]!;
    await user.clear(description);
    await user.type(description, "   ");
    await user.clear(screen.getAllByLabelText("Cost (CHF)")[1]!);
    await user.type(screen.getAllByLabelText("Cost (CHF)")[1]!, cost);
    await user.click(screen.getByRole("button", { name: "Save event" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Cost item 2:");
    expect(screen.getAllByLabelText("Cost item")[1]).toHaveFocus();
    expect(screen.getAllByLabelText("Cost item")[0]).toHaveValue("Labour");
    expect(screen.getAllByLabelText("Cost (CHF)")[0]).toHaveValue(200);
    expect(screen.getAllByLabelText("Cost (CHF)")[1]).toHaveValue(Number(cost));
    expect(writes).toEqual([]);
    expect(onCostsChanged).not.toHaveBeenCalled();

    await user.type(description, "Oil corrected");
    await user.click(screen.getByRole("button", { name: "Save event" }));
    await screen.findByText("Vehicle event updated.");
    expect(writes).toHaveLength(1);
    expect(writes[0]).toMatchObject({ method: "PUT", path: "/api/vehicles/7/events/1", body: {
      items: [{ description: "Labour", cost: "200.00" }, { description: "Oil corrected", cost }]
    } });
    expect(onCostsChanged).toHaveBeenCalledTimes(1);
  });

  it("updates row errors after removal and permits discarding an invalid unused amount", async () => {
    const { user, writes } = await renderCostValidationPanel();
    await user.type(screen.getByLabelText("Cost (CHF)"), "120");
    await user.click(screen.getByRole("button", { name: "Add cost item" }));
    await user.type(screen.getAllByLabelText("Cost (CHF)")[1]!, "0");
    await user.click(screen.getByRole("button", { name: "Add event" }));
    expect(screen.getAllByRole("alert")).toHaveLength(2);
    expect(screen.getAllByLabelText("Cost item")[0]).toHaveFocus();
    await user.click(screen.getAllByRole("button", { name: "Remove cost item" })[0]!);
    expect(screen.getByRole("alert")).toHaveTextContent("Cost item 1:");
    expect(screen.getByLabelText("Cost (CHF)")).toHaveValue(0);
    expect(writes).toEqual([]);
    await user.clear(screen.getByLabelText("Cost (CHF)"));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Add event" }));
    await screen.findByText("Vehicle event added.");
    expect(writes[0]?.body.items).toEqual([]);
  });

  it.each([false, true])("ignores whitespace-only unused rows (named zero-cost row: %s)", async (withNamedRow) => {
    const { user, writes } = await renderCostValidationPanel();
    await user.type(screen.getByLabelText("Cost item"), "   ");
    await user.click(screen.getByRole("button", { name: "Add cost item" }));
    if (withNamedRow) await user.type(screen.getAllByLabelText("Cost item")[1]!, "Inspection");
    await user.click(screen.getByRole("button", { name: "Add event" }));
    await screen.findByText("Vehicle event added.");
    expect(writes[0]?.body.items).toEqual(withNamedRow ? [{ description: "Inspection", cost: "0" }] : []);
  });

  it("resets row validation when cancelling an edit", async () => {
    const { user, writes } = await renderCostValidationPanel(true);
    await user.clear(screen.getAllByLabelText("Cost item")[0]!);
    await user.click(screen.getByRole("button", { name: "Save event" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Cost item 1:");
    await user.click(screen.getByRole("button", { name: "Cancel edit" }));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByLabelText("Cost (CHF)")).toHaveValue(null);
    await user.type(screen.getByLabelText("Cost (CHF)"), "120");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(writes).toEqual([]);
  });

  it("adds multiple cost items, a due interval, and an invoice link", async () => {
    const user = userEvent.setup(); const onCostsChanged = vi.fn(); let body: Record<string, unknown> | null = null; let updateBody: Record<string, unknown> | null = null;
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(typeof input === "string" ? input : input instanceof URL ? input : input.url, "http://localhost");
      const method = (init?.method || "GET").toUpperCase();
      if (method === "GET" && url.pathname.endsWith("/events")) return Response.json({ events: EMPTY });
      if (method === "GET" && url.pathname.endsWith("/documents")) return Response.json({ documents: { vehicleId: 7, vignetteCostRappen: 0, vignettes: [], documents: [{ id: 31, vehicleId: 7, documentType: "invoice", title: "Service invoice", fileName: "service.pdf", mimeType: "application/pdf", sizeBytes: 10, sha256: "a".repeat(64), notes: "", createdAt: "2026-07-01T00:00:00Z", updatedAt: "2026-07-01T00:00:00Z" }] } });
      if (method === "POST" || method === "PUT") {
        const requestBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
        if (method === "POST") body = requestBody;
        else updateBody = requestBody;
        const entry: VehicleEvent = { id: 1, vehicleId: 7, eventType: "service", occurredOn: String(requestBody.occurred_on), odometerKm: 70_000, provider: "Garage", description: String(requestBody.description), modificationStatus: null, cleaningScope: null, totalCostRappen: 25_000, documentId: 31, documentTitle: "Service invoice", nextDueOn: "2027-07-01", nextDueOdometerKm: 85_000, serviceDue: false, items: [{ id: 1, description: "Labour", costRappen: 20_000 }, { id: 2, description: "Oil", costRappen: 5_000 }], createdAt: "2026-07-20T00:00:00Z", updatedAt: "2026-07-20T00:00:00Z" };
        return Response.json({ events: { vehicleId: 7, totalCostRappen: 25_000, latestService: entry, serviceReminderDue: false, entries: [entry] } });
      }
      throw new Error(`Unexpected request: ${method} ${url.pathname}`);
    }));
    render(<VehicleEventsPanel vehicle={VEHICLE} onCostsChanged={onCostsChanged} />);
    const region = await screen.findByRole("region", { name: "Service and vehicle events" });
    expect(await within(region).findByText("No service or vehicle events yet.")).toBeInTheDocument();
    await user.type(within(region).getByLabelText("Description"), "Annual service");
    await user.type(within(region).getByLabelText("Provider"), "Garage");
    await user.type(within(region).getByLabelText("Odometer reading (km)"), "70000");
    await user.type(within(region).getByLabelText("Next service date"), "2027-07-01");
    await user.type(within(region).getByLabelText("Next service odometer (km)"), "85000");
    await user.selectOptions(within(region).getByLabelText("Invoice or receipt"), "31");
    await user.type(within(region).getByLabelText("Cost item"), "Labour");
    await user.type(within(region).getByLabelText("Cost (CHF)"), "200");
    await user.click(within(region).getByRole("button", { name: "Add cost item" }));
    await user.type(within(region).getAllByLabelText("Cost item")[1]!, "Oil");
    await user.type(within(region).getAllByLabelText("Cost (CHF)")[1]!, "50");
    await user.click(within(region).getByRole("button", { name: "Add event" }));
    expect(await within(region).findByText("Vehicle event added.")).toBeInTheDocument();
    expect(body).toMatchObject({ document_id: "31", next_due_on: "2027-07-01", next_due_odometer_km: "85000", items: [{ description: "Labour", cost: "200" }, { description: "Oil", cost: "50" }] });
    await user.click(within(region).getByRole("button", { name: "Edit" }));
    const description = within(region).getByLabelText("Description");
    await user.clear(description);
    await user.type(description, "Annual service corrected");
    await user.click(within(region).getByRole("button", { name: "Save event" }));
    expect(await within(region).findByText("Vehicle event updated.")).toBeInTheDocument();
    expect(updateBody).toMatchObject({ description: "Annual service corrected", document_id: "31" });
    expect(onCostsChanged).toHaveBeenCalledTimes(2);
  });
});
