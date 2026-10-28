// @vitest-environment jsdom

import "@testing-library/jest-dom/vitest";

import React from "react";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { PantryApp } from "@/components/modules/pantry/pantry-app";
import { PantryPlanningExtension } from "@/components/modules/pantry/pantry-planning-extension";
import { PlanningApp } from "@/components/modules/planning/planning-app";
import { ModuleErrorBoundary } from "@/components/shell/module-error-boundary";
import { createHouseholdApiClient } from "@/lib/client/api-client";
import { quantityStep } from "@/lib/client/pantry-helpers";
import type { PantryItem, ShoppingList } from "@/lib/types";

type RecordedRequest = {
  method: string;
  path: string;
  body: unknown;
};

const TIMESTAMP = "2026-07-15T12:00:00Z";

const RESTOCK_ITEM: PantryItem = {
  id: 41,
  name: "Brown rice",
  category: "Pantry",
  standardItemId: null,
  storageZone: "Dry shelf",
  quantity: 0.5,
  unit: "kg",
  minimumQuantity: 1,
  bestBefore: "2027-01-01",
  notes: "",
  createdAt: TIMESTAMP,
  updatedAt: TIMESTAMP,
  expiryState: "fresh",
  daysUntilExpiry: 170,
  isLowStock: true,
  isTrackedCategory: true
};

const EXPIRING_ITEM: PantryItem = {
  id: 42,
  name: "Baby spinach",
  category: "Produce",
  standardItemId: null,
  storageZone: "Fridge drawer",
  quantity: 1,
  unit: "bag",
  minimumQuantity: 0,
  bestBefore: "2026-07-16",
  notes: "",
  createdAt: TIMESTAMP,
  updatedAt: TIMESTAMP,
  expiryState: "expiring",
  daysUntilExpiry: 1,
  isLowStock: false,
  isTrackedCategory: true
};

const PLANNING_LISTS: ShoppingList[] = [
  {
    id: 1,
    name: "Weekly run",
    notes: "Main shop",
    createdAt: TIMESTAMP,
    updatedAt: TIMESTAMP,
    totalItems: 0,
    checkedItems: 0,
    pendingItems: 0,
    items: []
  },
  {
    id: 2,
    name: "Backup list",
    notes: "Corner shop",
    createdAt: TIMESTAMP,
    updatedAt: TIMESTAMP,
    totalItems: 0,
    checkedItems: 0,
    pendingItems: 0,
    items: []
  }
];

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "Content-Type": "application/json" }
  });
}

async function requestBody(
  input: RequestInfo | URL,
  init: RequestInit | undefined
): Promise<unknown> {
  let rawBody = init?.body;
  if (rawBody === undefined && input instanceof Request) {
    const text = await input.clone().text();
    rawBody = text || null;
  }
  if (rawBody === undefined || rawBody === null) return null;
  if (typeof rawBody !== "string") {
    throw new Error("The strict extension fetch fake accepts JSON string bodies only.");
  }
  return JSON.parse(rawBody) as unknown;
}

async function recordRequest(
  requests: RecordedRequest[],
  input: RequestInfo | URL,
  init?: RequestInit
): Promise<RecordedRequest> {
  const rawUrl =
    typeof input === "string"
      ? input
      : input instanceof URL
        ? input.toString()
        : input.url;
  const request = {
    method: (init?.method || (input instanceof Request ? input.method : "GET")).toUpperCase(),
    path: new URL(rawUrl, "http://localhost").pathname,
    body: await requestBody(input, init)
  };
  requests.push(request);
  return request;
}

