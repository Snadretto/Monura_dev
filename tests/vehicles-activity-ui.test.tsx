// @vitest-environment jsdom

import "@testing-library/jest-dom/vitest";

import React from "react";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { VehicleActivityPanel } from "@/components/modules/vehicles/vehicle-activity-panel";
import type { Vehicle, VehicleEnergySummary, VehicleMileageAnalysis, VehicleMileageSummary } from "@/lib/types";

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

function mileageAnalysis(mileage: VehicleMileageSummary): VehicleMileageAnalysis {
  return {
    vehicleId: mileage.vehicleId,
    ownershipStartOn: mileage.ownershipStartOn,
    emptyReason: null,
    from: mileage.entries.at(-1)?.occurredOn || null,
    to: mileage.entries[0]?.occurredOn || null,
    distanceKm: mileage.trackedDistanceKm,
    entryCount: mileage.entries.length,
    recordedDays: mileage.entries.length,
    calendarDays: mileage.entries.length ? 1 : 0,
    averageKmPerDay: mileage.entries.length ? mileage.trackedDistanceKm : null,
    averageKmPerMonth: mileage.entries.length ? mileage.trackedDistanceKm * 30.4375 : null,
    daily: mileage.entries.map((entry) => ({ date: entry.occurredOn, distanceKm: entry.deltaKm }))
  };
}

function mockBaselineHistories(mileage: VehicleMileageSummary) {
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), "http://localhost");
    if (init?.method && init.method !== "GET") throw new Error("This test must not write history.");
    const endpoint = url.pathname.split("/").at(-1)!;
    if (endpoint === "mileage") return Response.json({ mileage });
    if (endpoint === "analysis") {
      const beforeOwnership = (url.searchParams.get("to") || "9999") < mileage.ownershipStartOn!;
      return Response.json({ analysis: {
        ...mileageAnalysis(mileage),
        from: beforeOwnership ? null : "2026-01-01",
        to: beforeOwnership ? null : "2026-01-31",
        emptyReason: beforeOwnership ? "before_ownership" : null,
        calendarDays: beforeOwnership ? 0 : 31,
        averageKmPerDay: beforeOwnership ? null : 100 / 31,
        averageKmPerMonth: beforeOwnership ? null : (100 / 31) * 30.4375
      } });
    }
    const responses: Record<string, unknown> = {
      energy: { energy: { vehicleId: 7, totalCostRappen: 0, latestConsumptionPer100Km: null, entries: [] } },
      costs: { costs: { vehicleId: 7, acquisitionCostRappen: 0, energyCostRappen: 0, eventCostRappen: 0, tireCostRappen: 0, vignetteCostRappen: 0, totalCostRappen: 0, trackedDistanceKm: 0, costPerKmRappen: null } },
      events: { events: { vehicleId: 7, totalCostRappen: 0, entries: [] } },
      tires: { tires: { vehicleId: 7, totalCostRappen: 0, sets: [] } },
      documents: { documents: { vehicleId: 7, documents: [], vignetteCostRappen: 0, vignettes: [] } },
      "ocr-drafts": { ocr: { vehicleId: 7, adapterConfigured: false, drafts: [] } },
      technical: { technical: { vehicleId: 7, typeApprovalNumber: "", powerKw: null, displacementCc: null, curbWeightKg: null, grossWeightKg: null, payloadKg: null, towingCapacityKg: null, seats: null, notes: "", attributes: [], createdAt: null, updatedAt: null } },
      lease: { lease: null }
    };
    if (endpoint in responses) return Response.json(responses[endpoint]);
    throw new Error(`Unexpected request: ${url.pathname}`);
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

function baselineMileage(initialOdometer: VehicleMileageSummary["initialOdometer"]): VehicleMileageSummary {
  return {
    vehicleId: 7, ownershipStartOn: initialOdometer.occurredOn, initialOdometer,
    mode: null, currentOdometerKm: initialOdometer.odometerKm,
    trackedDistanceKm: 0, latestEntryOn: null, entries: []
  };
}

