// @vitest-environment jsdom

import "@testing-library/jest-dom/vitest";

import { readFileSync } from "node:fs";
import path from "node:path";

import React, { useCallback, useState } from "react";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { PantryApp } from "@/components/modules/pantry/pantry-app";
import type { OverviewPayload, PantryItem, Zone } from "@/lib/types";

type RecordedRequest = {
  method: string;
  path: string;
  body: unknown;
  signal: AbortSignal | null;
};

type Deferred<Value> = {
  promise: Promise<Value>;
  resolve: (value: Value) => void;
};

const TIMESTAMP = "2026-07-15T12:00:00Z";

const ZONE: Zone = {
  id: 1,
  name: "Main shelf",
  floor: "Ground floor",
  room: "Kitchen",
  details: "",
  acceptanceMode: "universal",
  createdAt: TIMESTAMP,
  updatedAt: TIMESTAMP
};

const ITEM: PantryItem = {
  id: 11,
  name: "Rice",
  category: "Pantry",
  standardItemId: null,
  storageZone: ZONE.name,
  quantity: 1,
  unit: "pcs",
  minimumQuantity: 2,
  bestBefore: "2027-01-01",
  notes: "",
  createdAt: TIMESTAMP,
  updatedAt: TIMESTAMP,
  expiryState: "fresh",
  daysUntilExpiry: 170,
  isLowStock: true,
  isTrackedCategory: true
};

const OVERVIEW: OverviewPayload = {
  stats: {
    totalItems: 1,
    expiredItems: 0,
    expiringSoon: 0,
    lowStockItems: 1,
    urgentItems: 1,
    storageZonesUsed: 1
  },
  categories: [ITEM.category],
  storageZones: [ZONE.name],
  alerts: []
};

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function deferred<Value>(): Deferred<Value> {
  let resolve!: (value: Value) => void;
  const promise = new Promise<Value>((nextResolve) => {
    resolve = nextResolve;
  });
  return { promise, resolve };
}

function jsonResponse(payload: unknown): Response {
  return new Response(JSON.stringify(payload), {
    status: 200,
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
    throw new Error("The strict Pantry fetch fake accepts JSON string bodies only.");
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
    body: await requestBody(input, init),
    signal: init?.signal || null
  };
  requests.push(request);
  return request;
}

function pantryGetResponse(pathname: string): Response {
  switch (pathname) {
    case "/api/overview":
      return jsonResponse(OVERVIEW);
    case "/api/zones":
      return jsonResponse({ zones: [ZONE] });
    case "/api/pantry-standard-items":
      return jsonResponse({ items: [] });
    case "/api/items":
      return jsonResponse({ items: [ITEM] });
    default:
      throw new Error(`Unexpected Pantry GET: ${pathname}`);
  }
}

function createImmediatePantryFetch(requests: RecordedRequest[]) {
  return vi.fn(async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const request = await recordRequest(requests, input, init);
    if (request.method === "GET") return pantryGetResponse(request.path);
    throw new Error(`Unexpected request in strict Pantry fake: ${request.method} ${request.path}`);
  });
}

