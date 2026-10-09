// @vitest-environment jsdom

import "@testing-library/jest-dom/vitest";

import React from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { VehicleDocumentsPanel } from "@/components/modules/vehicles/vehicle-documents-panel";
import { createHouseholdApiClient } from "@/lib/client/api-client";
import { VehicleApiProvider } from "@/components/modules/vehicles/vehicle-api";
import type { Vehicle, VehicleDocumentsSummary } from "@/lib/types";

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

describe("Vehicle documents and vignettes UI", () => {
  it("uploads a protected document and links it to a vignette", async () => {
    const user = userEvent.setup();
    const onCostsChanged = vi.fn();
    const requests: Array<{ method: string; path: string; body: FormData | Record<string, unknown> | null }> = [];
    let summary: VehicleDocumentsSummary = {
      vehicleId: VEHICLE.id,
      documents: [],
      vignetteCostRappen: 0,
      vignettes: []
    };

    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(typeof input === "string" ? input : input instanceof URL ? input : input.url, "http://localhost");
      const method = (init?.method || "GET").toUpperCase();
      const headers = new Headers(init?.headers);
      expect(headers.get("X-Monura-Context")).toBe("captured-a");
      if (method !== "GET") expect(headers.get("X-Monura-CSRF")).toBe("csrf-a");
      expect(init?.signal).toBeInstanceOf(AbortSignal);
      const body = init?.body instanceof FormData
        ? init.body
        : typeof init?.body === "string" ? JSON.parse(init.body) as Record<string, unknown> : null;
      requests.push({ method, path: url.pathname, body });

      if (method === "GET" && url.pathname.endsWith("/documents")) return Response.json({ documents: summary });
      if (method === "POST" && url.pathname.endsWith("/documents")) {
        summary = {
          ...summary,
          documents: [{
            id: 31,
            vehicleId: VEHICLE.id,
            documentType: "vignette",
            title: "Swiss vignette receipt",
            fileName: "vignette.pdf",
            mimeType: "application/pdf",
            sizeBytes: 20,
            sha256: "a".repeat(64),
            notes: "",
            createdAt: "2026-07-19T00:00:00Z",
            updatedAt: "2026-07-19T00:00:00Z"
          }]
        };
        return Response.json({ documents: summary }, { status: 201 });
      }
      if (method === "PUT" && url.pathname.endsWith("/documents/31")) {
        const metadata = body as Record<string, unknown>;
        summary = { ...summary, documents: summary.documents.map((document) => ({ ...document, title: String(metadata.title), notes: String(metadata.notes || "") })) };
        return Response.json({ documents: summary });
      }
      if (method === "POST" && url.pathname.endsWith("/vignettes")) {
        summary = {
          ...summary,
          vignetteCostRappen: 4000,
          vignettes: [{
            id: 41,
            vehicleId: VEHICLE.id,
            country: "Switzerland",
            region: "",
            vignetteType: "Motorway vignette",
            registrationReference: "ZH 7",
            validFrom: "2026-01-01",
            validUntil: "2026-12-31",
            costRappen: 4000,
            remindOn: "2026-11-01",
            reminderDue: false,
            status: "valid",
            documentId: 31,
            documentTitle: "Swiss vignette receipt",
            notes: "",
            createdAt: "2026-07-19T00:00:00Z",
            updatedAt: "2026-07-19T00:00:00Z"
          }]
        };
        return Response.json({ documents: summary }, { status: 201 });
      }
      if (method === "PUT" && url.pathname.endsWith("/vignettes/41")) {
        const update = body as Record<string, unknown>;
        summary = { ...summary, vignettes: summary.vignettes.map((vignette) => ({ ...vignette, region: String(update.region || "") })) };
        return Response.json({ documents: summary });
      }
      throw new Error(`Unexpected request: ${method} ${url.pathname}`);
    }));

    render(<VehicleApiProvider value={createHouseholdApiClient({ contextRevision: "captured-a", csrfToken: "csrf-a" })}><VehicleDocumentsPanel vehicle={VEHICLE} onCostsChanged={onCostsChanged} /></VehicleApiProvider>);
    const region = await screen.findByRole("region", { name: "Documents and vignettes" });
    expect(await within(region).findByText("No vehicle documents yet.")).toBeInTheDocument();

    await user.selectOptions(within(region).getByLabelText("Document type"), "vignette");
    await user.type(within(region).getByLabelText("Title"), "Swiss vignette receipt");
    await user.upload(within(region).getByLabelText("File"), new File(["%PDF-1.7\ntest"], "vignette.pdf", { type: "application/pdf" }));
    fireEvent.submit(within(region).getByRole("button", { name: "Upload document" }).closest("form")!);

    expect(await within(region).findAllByText("Swiss vignette receipt")).toHaveLength(2);
    expect(within(region).getByRole("link", { name: "Download" })).toHaveAttribute("href", "/api/vehicles/7/documents/31/file");

    await user.click(within(region).getByRole("button", { name: "Edit" }));
    const metadataForm = within(region).getByRole("heading", { name: "Edit document metadata" }).closest("form")!;
    const metadataTitle = within(metadataForm).getByLabelText("Title");
    await user.clear(metadataTitle);
    await user.type(metadataTitle, "Swiss vignette receipt 2026");
    await user.click(within(metadataForm).getByRole("button", { name: "Save document" }));
    expect(await within(region).findByText("Document metadata updated.")).toBeInTheDocument();

    await user.type(within(region).getByLabelText("Country"), "Switzerland");
    await user.type(within(region).getByLabelText("Type"), "Motorway vignette");
    await user.type(within(region).getByLabelText("Registration / reference"), "ZH 7");
    await user.type(within(region).getByLabelText("Cost (CHF)"), "40");
    await user.selectOptions(within(region).getByLabelText("Linked document"), "31");
    await user.click(within(region).getByRole("button", { name: "Add vignette" }));

    const vignetteHeading = await within(region).findByText(/Switzerland · Motorway vignette/);
    await user.click(within(vignetteHeading.closest("article")!).getByRole("button", { name: "Edit" }));
    await user.type(within(region).getByLabelText("Region"), "Zurich");
    await user.click(within(region).getByRole("button", { name: "Save vignette" }));
    expect(await within(region).findByText(/Switzerland · Zurich · Motorway vignette/)).toBeInTheDocument();
    expect(onCostsChanged).toHaveBeenCalledTimes(2);
    await waitFor(() => expect(requests).toHaveLength(5));
    expect(requests[1]?.body).toBeInstanceOf(FormData);
    expect((requests[1]?.body as FormData).get("title")).toBe("Swiss vignette receipt");
    expect(requests[2]?.body).toMatchObject({ title: "Swiss vignette receipt 2026" });
    expect(requests[3]?.body).toMatchObject({ country: "Switzerland", cost: "40", document_id: "31" });
    expect(requests[4]?.body).toMatchObject({ region: "Zurich" });
  });
});
