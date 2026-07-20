// @vitest-environment jsdom

import "@testing-library/jest-dom/vitest";

import React from "react";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { VehicleTiresPanel } from "@/components/modules/vehicles/vehicle-tires-panel";
import type { Vehicle, VehicleTireSet, VehicleTireSummary } from "@/lib/types";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const VEHICLE: Vehicle = {
  id: 7,
  name: "Test car",
  vehicleType: "car",
  manufacturer: "Volvo",
  model: "V60",
  variant: "",
  modelYear: 2024,
  vin: "",
  registrationNumber: "ZH 7",
  ownershipType: "owned",
  acquisitionDate: "2026-01-01",
  acquisitionOdometerKm: 1000,
  acquisitionCostRappen: 0,
  energyType: "petrol",
  notes: "",
  createdAt: "2026-01-01T00:00:00Z",
  updatedAt: "2026-01-01T00:00:00Z"
};

function tireSet(isMounted: boolean): VehicleTireSet {
  return {
    id: 11,
    vehicleId: VEHICLE.id,
    name: "Winter 2020",
    tireType: "winter",
    manufacturer: "Continental",
    model: "WinterContact",
    dimension: "225/45 R18",
    manufacturedOn: "2020-01-01",
    expectedDistanceKm: 50_000,
    purchaseCostRappen: 100_000,
    storageLocation: "Garage",
    notes: "",
    isMounted,
    mountedDistanceKm: 0,
    ageMonths: 78,
    distanceWarning: false,
    ageWarning: true,
    createdAt: "2026-07-19T00:00:00Z",
    updatedAt: "2026-07-19T00:00:00Z",
    mounts: isMounted ? [{
      id: 21,
      mountedOn: "2026-07-19",
      mountedOdometerKm: 70_000,
      removedOn: null,
      removedOdometerKm: null,
      distanceKm: 0
    }] : []
  };
}

describe("Vehicle tire management UI", () => {
  it("adds a set and records a mounting interval", async () => {
    const user = userEvent.setup();
    const onCostsChanged = vi.fn();
    const requests: Array<{ path: string; body: Record<string, unknown> | null }> = [];
    let tires: VehicleTireSummary = { vehicleId: VEHICLE.id, totalCostRappen: 0, sets: [] };

    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(typeof input === "string" ? input : input instanceof URL ? input : input.url, "http://localhost");
      const method = (init?.method || "GET").toUpperCase();
      const body = typeof init?.body === "string" ? JSON.parse(init.body) as Record<string, unknown> : null;
      requests.push({ path: `${method} ${url.pathname}`, body });

      if (method === "GET" && url.pathname.endsWith("/tires")) return Response.json({ tires });
      if (method === "POST" && url.pathname.endsWith("/tires")) {
        tires = { vehicleId: VEHICLE.id, totalCostRappen: 100_000, sets: [tireSet(false)] };
        return Response.json({ tires }, { status: 201 });
      }
      if (method === "PUT" && url.pathname.endsWith("/tires/11")) {
        tires = { ...tires, sets: [{ ...tireSet(false), storageLocation: String(body?.storage_location || "") }] };
        return Response.json({ tires });
      }
      if (method === "POST" && url.pathname.endsWith("/tires/11/mount")) {
        tires = { ...tires, sets: [tireSet(true)] };
        return Response.json({ tires });
      }
      if (method === "POST" && url.pathname.endsWith("/tires/11/remove")) {
        tires = { ...tires, sets: [{
          ...tireSet(false),
          mountedDistanceKm: 120,
          mounts: [{
            id: 21,
            mountedOn: "2026-07-19",
            mountedOdometerKm: 70_000,
            removedOn: "2026-07-20",
            removedOdometerKm: 70_120,
            distanceKm: 120
          }]
        }] };
        return Response.json({ tires });
      }
      throw new Error(`Unexpected request: ${method} ${url.pathname}`);
    }));

    render(<VehicleTiresPanel vehicle={VEHICLE} onCostsChanged={onCostsChanged} />);
    const region = await screen.findByRole("region", { name: "Tire management" });
    expect(await within(region).findByText("No tire sets yet.")).toBeInTheDocument();

    await user.type(within(region).getByLabelText("Name"), "Winter 2020");
    await user.type(within(region).getByLabelText("Manufacturer"), "Continental");
    await user.type(within(region).getByLabelText("Purchase cost (CHF)"), "1000");
    await user.click(within(region).getByRole("button", { name: "Add tire set" }));

    expect(await within(region).findByText(/Winter 2020 · winter/)).toBeInTheDocument();
    expect(onCostsChanged).toHaveBeenCalledTimes(1);

    await user.click(within(region).getByRole("button", { name: "Edit" }));
    const storage = within(region).getByLabelText("Storage location");
    await user.clear(storage);
    await user.type(storage, "Cellar");
    await user.click(within(region).getByRole("button", { name: "Save tire set" }));
    expect(await within(region).findByText(/Cellar/)).toBeInTheDocument();

    const odometer = within(region).getByLabelText("Odometer reading (km)");
    await user.type(odometer, "70000");
    await user.click(within(region).getByRole("button", { name: "Mount" }));
    expect(await within(region).findByRole("button", { name: "Remove" })).toBeEnabled();

    await user.clear(odometer);
    await user.type(odometer, "70120");
    await user.click(within(region).getByRole("button", { name: "Remove" }));
    await waitFor(() => expect(within(region).getByText(/120 km/)).toBeInTheDocument());

    expect(requests.map(({ path }) => path)).toEqual([
      "GET /api/vehicles/7/tires",
      "POST /api/vehicles/7/tires",
      "PUT /api/vehicles/7/tires/11",
      "POST /api/vehicles/7/tires/11/mount",
      "POST /api/vehicles/7/tires/11/remove"
    ]);
    expect(requests[1]?.body).toMatchObject({ name: "Winter 2020", manufacturer: "Continental", purchase_cost: "1000" });
    expect(requests[2]?.body).toMatchObject({ storage_location: "Cellar" });
    expect(requests[3]?.body).toMatchObject({ odometer_km: "70000" });
    expect(requests[4]?.body).toMatchObject({ odometer_km: "70120" });
    expect(onCostsChanged).toHaveBeenCalledTimes(2);
  });
});