describe("Pantry-owned Planning extension", () => {
  it("binds every Pantry workspace read to the supplied household client", async () => {
    const paths: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = String(input); paths.push(path);
      expect(new Headers(init?.headers).get("X-Monura-Context")).toBe("synthetic-a-revision");
      if (path === "/api/items" || path === "/api/pantry-standard-items") return jsonResponse({ items: [] });
      if (path === "/api/zones") return jsonResponse({ zones: [] });
      if (path === "/api/overview") return jsonResponse({ stats: { totalItems: 0, expiredItems: 0, expiringSoon: 0,
        lowStockItems: 0, urgentItems: 0, storageZonesUsed: 0 }, categories: [], storageZones: [], alerts: [] });
      throw new Error(`Unexpected request: ${path}`);
    }));
    render(<PantryApp section="inventory" onSectionChange={() => undefined} openItemRequest={null}
      onOpenItemRequestHandled={() => undefined}
      apiClient={createHouseholdApiClient({ contextRevision: "synthetic-a-revision", csrfToken: "synthetic-csrf" })} />);
    expect(await screen.findByText(/Create your first storage zone\.|Your pantry is ready for its first item\./)).toBeInTheDocument();
    expect(paths.sort()).toEqual(["/api/items", "/api/overview", "/api/pantry-standard-items", "/api/zones"]);
  });

  it("loads Pantry guidance and restocks directly without any Shopping or Budget request", async () => {
    const requests: RecordedRequest[] = [];
    let pantryItems = [{ ...RESTOCK_ITEM }, { ...EXPIRING_ITEM }];
    const fetchMock = vi.fn(
      async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
        const request = await recordRequest(requests, input, init);
        expect(new Headers(init?.headers).get("X-Monura-Context")).toBe("synthetic-a-revision");
        if (request.method !== "GET") expect(new Headers(init?.headers).get("X-Monura-CSRF")).toBe("synthetic-csrf");

        if (request.path === "/api/items" && request.method === "GET") {
          return jsonResponse({ items: pantryItems.map((item) => ({ ...item })) });
        }

        if (request.path === "/api/items/41/adjust" && request.method === "POST") {
          expect(request.body).toEqual({ delta: quantityStep("kg"), expected_unit: "kg" });
          pantryItems = pantryItems.map((item) =>
            item.id === 41
              ? {
                  ...item,
                  quantity: item.quantity + quantityStep(item.unit),
                  updatedAt: "2026-07-15T12:01:00Z"
                }
              : item
          );
          return jsonResponse({ item: pantryItems.find((item) => item.id === 41) });
        }

        throw new Error(
          `Unexpected request in strict Pantry extension fake: ${request.method} ${request.path}`
        );
      }
    );
    vi.stubGlobal("fetch", fetchMock);
    const user = userEvent.setup();

    render(<PantryPlanningExtension apiClient={createHouseholdApiClient({ contextRevision: "synthetic-a-revision", csrfToken: "synthetic-csrf" })} />);

    expect(await screen.findByRole("heading", { name: "Reserve pressure" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Expiry timeline" })).toBeInTheDocument();
    expect(screen.getByText("Brown rice", { selector: "strong" })).toBeInTheDocument();
    expect(screen.getByText("Baby spinach", { selector: "strong" })).toBeInTheDocument();

    expect(quantityStep("kg")).toBe(0.25);
    await user.click(screen.getByRole("button", { name: "Restock +0.25 kg" }));

    await waitFor(() =>
      expect(screen.getByRole("status")).toHaveTextContent("Brown rice restocked by 0.25 kg.")
    );

    expect(requests).toEqual([
      { method: "GET", path: "/api/items", body: null },
      {
        method: "POST",
        path: "/api/items/41/adjust",
        body: { delta: 0.25, expected_unit: "kg" }
      },
      { method: "GET", path: "/api/items", body: null }
    ]);
    expect(
      requests.filter(
        ({ path }) => path.startsWith("/api/shopping") || path.startsWith("/api/budget")
      )
    ).toEqual([]);
    expect(requests.every(({ path }) => path === "/api/items" || path.startsWith("/api/items/"))).toBe(
      true
    );
  });

  it("keeps real Planning usable while its local Pantry error is retried and healed", async () => {
    const requests: RecordedRequest[] = [];
    let pantryAttempts = 0;
    const fetchMock = vi.fn(
      async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
        const request = await recordRequest(requests, input, init);
        expect(new Headers(init?.headers).get("X-Monura-Context")).toBe("synthetic-a-revision");
        if (request.method !== "GET") expect(new Headers(init?.headers).get("X-Monura-CSRF")).toBe("synthetic-csrf");

        if (request.path === "/api/shopping-lists" && request.method === "GET") {
          return jsonResponse({
            lists: PLANNING_LISTS.map((list) => ({ ...list, items: [...list.items] }))
          });
        }

        if (request.path === "/api/items" && request.method === "GET") {
          pantryAttempts += 1;
          if (pantryAttempts === 1) {
            return jsonResponse({ error: "Pantry temporarily unavailable." }, 500);
          }
          return jsonResponse({ items: [{ ...RESTOCK_ITEM }, { ...EXPIRING_ITEM }] });
        }

        throw new Error(
          `Unexpected request in strict isolation fake: ${request.method} ${request.path}`
        );
      }
    );
    vi.stubGlobal("fetch", fetchMock);
    const user = userEvent.setup();

    const apiClient = createHouseholdApiClient({ contextRevision: "synthetic-a-revision", csrfToken: "synthetic-csrf" });
    render(<PlanningApp apiClient={apiClient} extension={<PantryPlanningExtension apiClient={apiClient} />} />);

    expect(await screen.findByRole("button", { name: /Weekly run/ })).toBeInTheDocument();
    expect(await screen.findByText("Could not load Pantry guidance.")).toBeInTheDocument();
    expect(screen.getByText("Pantry temporarily unavailable.")).toBeInTheDocument();
    expect(screen.queryByText("Could not load Planning.")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /Backup list/ }));
    expect(screen.getByRole("heading", { name: "Backup list" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add item" })).toBeEnabled();
    expect(screen.getByText("Could not load Pantry guidance.")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Retry" }));

    expect(await screen.findByRole("heading", { name: "Reserve pressure" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Expiry timeline" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Backup list" })).toBeInTheDocument();
    expect(screen.queryByText("Could not load Pantry guidance.")).not.toBeInTheDocument();

    expect(requests.filter(({ path }) => path === "/api/items")).toHaveLength(2);
    expect(requests.filter(({ path }) => path === "/api/shopping-lists")).toHaveLength(1);
    expect(requests.every(({ method }) => method === "GET")).toBe(true);
    expect(requests.some(({ path }) => path.startsWith("/api/budget"))).toBe(false);
  });

  it("keeps Planning usable when the optional Pantry extension throws during render", async () => {
    const requests: RecordedRequest[] = [];
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
        const request = await recordRequest(requests, input, init);
        if (request.path === "/api/shopping-lists" && request.method === "GET") {
          return jsonResponse({ lists: [] });
        }
        throw new Error(
          `Unexpected request in render-isolation fake: ${request.method} ${request.path}`
        );
      })
    );

    function BrokenPantryExtension(): React.ReactNode {
      throw new Error("Pantry extension render failed.");
    }

    render(
      <PlanningApp
        extension={
          <ModuleErrorBoundary
            moduleLabel="Pantry guidance"
            resetKey="pantry-planning:test"
          >
            <BrokenPantryExtension />
          </ModuleErrorBoundary>
        }
      />
    );

    expect(await screen.findByText("No shopping lists yet.")).toBeInTheDocument();
    expect(screen.getByText("Pantry guidance could not be displayed.")).toBeInTheDocument();
    expect(screen.getByText("Pantry extension render failed.")).toBeInTheDocument();
    expect(screen.queryByText("Could not load Planning.")).not.toBeInTheDocument();
    expect(requests).toEqual([
      { method: "GET", path: "/api/shopping-lists", body: null }
    ]);
  });

  it("renders Planning without any Pantry placeholder when no extension is provided", async () => {
    const requests: RecordedRequest[] = [];
    const fetchMock = vi.fn(
      async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
        const request = await recordRequest(requests, input, init);
        if (request.path === "/api/shopping-lists" && request.method === "GET") {
          return jsonResponse({ lists: [] });
        }
        throw new Error(
          `Unexpected request in strict Planning-only fake: ${request.method} ${request.path}`
        );
      }
    );
    vi.stubGlobal("fetch", fetchMock);

    const { container } = render(<PlanningApp />);

    expect(await screen.findByText("No shopping lists yet.")).toBeInTheDocument();
    expect(container.querySelector('[data-extension="pantry-planning"]')).not.toBeInTheDocument();
    expect(screen.queryByText(/Pantry guidance/i)).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Reserve pressure" })).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Expiry timeline" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Restock/i })).not.toBeInTheDocument();
    expect(requests).toEqual([
      { method: "GET", path: "/api/shopping-lists", body: null }
    ]);
  });
});