describe("Pantry UI lifecycle regressions", () => {
  it("acknowledges an editor token exactly once and does not replay it after a remount", async () => {
    const requests: RecordedRequest[] = [];
    const fetchMock = createImmediatePantryFetch(requests);
    vi.stubGlobal("fetch", fetchMock);
    const handled = vi.fn();
    const onSectionChange = vi.fn();

    function Harness({ mounted }: { mounted: boolean }) {
      const [pendingRequest, setPendingRequest] = useState<number | null>(73);
      const acknowledge = useCallback((token: number) => {
        handled(token);
        setPendingRequest((current) => (current === token ? null : current));
      }, []);

      return mounted ? (
        <PantryApp
          section="inventory"
          onSectionChange={onSectionChange}
          openItemRequest={pendingRequest}
          onOpenItemRequestHandled={acknowledge}
        />
      ) : null;
    }

    const { container, rerender } = render(<Harness mounted />);

    await waitFor(() => expect(handled).toHaveBeenCalledWith(73));
    expect(handled).toHaveBeenCalledTimes(1);
    // Acknowledgement and the dialog's passive effect may finish in separate renders.
    await waitFor(() => expect(container.querySelector(".editor-drawer")).toHaveAttribute("open"));

    rerender(<Harness mounted={false} />);
    expect(container.querySelector(".editor-drawer")).not.toBeInTheDocument();
    rerender(<Harness mounted />);

    await waitFor(() => expect(requests).toHaveLength(8));
    await waitFor(() => expect(screen.queryByText("Loading Pantry...")).not.toBeInTheDocument());
    expect(handled).toHaveBeenCalledTimes(1);
    expect(container.querySelector(".editor-drawer")).not.toHaveAttribute("open");
    expect(requests.every(({ method }) => method === "GET")).toBe(true);
  });

  it("uses one lifecycle signal for a mutation and its refresh, then aborts every request on unmount", async () => {
    const requests: RecordedRequest[] = [];
    const refreshes: Array<{ path: string; response: Deferred<Response> }> = [];
    let mutationStarted = false;
    const fetchMock = vi.fn(
      async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
        const request = await recordRequest(requests, input, init);

        if (request.path === "/api/items/11/adjust" && request.method === "POST") {
          mutationStarted = true;
          expect(request.body).toEqual({ delta: 1, expected_unit: "pcs" });
          return jsonResponse({ item: { ...ITEM, quantity: 2, isLowStock: false } });
        }

        if (request.method === "GET" && !mutationStarted) {
          return pantryGetResponse(request.path);
        }

        if (request.method === "GET" && mutationStarted) {
          const response = deferred<Response>();
          refreshes.push({ path: request.path, response });
          return response.promise;
        }

        throw new Error(
          `Unexpected request in strict Pantry lifecycle fake: ${request.method} ${request.path}`
        );
      }
    );
    vi.stubGlobal("fetch", fetchMock);
    const user = userEvent.setup();

    const { unmount } = render(
      <PantryApp
        section="inventory"
        onSectionChange={vi.fn()}
        openItemRequest={null}
        onOpenItemRequestHandled={vi.fn()}
      />
    );

    const restockButton = await screen.findByRole("button", { name: "Restock 1" });
    expect(restockButton).toBeInTheDocument();
    await user.click(restockButton);
    await waitFor(() => expect(refreshes).toHaveLength(4));

    const mutationRequest = requests.find(
      ({ method, path: pathname }) => method === "POST" && pathname === "/api/items/11/adjust"
    );
    const refreshRequests = requests.slice(-4);
    expect(mutationRequest?.signal).toBeInstanceOf(AbortSignal);
    expect(refreshRequests.map(({ path: pathname }) => pathname).sort()).toEqual(
      ["/api/items", "/api/overview", "/api/pantry-standard-items", "/api/zones"].sort()
    );
    expect(refreshRequests.every(({ signal }) => signal === mutationRequest?.signal)).toBe(true);
    expect(mutationRequest?.signal?.aborted).toBe(false);

    unmount();

    expect(mutationRequest?.signal?.aborted).toBe(true);
    expect(refreshRequests.every(({ signal }) => signal?.aborted)).toBe(true);

    for (const refresh of refreshes) {
      refresh.response.resolve(pantryGetResponse(refresh.path));
    }
    await Promise.resolve();
    await Promise.resolve();
    expect(requests).toHaveLength(9);
  });

  it("keeps the mobile drawer scrollable, viewport-bounded, and safe-area aware", () => {
    const css = readFileSync(path.join(process.cwd(), "app", "globals.css"), "utf8");

    expect(css).toContain("max-height: 100vh;");
    expect(css).toContain("max-height: 100dvh;");
    expect(css).toContain("overflow-y: auto;");
    expect(css).toContain("overscroll-behavior-y: contain;");
    expect(css).toContain("-webkit-overflow-scrolling: touch;");
    expect(css).toContain("max-height: 92vh;");
    expect(css).toContain("max-height: 92dvh;");
    expect(css).toContain("env(safe-area-inset-bottom)");
    expect(css).toMatch(/\.editor-drawer \.item-form \{\s+height: auto;\s+min-height: 0;/);
  });
});
