// @vitest-environment jsdom

import "@testing-library/jest-dom/vitest";

import React from "react";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { PlanningApp } from "@/components/modules/planning/planning-app";
import type { ShoppingList, ShoppingListItem } from "@/lib/types";

type MutableShoppingList = Omit<
  ShoppingList,
  "items" | "totalItems" | "checkedItems" | "pendingItems"
> & {
  items: ShoppingListItem[];
};

type RecordedRequest = {
  method: string;
  path: string;
  body: unknown;
};

const INITIAL_TIMESTAMP = "2026-07-15T12:00:00Z";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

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
    throw new Error("The strict Planning fetch fake accepts JSON string bodies only.");
  }
  return JSON.parse(rawBody) as unknown;
}

function createPlanningFetchFake(requests: RecordedRequest[]) {
  let timestampSequence = 1;
  let nextListId = 2;
  let nextItemId = 12;
  let lists: MutableShoppingList[] = [
    {
      id: 1,
      name: "Initial errands",
      notes: "Already stored",
      createdAt: INITIAL_TIMESTAMP,
      updatedAt: INITIAL_TIMESTAMP,
      items: [
        {
          id: 11,
          shoppingListId: 1,
          name: "Bread",
          amount: "1",
          unit: "loaf",
          details: "Sourdough",
          notes: "Seed item",
          isChecked: false,
          createdAt: INITIAL_TIMESTAMP,
          updatedAt: INITIAL_TIMESTAMP
        }
      ]
    }
  ];

  const nextTimestamp = () =>
    `2026-07-15T12:00:${String(timestampSequence++).padStart(2, "0")}Z`;

  const publicList = (list: MutableShoppingList): ShoppingList => {
    const items = list.items.map((item) => ({ ...item }));
    const checkedItems = items.filter((item) => item.isChecked).length;
    return {
      ...list,
      items,
      totalItems: items.length,
      checkedItems,
      pendingItems: items.length - checkedItems
    };
  };

  const requireBodyRecord = (body: unknown): Record<string, unknown> => {
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      throw new Error("Expected a JSON object request body.");
    }
    return body as Record<string, unknown>;
  };

  const requireList = (id: number): MutableShoppingList => {
    const list = lists.find((entry) => entry.id === id);
    if (!list) throw new Error(`Strict Planning fake could not find list ${id}.`);
    return list;
  };

  const requireItem = (id: number): { list: MutableShoppingList; item: ShoppingListItem } => {
    for (const list of lists) {
      const item = list.items.find((entry) => entry.id === id);
      if (item) return { list, item };
    }
    throw new Error(`Strict Planning fake could not find item ${id}.`);
  };

  return vi.fn(
    async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      const rawUrl =
        typeof input === "string"
          ? input
          : input instanceof URL
            ? input.toString()
            : input.url;
      const path = new URL(rawUrl, "http://localhost").pathname;
      const method = (init?.method || (input instanceof Request ? input.method : "GET")).toUpperCase();
      const body = await requestBody(input, init);
      requests.push({ method, path, body });

      if (
        path === "/api/overview" ||
        path === "/api/items" ||
        path.startsWith("/api/items/") ||
        path === "/api/zones" ||
        path.startsWith("/api/zones/") ||
        path === "/api/pantry-standard-items" ||
        path.startsWith("/api/pantry-standard-items/") ||
        path.startsWith("/api/budget")
      ) {
        throw new Error(`Forbidden non-Planning request: ${method} ${path}`);
      }

      if (path === "/api/shopping-lists" && method === "GET") {
        return jsonResponse({ lists: lists.map(publicList) });
      }

      if (path === "/api/shopping-lists" && method === "POST") {
        const payload = requireBodyRecord(body);
        const timestamp = nextTimestamp();
        const list: MutableShoppingList = {
          id: nextListId++,
          name: String(payload.name),
          notes: String(payload.notes),
          createdAt: timestamp,
          updatedAt: timestamp,
          items: []
        };
        lists.push(list);
        return jsonResponse({ list: publicList(list) });
      }

      const listItemMatch = path.match(/^\/api\/shopping-lists\/(\d+)\/items$/);
      if (listItemMatch && method === "POST") {
        const list = requireList(Number(listItemMatch[1]));
        const payload = requireBodyRecord(body);
        const timestamp = nextTimestamp();
        const item: ShoppingListItem = {
          id: nextItemId++,
          shoppingListId: list.id,
          name: String(payload.name),
          amount: String(payload.amount),
          unit: String(payload.unit),
          details: String(payload.details),
          notes: String(payload.notes),
          isChecked: false,
          createdAt: timestamp,
          updatedAt: timestamp
        };
        list.items.push(item);
        list.updatedAt = timestamp;
        return jsonResponse({ item: { ...item } });
      }

      const listMatch = path.match(/^\/api\/shopping-lists\/(\d+)$/);
      if (listMatch && method === "PATCH") {
        const list = requireList(Number(listMatch[1]));
        const payload = requireBodyRecord(body);
        list.name = String(payload.name);
        list.notes = String(payload.notes);
        list.updatedAt = nextTimestamp();
        return jsonResponse({ list: publicList(list) });
      }
      if (listMatch && method === "DELETE") {
        const id = Number(listMatch[1]);
        requireList(id);
        lists = lists.filter((list) => list.id !== id);
        return jsonResponse({ deleted: true });
      }

      const itemMatch = path.match(/^\/api\/shopping-items\/(\d+)$/);
      if (itemMatch && method === "PATCH") {
        const { list, item } = requireItem(Number(itemMatch[1]));
        const payload = requireBodyRecord(body);
        for (const field of ["name", "amount", "unit", "details", "notes"] as const) {
          if (field in payload) item[field] = String(payload[field]);
        }
        if ("is_checked" in payload) item.isChecked = Boolean(payload.is_checked);
        const timestamp = nextTimestamp();
        item.updatedAt = timestamp;
        list.updatedAt = timestamp;
        return jsonResponse({ item: { ...item } });
      }
      if (itemMatch && method === "DELETE") {
        const { list, item } = requireItem(Number(itemMatch[1]));
        list.items = list.items.filter((entry) => entry.id !== item.id);
        list.updatedAt = nextTimestamp();
        return jsonResponse({ deleted: true });
      }

      throw new Error(`Unexpected request in strict Planning fetch fake: ${method} ${path}`);
    }
  );
}

