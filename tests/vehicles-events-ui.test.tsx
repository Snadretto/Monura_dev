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

describe("Vehicle service event UI", () => {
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
