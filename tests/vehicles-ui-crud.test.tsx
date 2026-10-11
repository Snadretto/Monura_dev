// @vitest-environment jsdom

import "@testing-library/jest-dom/vitest";

import React from "react";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { VehiclesApp } from "@/components/modules/vehicles/vehicles-app";
import { createHouseholdApiClient } from "@/lib/client/api-client";
import { VehicleApiProvider } from "@/components/modules/vehicles/vehicle-api";
import type { Vehicle, VehicleFleetSummary } from "@/lib/types";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("Vehicles UI CRUD", () => {
  it("creates a vehicle through the protected module client contract", async () => {
    const user = userEvent.setup();
    const requests: Array<{ method: string; path: string; body: Record<string, unknown> | null }> = [];
    const vehicles: Vehicle[] = [];

    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(typeof input === "string" ? input : input instanceof URL ? input : input.url, "http://localhost");
      const method = (init?.method || "GET").toUpperCase();
      const headers = new Headers(init?.headers);
      expect(headers.get("X-Monura-Context")).toBe("captured-a");
      if (method !== "GET") expect(headers.get("X-Monura-CSRF")).toBe("csrf-a");
      expect(init?.signal).toBeInstanceOf(AbortSignal);
      const body = typeof init?.body === "string" ? JSON.parse(init.body) as Record<string, unknown> : null;
      requests.push({ method, path: url.pathname, body });

      if (method === "GET" && url.pathname === "/api/vehicles") {
        return Response.json({ vehicles });
      }
      if (method === "GET" && url.pathname === "/api/vehicles/summary") {
        const entries = vehicles.map((vehicle) => ({
          vehicleId: vehicle.id,
          name: vehicle.name,
          totalCostRappen: vehicle.acquisitionCostRappen,
          trackedDistanceKm: 0,
          costPerKmRappen: null,
          serviceDue: false,
          tireWarningCount: 0,
          vignetteReminderCount: 0,
          leaseWarning: false,
          attentionCount: 0
        }));
        const summary: VehicleFleetSummary = {
          vehicleCount: vehicles.length,
          totalCostRappen: entries.reduce((sum, entry) => sum + entry.totalCostRappen, 0),
          totalTrackedDistanceKm: 0,
          costPerKmRappen: null,
          serviceDueCount: 0,
          tireWarningCount: 0,
          vignetteReminderCount: 0,
          leaseWarningCount: 0,
          attentionCount: 0,
          entries
        };
        return Response.json({ summary });
      }
      if (method === "POST" && url.pathname === "/api/vehicles" && body) {
        const vehicle: Vehicle = {
          id: 1,
          name: String(body.name),
          vehicleType: body.vehicle_type as Vehicle["vehicleType"],
          manufacturer: String(body.manufacturer || ""),
          model: String(body.model || ""),
          variant: String(body.variant || ""),
          modelYear: null,
          vin: "",
          registrationNumber: "",
          ownershipType: body.ownership_type as Vehicle["ownershipType"],
          acquisitionDate: null,
          acquisitionOdometerKm: null,
          acquisitionCostRappen: Math.round(Number(body.acquisition_cost) * 100),
          energyType: body.energy_type as Vehicle["energyType"],
          notes: "",
          createdAt: "2026-07-19T12:00:00Z",
          updatedAt: "2026-07-19T12:00:00Z"
        };
        vehicles.push(vehicle);
        return Response.json({ vehicle }, { status: 201 });
      }
      throw new Error(`Unexpected request: ${method} ${url.pathname}`);
    }));

    render(<VehiclesApp apiClient={createHouseholdApiClient({ contextRevision: "captured-a", csrfToken: "csrf-a" })} />);
    expect(await screen.findByText("No vehicles yet.")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Add vehicle" }));
    const editor = screen.getByRole("dialog", { name: "Add vehicle" });
    expect(within(editor).getByLabelText("Name")).toHaveFocus();
    await user.type(within(editor).getByLabelText("Name"), "Touring bike");
    await user.selectOptions(within(editor).getByLabelText("Vehicle type"), "bicycle");
    await user.selectOptions(within(editor).getByLabelText("Energy type"), "human");
    await user.click(within(editor).getByText("Acquisition details"));
    await user.type(within(editor).getByLabelText("Acquisition cost (CHF)"), "2499.95");
    await user.click(within(editor).getByRole("button", { name: "Add vehicle" }));

    expect(await screen.findByRole("heading", { name: "Touring bike" })).toBeInTheDocument();
    expect(screen.getAllByText(/CHF\s*2['’]499\.95/)).toHaveLength(2);
    await waitFor(() => expect(requests.map(({ method }) => method)).toEqual(["GET", "GET", "POST", "GET", "GET"]));
    expect(requests[2]?.body).toMatchObject({
      name: "Touring bike",
      vehicle_type: "bicycle",
      energy_type: "human",
      acquisition_cost: "2499.95"
    });
  });
});
