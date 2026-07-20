// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import React from "react";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { VehicleTechnicalPanel } from "@/components/modules/vehicles/vehicle-technical-panel";
import type { Vehicle, VehicleTechnicalProfile } from "@/lib/types";

afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
const VEHICLE: Vehicle = { id: 7, name: "Test car", vehicleType: "car", manufacturer: "Volvo", model: "V60", variant: "", modelYear: 2024, vin: "", registrationNumber: "ZH 7", ownershipType: "owned", acquisitionDate: "2026-01-01", acquisitionOdometerKm: 1000, acquisitionCostRappen: 0, energyType: "petrol", notes: "", createdAt: "2026-01-01T00:00:00Z", updatedAt: "2026-01-01T00:00:00Z" };
const EMPTY: VehicleTechnicalProfile = { vehicleId: 7, typeApprovalNumber: "", powerKw: null, displacementCc: null, curbWeightKg: null, grossWeightKg: null, payloadKg: null, towingCapacityKg: null, seats: null, notes: "", attributes: [], createdAt: null, updatedAt: null };

describe("Vehicle technical data UI", () => {
  it("stores core and custom type-approval specifications", async () => {
    const user = userEvent.setup(); let body: Record<string, unknown> | null = null;
    vi.stubGlobal("fetch", vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const method = (init?.method || "GET").toUpperCase();
      if (method === "GET") return Response.json({ technical: EMPTY });
      body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      return Response.json({ technical: { ...EMPTY, typeApprovalNumber: "1AB234", powerKw: 152.375, seats: 5, attributes: [{ id: 1, name: "Wheelbase", value: "2872", unit: "mm" }], createdAt: "2026-07-20T00:00:00Z", updatedAt: "2026-07-20T00:00:00Z" } });
    }));
    render(<VehicleTechnicalPanel vehicle={VEHICLE} />);
    const region = await screen.findByRole("region", { name: "Technical vehicle data" });
    await user.type(within(region).getByLabelText("Type approval number"), "1AB234");
    await user.type(within(region).getByLabelText("Power (kW)"), "152.375");
    await user.type(within(region).getByLabelText("Seats"), "5");
    await user.click(within(region).getByRole("button", { name: "Add specification" }));
    await user.type(within(region).getByLabelText("Specification"), "Wheelbase");
    await user.type(within(region).getByLabelText("Value"), "2872");
    await user.type(within(region).getByLabelText("Unit"), "mm");
    await user.click(within(region).getByRole("button", { name: "Save technical data" }));
    expect(await within(region).findByText("Technical data saved.")).toBeInTheDocument();
    expect(body).toMatchObject({ type_approval_number: "1AB234", power_kw: "152.375", seats: "5", attributes: [{ name: "Wheelbase", value: "2872", unit: "mm" }] });
  });
});
