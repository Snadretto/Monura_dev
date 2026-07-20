// @vitest-environment jsdom

import "@testing-library/jest-dom/vitest";

import React from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { VehicleLeasePanel } from "@/components/modules/vehicles/vehicle-lease-panel";
import type { Vehicle, VehicleLeaseSummary } from "@/lib/types";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const VEHICLE: Vehicle = {
  id: 8, name: "Lease car", vehicleType: "car", manufacturer: "Volvo", model: "EX30", variant: "",
  modelYear: 2026, vin: "", registrationNumber: "ZH 8", ownershipType: "leased",
  acquisitionDate: "2026-07-01", acquisitionOdometerKm: 70_000, acquisitionCostRappen: 0,
  energyType: "electric", notes: "", createdAt: "2026-07-01T00:00:00Z", updatedAt: "2026-07-01T00:00:00Z"
};

describe("Vehicle leasing UI", () => {
  it("records a contract and presents the allowance forecast", async () => {
    const user = userEvent.setup();
    const onCostsChanged = vi.fn();
    let savedBody: Record<string, unknown> | null = null;
    const lease: VehicleLeaseSummary = {
      id: 1, vehicleId: 8, contractStart: "2026-07-01", contractEnd: "2027-06-30",
      rateRappen: 50_000, paymentInterval: "monthly", distanceLimitType: "total", distanceLimitKm: 12_000,
      startOdometerKm: 70_000, documentId: 31, documentTitle: "Lease agreement", notes: "",
      currentOdometerKm: 70_500, distanceDrivenKm: 500, includedDistanceKm: 12_000,
      remainingDistanceKm: 11_500, remainingContractMonths: 12, availableDistancePerMonthKm: 958.333,
      projectedTotalDistanceKm: 9500, projectedExcessDistanceKm: 0, accruedCostRappen: 50_000,
      totalContractCostRappen: 600_000, paymentCount: 1, totalPaymentCount: 12, warning: false,
      createdAt: "2026-07-20T00:00:00Z", updatedAt: "2026-07-20T00:00:00Z"
    };

    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(typeof input === "string" ? input : input instanceof URL ? input : input.url, "http://localhost");
      const method = (init?.method || "GET").toUpperCase();
      if (method === "GET" && url.pathname.endsWith("/lease")) return Response.json({ lease: null });
      if (method === "GET" && url.pathname.endsWith("/documents")) return Response.json({ documents: {
        vehicleId: 8, vignetteCostRappen: 0, vignettes: [], documents: [{
          id: 31, vehicleId: 8, documentType: "contract", title: "Lease agreement", fileName: "lease.pdf",
          mimeType: "application/pdf", sizeBytes: 42, sha256: "a".repeat(64), notes: "",
          createdAt: "2026-07-01T00:00:00Z", updatedAt: "2026-07-01T00:00:00Z"
        }]
      } });
      if (method === "PUT" && url.pathname.endsWith("/lease")) {
        savedBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
        return Response.json({ lease });
      }
      throw new Error(`Unexpected request: ${method} ${url.pathname}`);
    }));

    render(<VehicleLeasePanel vehicle={VEHICLE} onCostsChanged={onCostsChanged} />);
    const region = await screen.findByRole("region", { name: "Leasing" });
    expect(await within(region).findByText("No lease contract recorded.")).toBeInTheDocument();
    fireEvent.change(within(region).getByLabelText("Contract end"), { target: { value: "2027-06-30" } });
    await user.type(within(region).getByLabelText("Rate (CHF)"), "500");
    await user.type(within(region).getByLabelText("Total allowance (km)"), "12000");
    await user.selectOptions(within(region).getByLabelText("Contract document"), "31");
    await user.click(within(region).getByRole("button", { name: "Add lease contract" }));

    expect(await within(region).findByText("Driven since lease start")).toBeInTheDocument();
    expect(within(region).getAllByText(/Lease agreement/)).toHaveLength(2);
    expect(savedBody).toMatchObject({
      contract_start: "2026-07-01", contract_end: "2027-06-30", rate: "500",
      payment_interval: "monthly", distance_limit_type: "total", distance_limit_km: "12000",
      start_odometer_km: "70000", document_id: "31"
    });
    await waitFor(() => expect(onCostsChanged).toHaveBeenCalledTimes(1));
  });
});