describe("Vehicles activity UI", () => {
  it.each(["acquisition", "lease"] as const)("enables energy entry directly from the %s baseline", async (source) => {
    const fetchMock = mockBaselineHistories(baselineMileage({ source, occurredOn: "2026-01-01", odometerKm: 1000 }));
    render(<VehicleActivityPanel vehicle={{ ...VEHICLE, ownershipType: source === "lease" ? "leased" : "owned" }} onClose={vi.fn()} />);
    const mileageRegion = await screen.findByRole("region", { name: "Mileage history" });
    expect(within(mileageRegion).getByText(source === "lease" ? /From lease contract/ : /From acquisition details/)).toBeInTheDocument();
    expect(within(mileageRegion).queryByRole("button", { name: "Save initial odometer" })).not.toBeInTheDocument();
    expect(within(screen.getByRole("region", { name: "Energy history" })).getByRole("button", { name: "Add energy entry" })).toBeInTheDocument();
    expect(fetchMock.mock.calls.every(([, init]) => !init?.method || init.method === "GET")).toBe(true);
  });

  it.each([
    { occurredOn: "2026-01-01", odometerKm: null },
    { occurredOn: null, odometerKm: 1000 },
    { occurredOn: null, odometerKm: null }
  ])("prefills only known initial values: %j", async (initial) => {
    mockBaselineHistories(baselineMileage({ source: "acquisition", ...initial }));
    render(<VehicleActivityPanel vehicle={{ ...VEHICLE, acquisitionDate: initial.occurredOn, acquisitionOdometerKm: initial.odometerKm }} onClose={vi.fn()} />);
    const mileageRegion = await screen.findByRole("region", { name: "Mileage history" });
    expect(within(mileageRegion).getByLabelText("Date")).toHaveValue(initial.occurredOn || "");
    expect(within(mileageRegion).getByLabelText("Odometer reading (km)")).toHaveValue(initial.odometerKm);
    expect(screen.getByText("Initial odometer required.")).toBeInTheDocument();
  });

  it("shows the effective dates and an explicit empty state for a pre-ownership period", async () => {
    const user = userEvent.setup();
    const fetchMock = mockBaselineHistories(baselineMileage({ source: "acquisition", occurredOn: "2026-01-01", odometerKm: 1000 }));
    render(<VehicleActivityPanel vehicle={VEHICLE} onClose={vi.fn()} />);
    expect(await screen.findByText(/Effective period: 2026-01-01 – 2026-01-31 · 31 calendar days/)).toBeInTheDocument();
    await user.type(screen.getByLabelText("From"), "2020-01-01");
    await user.type(screen.getByLabelText("To"), "2025-12-31");
    await user.click(screen.getByRole("button", { name: "Analyze period" }));
    expect(await screen.findByText("No mileage period: the selected dates are before ownership/lease start (2026-01-01).")).toBeInTheDocument();
    expect(screen.queryByText(/Effective period:/)).not.toBeInTheDocument();
    expect(fetchMock.mock.calls.some(([input]) => String(input).includes("from=2020-01-01&to=2025-12-31"))).toBe(true);
  });

  it("records mileage and a fuel stop through separate protected histories", async () => {
    const user = userEvent.setup();
    const requests: Array<{ method: string; path: string; body: Record<string, unknown> | null }> = [];
    let mileage: VehicleMileageSummary = {
      vehicleId: 7,
      ownershipStartOn: "2026-01-01",
      initialOdometer: { source: "acquisition", occurredOn: "2026-01-01", odometerKm: null },
      mode: null,
      currentOdometerKm: null,
      trackedDistanceKm: 0,
      latestEntryOn: null,
      entries: []
    };
    let energy: VehicleEnergySummary = {
      vehicleId: 7,
      totalCostRappen: 0,
      latestConsumptionPer100Km: null,
      entries: []
    };

    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(typeof input === "string" ? input : input instanceof URL ? input : input.url, "http://localhost");
      const method = (init?.method || "GET").toUpperCase();
      const body = typeof init?.body === "string" ? JSON.parse(init.body) as Record<string, unknown> : null;
      requests.push({ method, path: url.pathname, body });

      if (method === "GET" && url.pathname.endsWith("/mileage")) return Response.json({ mileage });
      if (method === "GET" && url.pathname.endsWith("/mileage/analysis")) return Response.json({ analysis: mileageAnalysis(mileage) });
      if (method === "GET" && url.pathname.endsWith("/energy")) return Response.json({ energy });
      if (method === "GET" && url.pathname.endsWith("/costs")) return Response.json({ costs: { vehicleId: 7, acquisitionCostRappen: 0, energyCostRappen: energy.totalCostRappen, eventCostRappen: 0, tireCostRappen: 0, vignetteCostRappen: 0, totalCostRappen: energy.totalCostRappen, trackedDistanceKm: mileage.trackedDistanceKm, costPerKmRappen: mileage.trackedDistanceKm ? Math.round(energy.totalCostRappen / mileage.trackedDistanceKm) : null } });
      if (method === "GET" && url.pathname.endsWith("/events")) return Response.json({ events: { vehicleId: 7, totalCostRappen: 0, entries: [] } });
      if (method === "GET" && url.pathname.endsWith("/tires")) return Response.json({ tires: { vehicleId: 7, totalCostRappen: 0, sets: [] } });
      if (method === "GET" && url.pathname.endsWith("/documents")) return Response.json({ documents: { vehicleId: 7, documents: [], vignetteCostRappen: 0, vignettes: [] } });
      if (method === "GET" && url.pathname.endsWith("/ocr-drafts")) return Response.json({ ocr: { vehicleId: 7, adapterConfigured: false, drafts: [] } });
      if (method === "GET" && url.pathname.endsWith("/technical")) return Response.json({ technical: { vehicleId: 7, typeApprovalNumber: "", powerKw: null, displacementCc: null, curbWeightKg: null, grossWeightKg: null, payloadKg: null, towingCapacityKg: null, seats: null, notes: "", attributes: [], createdAt: null, updatedAt: null } });
      if (method === "POST" && url.pathname.endsWith("/mileage") && body) {
        mileage = {
          vehicleId: 7,
          ownershipStartOn: "2026-01-01",
          initialOdometer: { source: "manual", occurredOn: String(body.occurred_on), odometerKm: 1125 },
          mode: "odometer",
          currentOdometerKm: 1125,
          trackedDistanceKm: 125,
          latestEntryOn: String(body.occurred_on),
          entries: [{
            id: 1,
            vehicleId: 7,
            source: "manual",
            occurredOn: String(body.occurred_on),
            entryType: "odometer",
            odometerKm: 1125,
            distanceKm: null,
            deltaKm: 125,
            cumulativeDistanceKm: 125,
            notes: "",
            createdAt: "2026-07-19T12:00:00Z",
            updatedAt: "2026-07-19T12:00:00Z"
          }]
        };
        return Response.json({ mileage }, { status: 201 });
      }
      if (method === "POST" && url.pathname.endsWith("/energy") && body) {
        mileage = {
          ...mileage,
          currentOdometerKm: 1200,
          trackedDistanceKm: 200,
          latestEntryOn: String(body.occurred_on),
          entries: [{
            id: 2,
            vehicleId: 7,
            source: "energy",
            occurredOn: String(body.occurred_on),
            entryType: "odometer",
            odometerKm: 1200,
            distanceKm: null,
            deltaKm: 75,
            cumulativeDistanceKm: 200,
            notes: "",
            createdAt: "2026-07-19T13:00:00Z",
            updatedAt: "2026-07-19T13:00:00Z"
          }, ...mileage.entries]
        };
        energy = {
          vehicleId: 7,
          totalCostRappen: 7650,
          latestConsumptionPer100Km: null,
          entries: [{
            id: 2,
            vehicleId: 7,
            occurredOn: String(body.occurred_on),
            odometerKm: 1200,
            energyType: "petrol",
            quantity: 45,
            unit: "l",
            totalCostRappen: 7650,
            unitPriceRappen: 170,
            isFull: true,
            consumptionPer100Km: null,
            notes: "",
            createdAt: "2026-07-19T12:00:00Z",
            updatedAt: "2026-07-19T12:00:00Z"
          }]
        };
        return Response.json({ energy }, { status: 201 });
      }
      if (method === "PUT" && url.pathname.endsWith("/energy/2") && body) {
        energy = {
          ...energy,
          totalCostRappen: 8000,
          entries: energy.entries.map((entry) => ({ ...entry, totalCostRappen: 8000 }))
        };
        return Response.json({ energy });
      }
      throw new Error(`Unexpected request: ${method} ${url.pathname}`);
    }));

    render(<VehicleActivityPanel vehicle={{ ...VEHICLE, acquisitionOdometerKm: null }} onClose={vi.fn()} />);
    expect(await screen.findByText("No mileage entries yet.")).toBeInTheDocument();

    const mileageRegion = screen.getByRole("region", { name: "Mileage history" });
    await user.type(within(mileageRegion).getByLabelText("Odometer reading (km)"), "1125");
    await user.click(within(mileageRegion).getByRole("button", { name: "Save initial odometer" }));
    await waitFor(() => {
      expect(within(mileageRegion).getAllByText(/^1['’]125 km$/)).toHaveLength(2);
    });

    const energyRegion = screen.getByRole("region", { name: "Energy history" });
    await user.type(within(energyRegion).getByLabelText("Odometer reading (km)"), "1200");
    await user.type(within(energyRegion).getByLabelText("Quantity (l)"), "45");
    await user.type(within(energyRegion).getByLabelText("Total cost (CHF)"), "76.50");
    await user.click(within(energyRegion).getByLabelText("Full tank / full charge"));
    await user.click(within(energyRegion).getByRole("button", { name: "Add energy entry" }));
    expect(await within(energyRegion).findByText(/45 l/)).toBeInTheDocument();
    await waitFor(() => expect(within(mileageRegion).getAllByText(/1['’]200 km/)).toHaveLength(2));

    await user.click(within(energyRegion).getByRole("button", { name: "Edit" }));
    const editEnergyForm = within(energyRegion).getByRole("heading", { name: "Edit fuel or charge" }).closest("form")!;
    const editCost = within(editEnergyForm).getByLabelText("Total cost (CHF)");
    await user.clear(editCost);
    await user.type(editCost, "80");
    await user.click(within(energyRegion).getByRole("button", { name: "Save energy entry" }));
    expect(await screen.findByText("Energy entry updated.")).toBeInTheDocument();

    const postRequests = requests.filter(({ method }) => method === "POST");
    expect(postRequests[0]?.body).toEqual({
      occurred_on: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
      entry_type: "odometer",
      odometer_km: "1125",
      notes: ""
    });
    expect(postRequests[1]?.body).toMatchObject({ energy_type: "petrol", quantity: "45", unit: "l", total_cost: "76.5", is_full: true });
    expect(requests.find(({ method, path }) => method === "PUT" && path === "/api/vehicles/7/energy/2")?.body)
      .toMatchObject({ total_cost: "80" });
    expect(requests.some(({ method, path }) => method === "GET" && path === "/api/vehicles/7/mileage/analysis")).toBe(true);
  });

  it("sends only the value that belongs to the selected mileage mode", async () => {
    const user = userEvent.setup();
    let postedBody: Record<string, unknown> | null = null;
    const emptyMileage: VehicleMileageSummary = {
      vehicleId: VEHICLE.id,
      ownershipStartOn: "2026-01-01",
      initialOdometer: { source: "acquisition", occurredOn: "2026-01-01", odometerKm: null },
      mode: null,
      currentOdometerKm: null,
      trackedDistanceKm: 0,
      latestEntryOn: null,
      entries: []
    };
    const emptyEnergy: VehicleEnergySummary = {
      vehicleId: VEHICLE.id,
      totalCostRappen: 0,
      latestConsumptionPer100Km: null,
      entries: []
    };

    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(typeof input === "string" ? input : input instanceof URL ? input : input.url, "http://localhost");
      const method = (init?.method || "GET").toUpperCase();
      if (method === "GET" && url.pathname.endsWith("/mileage")) return Response.json({ mileage: emptyMileage });
      if (method === "GET" && url.pathname.endsWith("/mileage/analysis")) return Response.json({ analysis: mileageAnalysis(emptyMileage) });
      if (method === "GET" && url.pathname.endsWith("/energy")) return Response.json({ energy: emptyEnergy });
      if (method === "GET" && url.pathname.endsWith("/costs")) return Response.json({ costs: { vehicleId: 7, acquisitionCostRappen: 0, energyCostRappen: 0, eventCostRappen: 0, tireCostRappen: 0, vignetteCostRappen: 0, totalCostRappen: 0, trackedDistanceKm: 0, costPerKmRappen: null } });
      if (method === "GET" && url.pathname.endsWith("/events")) return Response.json({ events: { vehicleId: 7, totalCostRappen: 0, entries: [] } });
      if (method === "GET" && url.pathname.endsWith("/tires")) return Response.json({ tires: { vehicleId: 7, totalCostRappen: 0, sets: [] } });
      if (method === "GET" && url.pathname.endsWith("/documents")) return Response.json({ documents: { vehicleId: 7, documents: [], vignetteCostRappen: 0, vignettes: [] } });
      if (method === "GET" && url.pathname.endsWith("/ocr-drafts")) return Response.json({ ocr: { vehicleId: 7, adapterConfigured: false, drafts: [] } });
      if (method === "GET" && url.pathname.endsWith("/technical")) return Response.json({ technical: { vehicleId: 7, typeApprovalNumber: "", powerKw: null, displacementCc: null, curbWeightKg: null, grossWeightKg: null, payloadKg: null, towingCapacityKg: null, seats: null, notes: "", attributes: [], createdAt: null, updatedAt: null } });
      if (method === "POST" && url.pathname.endsWith("/mileage")) {
        postedBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
        return Response.json({
          mileage: {
            ...emptyMileage,
            mode: "distance",
            trackedDistanceKm: 12.5,
            latestEntryOn: String(postedBody.occurred_on),
            entries: []
          }
        }, { status: 201 });
      }
      throw new Error(`Unexpected request: ${method} ${url.pathname}`);
    }));

    render(<VehicleActivityPanel vehicle={{ ...VEHICLE, energyType: "human", acquisitionOdometerKm: null }} onClose={vi.fn()} />);
    const mileageRegion = await screen.findByRole("region", { name: "Mileage history" });
    const mode = within(mileageRegion).getByLabelText("Tracking mode");
    await user.selectOptions(mode, "odometer");
    await user.type(within(mileageRegion).getByLabelText("Odometer reading (km)"), "1200");
    await user.selectOptions(mode, "distance");
    await user.type(within(mileageRegion).getByLabelText("Driven distance (km)"), "12.5");
    await user.click(within(mileageRegion).getByRole("button", { name: "Add mileage" }));

    await waitFor(() => expect(postedBody).not.toBeNull());
    expect(postedBody).toMatchObject({ entry_type: "distance", distance_km: "12.5" });
    expect(postedBody).not.toHaveProperty("odometer_km");
  });
});