function formForSubmitButton(name: string) {
  const form = screen.getByRole("button", { name }).closest("form");
  if (!form) throw new Error(`Could not find the form for the ${name} button.`);
  return within(form);
}

function itemCard(name: string): HTMLElement {
  const card = screen.getByText(name, { selector: "strong" }).closest("article");
  if (!card) throw new Error(`Could not find the item card for ${name}.`);
  return card;
}

async function expectStatus(message: string): Promise<void> {
  await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent(message));
}

describe("Planning UI CRUD", () => {
  it("performs complete list and item CRUD without requesting Pantry or Budget", async () => {
    const requests: RecordedRequest[] = [];
    const fetchMock = createPlanningFetchFake(requests);
    vi.stubGlobal("fetch", fetchMock);
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    const user = userEvent.setup();

    render(<PlanningApp />);

    expect(await screen.findByRole("button", { name: /Initial errands/ })).toBeInTheDocument();
    expect(screen.getByText("Bread", { selector: "strong" })).toBeInTheDocument();
    expect(requests[0]).toEqual({ method: "GET", path: "/api/shopping-lists", body: null });

    let listForm = formForSubmitButton("Create list");
    await user.type(listForm.getByLabelText("List name"), "Weekend supplies");
    await user.type(listForm.getByLabelText("Notes"), "Saturday market");
    await user.click(listForm.getByRole("button", { name: "Create list" }));
    await expectStatus("Shopping list created.");
    expect(await screen.findByRole("button", { name: /Weekend supplies/ })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Edit list" }));
    listForm = formForSubmitButton("Save list");
    await user.clear(listForm.getByLabelText("List name"));
    await user.type(listForm.getByLabelText("List name"), "Renamed weekend list");
    await user.clear(listForm.getByLabelText("Notes"));
    await user.type(listForm.getByLabelText("Notes"), "Sunday market instead");
    await user.click(listForm.getByRole("button", { name: "Save list" }));
    await expectStatus("Shopping list updated.");
    expect(await screen.findByRole("button", { name: /Renamed weekend list/ })).toBeInTheDocument();

    let itemForm = formForSubmitButton("Add item");
    await user.type(itemForm.getByLabelText("Item"), "Milk");
    await user.type(itemForm.getByLabelText("Amount"), "2");
    await user.type(itemForm.getByLabelText("Unit"), "bottles");
    await user.type(itemForm.getByLabelText("Details"), "Whole milk");
    await user.type(itemForm.getByLabelText("Notes"), "Organic");
    await user.click(itemForm.getByRole("button", { name: "Add item" }));
    await expectStatus("Shopping item added.");
    expect(await screen.findByText("Milk", { selector: "strong" })).toBeInTheDocument();

    await user.click(within(itemCard("Milk")).getByRole("button", { name: "Edit" }));
    itemForm = formForSubmitButton("Save item");
    await user.clear(itemForm.getByLabelText("Item"));
    await user.type(itemForm.getByLabelText("Item"), "Oat milk");
    await user.clear(itemForm.getByLabelText("Amount"));
    await user.type(itemForm.getByLabelText("Amount"), "3");
    await user.clear(itemForm.getByLabelText("Unit"));
    await user.type(itemForm.getByLabelText("Unit"), "cartons");
    await user.clear(itemForm.getByLabelText("Details"));
    await user.type(itemForm.getByLabelText("Details"), "Barista edition");
    await user.clear(itemForm.getByLabelText("Notes"));
    await user.type(itemForm.getByLabelText("Notes"), "Unsweetened");
    await user.click(itemForm.getByRole("button", { name: "Save item" }));
    await expectStatus("Shopping item updated.");

    let updatedItemCard = itemCard("Oat milk");
    expect(within(updatedItemCard).getByText("Barista edition · Unsweetened")).toBeInTheDocument();
    expect(within(updatedItemCard).getByText("3 cartons")).toBeInTheDocument();

    await user.click(within(updatedItemCard).getByRole("button", { name: "Mark picked" }));
    await expectStatus("Shopping item marked as picked.");
    updatedItemCard = itemCard("Oat milk");
    expect(within(updatedItemCard).getByText("Picked")).toBeInTheDocument();

    await user.click(within(updatedItemCard).getByRole("button", { name: "Delete" }));
    await expectStatus("Shopping item deleted.");
    await waitFor(() => expect(screen.queryByText("Oat milk")).not.toBeInTheDocument());

    await user.click(screen.getByRole("button", { name: "Delete list" }));
    await expectStatus("Shopping list deleted.");
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: /Renamed weekend list/ })).not.toBeInTheDocument()
    );
    expect(screen.getByText("Bread", { selector: "strong" })).toBeInTheDocument();

    expect(confirm).toHaveBeenNthCalledWith(1, "Delete this shopping item?");
    expect(confirm).toHaveBeenNthCalledWith(
      2,
      'Delete the shopping list "Renamed weekend list"?'
    );

    expect(requests.filter(({ method }) => method !== "GET")).toEqual([
      {
        method: "POST",
        path: "/api/shopping-lists",
        body: { name: "Weekend supplies", notes: "Saturday market" }
      },
      {
        method: "PATCH",
        path: "/api/shopping-lists/2",
        body: { name: "Renamed weekend list", notes: "Sunday market instead" }
      },
      {
        method: "POST",
        path: "/api/shopping-lists/2/items",
        body: {
          name: "Milk",
          amount: "2",
          unit: "bottles",
          details: "Whole milk",
          notes: "Organic"
        }
      },
      {
        method: "PATCH",
        path: "/api/shopping-items/12",
        body: {
          name: "Oat milk",
          amount: "3",
          unit: "cartons",
          details: "Barista edition",
          notes: "Unsweetened"
        }
      },
      {
        method: "PATCH",
        path: "/api/shopping-items/12",
        body: { is_checked: true }
      },
      { method: "DELETE", path: "/api/shopping-items/12", body: null },
      { method: "DELETE", path: "/api/shopping-lists/2", body: null }
    ]);

    expect(
      requests.filter(
        ({ path }) =>
          path === "/api/overview" ||
          path.startsWith("/api/items") ||
          path.startsWith("/api/zones") ||
          path.startsWith("/api/pantry-standard-items") ||
          path.startsWith("/api/budget")
      )
    ).toEqual([]);
    expect(requests.every(({ path }) => path.startsWith("/api/shopping-"))).toBe(true);
  }, 15_000);
});
