// @vitest-environment jsdom

import "@testing-library/jest-dom/vitest";

import React from "react";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { VehicleOcrPanel } from "@/components/modules/vehicles/vehicle-ocr-panel";
import { createHouseholdApiClient } from "@/lib/client/api-client";
import { VehicleApiProvider } from "@/components/modules/vehicles/vehicle-api";
import type { Vehicle, VehicleDocument, VehicleOcrDraft, VehicleOcrSummary } from "@/lib/types";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const VEHICLE: Vehicle = {
  id: 7, name: "Test car", vehicleType: "car", manufacturer: "Volvo", model: "V60", variant: "",
  modelYear: 2024, vin: "", registrationNumber: "ZH 7", ownershipType: "owned",
  acquisitionDate: "2026-01-01", acquisitionOdometerKm: 1000, acquisitionCostRappen: 0,
  energyType: "petrol", notes: "", createdAt: "2026-01-01T00:00:00Z", updatedAt: "2026-01-01T00:00:00Z"
};

const DOCUMENT: VehicleDocument = {
  id: 31, vehicleId: 7, documentType: "invoice", title: "Garage invoice", fileName: "invoice.pdf",
  mimeType: "application/pdf", sizeBytes: 100, sha256: "a".repeat(64), notes: "",
  createdAt: "2026-07-20T00:00:00Z", updatedAt: "2026-07-20T00:00:00Z"
};

describe("Vehicle invoice OCR UI", () => {
  it("keeps recognized costs in a draft until the user explicitly confirms it", async () => {
    const user = userEvent.setup();
    const onConfirmed = vi.fn();
    const requests: Array<{ method: string; path: string }> = [];
    let summary: VehicleOcrSummary = { vehicleId: 7, adapterConfigured: false, drafts: [] };

    vi.stubGlobal("confirm", vi.fn(() => true));
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(typeof input === "string" ? input : input instanceof URL ? input : input.url, "http://localhost");
      const method = (init?.method || "GET").toUpperCase();
      const headers = new Headers(init?.headers);
      expect(headers.get("X-Monura-Context")).toBe("captured-a");
      if (method !== "GET") expect(headers.get("X-Monura-CSRF")).toBe("csrf-a");
      expect(init?.signal).toBeInstanceOf(AbortSignal);
      requests.push({ method, path: url.pathname });
      if (method === "GET" && url.pathname.endsWith("/documents")) return Response.json({ documents: { vehicleId: 7, documents: [DOCUMENT], vignetteCostRappen: 0, vignettes: [] } });
      if (method === "GET" && url.pathname.endsWith("/ocr-drafts")) return Response.json({ ocr: summary });
      if (method === "POST" && url.pathname.endsWith("/ocr-drafts")) {
        const draft: VehicleOcrDraft = {
          id: 41, vehicleId: 7, documentId: 31, documentTitle: "Garage invoice", targetEventType: "service",
          rawText: String(JSON.parse(String(init?.body)).raw_text), provider: "Muster Garage AG", occurredOn: "2026-07-15",
          odometerKm: 70_500, description: "OCR invoice review", totalCostRappen: 28_000, confidence: 0.5,
          status: "draft", confirmedEventId: null,
          items: [
            { id: 51, rawText: "Arbeit 200.00 CHF", description: "Arbeit", costRappen: 20_000, confidence: 0.5 },
            { id: 52, rawText: "Öl 80.00 CHF", description: "Öl", costRappen: 8_000, confidence: 0.5 }
          ],
          createdAt: "2026-07-20T00:00:00Z", updatedAt: "2026-07-20T00:00:00Z"
        };
        summary = { ...summary, drafts: [draft] };
        return Response.json({ ocr: summary }, { status: 201 });
      }
      if (method === "PUT" && url.pathname.endsWith("/ocr-drafts/41")) return Response.json({ ocr: summary });
      if (method === "POST" && url.pathname.endsWith("/ocr-drafts/41/confirm")) {
        summary = { ...summary, drafts: [{ ...summary.drafts[0]!, status: "confirmed", confirmedEventId: 61 }] };
        return Response.json({ ocr: summary });
      }
      throw new Error(`Unexpected request: ${method} ${url.pathname}`);
    }));

    render(<VehicleApiProvider value={createHouseholdApiClient({ contextRevision: "captured-a", csrfToken: "csrf-a" })}><VehicleOcrPanel vehicle={VEHICLE} onConfirmed={onConfirmed} /></VehicleApiProvider>);
    const region = await screen.findByRole("region", { name: "Invoice OCR review" });
    await user.selectOptions(within(region).getByLabelText("Protected document"), "31");
    await user.type(within(region).getByLabelText(/Recognized invoice text/), "Muster Garage AG\nDatum 15.07.2026\nArbeit 200.00 CHF\nÖl 80.00 CHF\nTotal 280.00 CHF");
    await user.click(within(region).getByRole("button", { name: "Create review draft" }));

    expect(await within(region).findByText("Review invoice: Garage invoice")).toBeInTheDocument();
    expect(onConfirmed).not.toHaveBeenCalled();
    expect(requests.some(({ path }) => path.endsWith("/confirm"))).toBe(false);

    await user.click(within(region).getByRole("button", { name: "Review and create event" }));
    await waitFor(() => expect(onConfirmed).toHaveBeenCalledTimes(1));
    expect(await within(region).findByText(/Confirmed as service event #61/)).toBeInTheDocument();
    expect(requests.slice(-2)).toEqual([
      { method: "PUT", path: "/api/vehicles/7/ocr-drafts/41" },
      { method: "POST", path: "/api/vehicles/7/ocr-drafts/41/confirm" }
    ]);
  });
});
