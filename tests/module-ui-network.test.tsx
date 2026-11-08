// @vitest-environment jsdom

import "@testing-library/jest-dom/vitest";

import React from "react";
import { act, cleanup, render as renderView, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { HouseholdWorkspace as MonuraApp } from "@/components/household-workspace";
import { ThemeProvider } from "@/components/theme-provider";
import { procurementFixture, PROCUREMENT_PREVIEW_ID } from "./helpers/procurement-fixture";
import { calculateProcurementPreview } from "@/lib/server/modules/planning/procurement-calculation";
import {
  MODULE_IDS,
  resolveEffectiveModuleManifest,
  type ModuleId
} from "@/lib/modules";
import type {
  BudgetCategory,
  BudgetDashboard,
  BudgetYearOverview,
  OverviewPayload,
  PantryItem,
  HouseholdSessionPayload,
  ShoppingList,
  UserProfile
} from "@/lib/types";

function render(element: React.ReactElement) { return renderView(<ThemeProvider>{element}</ThemeProvider>); }

type RecordedRequest = {
  method: string;
  path: string;
  search: string;
};

type JsonFixture = unknown | ((url: URL) => unknown);

const TEST_USER: UserProfile = {
  username: "module-network-tester",
  displayName: "Module Network Tester",
  email: "module-network-tester@example.com"
};

const SESSION: HouseholdSessionPayload = {
  households: [{ id: "a", name: "Test household" }],
  activeHousehold: { id: "a", name: "Test household" },
  contextRevision: "revision-a", csrfToken: "synthetic", isInstanceAdmin: false,
  authenticated: true,
  user: TEST_USER,
  logoutUrl: "/auth/logout"
};

const EMPTY_OVERVIEW: OverviewPayload = {
  stats: {
    totalItems: 0,
    expiredItems: 0,
    expiringSoon: 0,
    lowStockItems: 0,
    urgentItems: 0,
    storageZonesUsed: 0
  },
  categories: [],
  storageZones: [],
  alerts: []
};

const EXTENSION_ITEM: PantryItem = {
  id: 7,
  name: "Rice",
  category: "Pantry",
  standardItemId: null,
  storageZone: "Shelf",
  quantity: 0,
  unit: "pcs",
  minimumQuantity: 2,
  bestBefore: "2026-07-16",
  notes: "",
  createdAt: "2026-07-15T12:00:00Z",
  updatedAt: "2026-07-15T12:00:00Z",
  expiryState: "expiring",
  daysUntilExpiry: 1,
  isLowStock: true,
  isTrackedCategory: true
};

const BUDGET_CATEGORY: BudgetCategory = {
  id: 1,
  name: "Food",
  parentId: null,
  kind: "expense",
  budgetAmountRappen: 0,
  budgetFrequency: "monthly",
  monthlyBudgetRappen: 0,
  yearlyBudgetRappen: 0,
  active: true,
  sortOrder: 0,
  createdAt: "2026-07-15T12:00:00Z",
  updatedAt: "2026-07-15T12:00:00Z"
};

const BUDGET_DASHBOARD: BudgetDashboard = {
  month: "2026-07",
  periodStart: "2026-06-25",
  periodEnd: "2026-07-24",
  scenario: "current",
  currency: "CHF",
  safeIncomeRappen: 0,
  plannedBudgetRappen: 0,
  fixedPlannedRappen: 0,
  spentRappen: 0,
  budgetRemainingRappen: 0,
  unallocatedRappen: 0,
  budgetProgressPercent: 0,
  plannedRevenueRappen: 0,
  actualRevenueRappen: 0,
  actualBalanceRappen: 0,
  categories: [],
  goals: [],
  accounts: [],
  creditors: [],
  recentTransactions: []
};

const BUDGET_PERIOD = {
  period: {
    month: BUDGET_DASHBOARD.month,
    startDate: BUDGET_DASHBOARD.periodStart,
    endDate: BUDGET_DASHBOARD.periodEnd
  }
};

const BUDGET_YEAR_OVERVIEW: BudgetYearOverview = {
  year: 2026,
  startMonth: 1,
  endMonth: 12,
  scenario: "current",
  currency: "CHF",
  periodStart: "2026-01-01",
  periodEnd: "2026-12-31",
  safeIncomeRappen: 0,
  plannedRevenueRappen: 0,
  actualRevenueRappen: 0,
  plannedBudgetRappen: 0,
  fixedPlannedRappen: 0,
  spentRappen: 0,
  budgetRemainingRappen: 0,
  unallocatedRappen: 0,
  budgetProgressPercent: 0,
  actualBalanceRappen: 0,
  months: [],
  categories: []
};

const PRESERVED_SHOPPING_LIST: ShoppingList = {
  id: 41,
  name: "Deployment groceries",
  notes: "Must survive module transitions",
  createdAt: "2026-07-15T12:00:00Z",
  updatedAt: "2026-07-16T12:00:00Z",
  totalItems: 1,
  checkedItems: 0,
  pendingItems: 1,
  items: [
    {
      id: 410,
      shoppingListId: 41,
      name: "Oat milk",
      amount: "2",
      unit: "cartons",
      details: "unsweetened",
      notes: "",
      isChecked: false,
      createdAt: "2026-07-15T12:00:00Z",
      updatedAt: "2026-07-16T12:00:00Z"
    }
  ]
};

const MODULE_MATRIX: Array<{ name: string; enabledModuleIds: ModuleId[] }> = [
  { name: "Pantry", enabledModuleIds: ["pantry"] },
  { name: "Planning", enabledModuleIds: ["planning"] },
  { name: "Budget", enabledModuleIds: ["budget"] },
  { name: "Vehicles", enabledModuleIds: ["vehicles"] },
  { name: "Pantry + Planning", enabledModuleIds: ["pantry", "planning"] },
  { name: "Pantry + Budget", enabledModuleIds: ["pantry", "budget"] },
  { name: "Planning + Budget", enabledModuleIds: ["planning", "budget"] },
  {
    name: "Pantry + Planning + Budget",
    enabledModuleIds: ["pantry", "planning", "budget"]
  },
  { name: "Pantry + Vehicles", enabledModuleIds: ["pantry", "vehicles"] },
  { name: "Planning + Vehicles", enabledModuleIds: ["planning", "vehicles"] },
  { name: "Budget + Vehicles", enabledModuleIds: ["budget", "vehicles"] },
  { name: "Pantry + Planning + Vehicles", enabledModuleIds: ["pantry", "planning", "vehicles"] },
  { name: "Pantry + Budget + Vehicles", enabledModuleIds: ["pantry", "budget", "vehicles"] },
  { name: "Planning + Budget + Vehicles", enabledModuleIds: ["planning", "budget", "vehicles"] },
  { name: "All modules", enabledModuleIds: ["pantry", "planning", "budget", "vehicles"] }
];

const MATRIX_FIXTURES: Record<string, JsonFixture> = {
  "/api/overview": EMPTY_OVERVIEW,
  "/api/zones": { zones: [] },
  "/api/pantry-standard-items": { items: [] },
  "/api/items": { items: [] },
  "/api/shopping-lists": { lists: [] },
  "/api/budget/dashboard": BUDGET_DASHBOARD,
  "/api/budget/period": BUDGET_PERIOD,
  "/api/budget/yearly": BUDGET_YEAR_OVERVIEW,
  "/api/budget/categories": { categories: [BUDGET_CATEGORY] },
  "/api/budget/items": { items: [] },
  "/api/budget/transactions": { transactions: [] },
  "/api/vehicles": { vehicles: [] },
  "/api/vehicles/summary": { summary: { vehicleCount: 0, totalCostRappen: 0, totalTrackedDistanceKm: 0, costPerKmRappen: null, serviceDueCount: 0, tireWarningCount: 0, vignetteReminderCount: 0, leaseWarningCount: 0, attentionCount: 0, entries: [] } }
};

const MODULE_REQUEST_PATHS: Record<ModuleId, string[]> = {
  recipes: [], // Rollout-blocked registration must never load a domain path.
  pantry: [
    "/api/items",
    "/api/overview",
    "/api/pantry-standard-items",
    "/api/zones"
  ],
  planning: ["/api/shopping-lists"],
  budget: [
    "/api/budget/categories",
    "/api/budget/dashboard",
    "/api/budget/items",
    "/api/budget/period",
    "/api/budget/transactions",
    "/api/budget/yearly"
  ],
  vehicles: ["/api/vehicles", "/api/vehicles/summary"]
};

afterEach(() => {
  cleanup();
  window.localStorage.clear();
  window.history.replaceState(null, "", "/");
  delete document.documentElement.dataset.theme;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function jsonResponse(payload: unknown): Response {
  return new Response(JSON.stringify(payload), {
    status: 200,
    headers: { "Content-Type": "application/json" }
  });
}

function createStrictFetchFake(
  fixtures: Record<string, JsonFixture>,
  requests: RecordedRequest[]
) {
  return vi.fn(
    async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      const rawUrl =
        typeof input === "string"
          ? input
          : input instanceof URL
            ? input.toString()
            : input.url;
      const url = new URL(rawUrl, "http://localhost");
      const method = (
        init?.method || (input instanceof Request ? input.method : "GET")
      ).toUpperCase();
      requests.push({ method, path: url.pathname, search: url.search });
      if (url.pathname !== "/api/session") {
        expect(new Headers(init?.headers).get("X-Monura-Context")).toBe(SESSION.contextRevision);
      }

      if (method !== "GET" || !Object.hasOwn(fixtures, url.pathname)) {
        throw new Error(`Unexpected request: ${method} ${url.pathname}${url.search}`);
      }

      const fixture = fixtures[url.pathname];
      return jsonResponse(typeof fixture === "function" ? fixture(url) : fixture);
    }
  );
}

function matchMediaStub(query: string): MediaQueryList {
  return {
    matches: false,
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(() => false)
  };
}

function renderMode(
  enabledModuleIds: ModuleId[],
  hash: string,
  moduleFixtures: Record<string, JsonFixture> = {}
) {
  const manifest = resolveEffectiveModuleManifest(enabledModuleIds);
  const requests: RecordedRequest[] = [];
  const fixtures: Record<string, JsonFixture> = {
    "/api/session": SESSION,
    "/api/modules": manifest,
    ...moduleFixtures
  };

  vi.stubGlobal("fetch", createStrictFetchFake(fixtures, requests));
  vi.stubGlobal("matchMedia", vi.fn(matchMediaStub));
  vi.stubGlobal("React", React);
  vi.spyOn(window, "confirm").mockReturnValue(false);
  window.history.replaceState(null, "", `/#${hash}`);

  const view = render(
    <MonuraApp initialSession={SESSION} />
  );
  return { ...view, manifest, requests };
}

function requestPaths(requests: RecordedRequest[]): string[] {
  return requests.map(({ path }) => path).sort();
}

function expectOnlyGetRequests(requests: RecordedRequest[]): void {
  expect(requests.every(({ method }) => method === "GET")).toBe(true);
}

function moduleForRequest(path: string): ModuleId | null {
  if (
    path === "/api/items" ||
    path === "/api/overview" ||
    path === "/api/pantry-standard-items" ||
    path === "/api/zones"
  ) {
    return "pantry";
  }
  if (path.startsWith("/api/shopping-")) return "planning";
  if (path.startsWith("/api/budget/")) return "budget";
  if (path.startsWith("/api/vehicles")) return "vehicles";
  return null;
}

function expectNoDisabledModuleRequests(
  requests: RecordedRequest[],
  enabledModuleIds: readonly ModuleId[]
): void {
  for (const { path } of requests) {
    const ownerModuleId = moduleForRequest(path);
    if (ownerModuleId) expect(enabledModuleIds).toContain(ownerModuleId);
  }
}

function navigateToHash(hash: string): void {
  act(() => {
    window.history.replaceState(null, "", `/#${hash}`);
    window.dispatchEvent(new Event("hashchange"));
  });
}

async function waitForModule(
  container: HTMLElement,
  moduleId: ModuleId
): Promise<void> {
  await waitFor(() =>
    expect(container.querySelector(`[data-module="${moduleId}"]`)).toBeInTheDocument()
  );

  switch (moduleId) {
    case "pantry":
      expect(await screen.findByText(/Create your first storage zone\.|Your pantry is ready for its first item\./)).toBeInTheDocument();
      break;
    case "planning":
      expect(await screen.findByText("No shopping lists yet.")).toBeInTheDocument();
      break;
    case "budget":
      expect(await screen.findByText("Budget structure")).toBeInTheDocument();
      break;
    case "vehicles":
      expect(await screen.findByText("No vehicles yet.")).toBeInTheDocument();
      break;
  }
}

function resetTransitionStage(): void {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  window.history.replaceState(null, "", "/");
}

describe("module UI network isolation", () => {
  it.each([false, true])("gates ingredient stock on both effective modules (Pantry enabled: %s)", async pantryEnabled => {
    const { requests } = renderMode(pantryEnabled ? ["pantry", "planning"] : ["planning"], "planning", {
      "/api/shopping-lists": { lists: [] }, "/api/items": { items: [] },
      "/api/planning/meals": { meals: [] }, "/api/planning/procurement-runs": { runs: [], activeRunId: null },
      "/api/planning/pantry-stock": (url: URL) => ({ snapshot: { schemaVersion: 1, readAt: "2026-10-19T10:00:00Z", scheduledOn: url.searchParams.get("scheduled_on"), contextRevision: SESSION.contextRevision, catalog: [], ingredients: [], unassignedItems: [] } })
    });
    const user = userEvent.setup(); await screen.findByText("No shopping lists yet.", {}, { timeout: 3000 });
    await user.click(screen.getByRole("tab", { name: "Week plan" })); await screen.findByText(/No active procurement run/);
    expect(requests.some(request => request.path === "/api/planning/pantry-stock")).toBe(false);
    if (pantryEnabled) {
      expect(await screen.findByRole("region", { name: "Shopping preview" })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Preview shopping needs" })).toBeDisabled();
      await user.click(await screen.findByRole("button", { name: "Review ingredient stock" }));
      await screen.findByText("Create recipe ingredients in Recipes first.");
      expect(requests.filter(request => request.path === "/api/planning/pantry-stock")).toHaveLength(1);
    } else {
      expect(screen.queryByRole("region", { name: "Shopping preview" })).not.toBeInTheDocument();
      expect(requests.some(request => request.path.endsWith("/preview") || request.path.endsWith("/confirm"))).toBe(false);
      expect(screen.queryByRole("button", { name: "Review ingredient stock" })).not.toBeInTheDocument();
      expect(requests.some(request => request.path === "/api/items")).toBe(false);
    }
  });

  it("binds shopping preview writes to context/CSRF, keeps closed decisions guarded, and refreshes the target list", async () => {
    const f = procurementFixture(), manifest = resolveEffectiveModuleManifest(["pantry", "planning"]);
    f.stock = { ...f.stock, positions: [{ ...f.stock.positions[0], quantity: "0.7", bestBefore: "2026-10-20" }] };
    const result = calculateProcurementPreview(f.input, f.stock, f.decisions);
    let session = { ...SESSION, households: [{ id: "a", name: "Household A" }, { id: "b", name: "Household B" }], activeHousehold: { id: "a", name: "Household A" } };
    let previewWrites = 0, confirmationWrites = 0, selected = 0, items: ShoppingList["items"] = [];
    vi.stubGlobal("matchMedia", vi.fn(matchMediaStub)); vi.stubGlobal("React", React);
    vi.spyOn(window, "confirm").mockReturnValue(false);
    vi.stubGlobal("fetch", vi.fn(async (path: string, init: RequestInit = {}) => {
      if (path === "/api/session") return jsonResponse(session);
      const headers = new Headers(init.headers);
      expect(headers.get("X-Monura-Context")).toBe(session.contextRevision);
      if (init.method === "POST") expect(headers.get("X-Monura-CSRF")).toBe(session.csrfToken);
      if (path === "/api/modules") return jsonResponse(manifest);
      if (path === "/api/items") return jsonResponse({ items: [] });
      if (path === "/api/shopping-lists") return jsonResponse({ lists: [{ id: 7, name: "Weekly shopping", notes: "", totalItems: items.length, pendingItems: items.length, checkedItems: 0, items, createdAt: "x", updatedAt: "x" }] });
      if (path.startsWith("/api/planning/meals?")) return jsonResponse({ meals: [] });
      if (path === "/api/planning/procurement-runs") return jsonResponse({ runs: [f.input.run], activeRunId: f.input.run.id });
      if (path.endsWith("/preview")) {
        previewWrites++;
        return jsonResponse({ preview: { id: PROCUREMENT_PREVIEW_ID, runId: f.input.run.id, runRevision: 1, contextRevision: session.contextRevision, contractVersion: 1,
          shoppingList: f.input.shoppingList, createdAt: "2026-10-19T00:00:00Z", expiresAt: "9999-10-19T00:15:00Z", decisions: f.decisions, result } });
      }
      if (path.endsWith("/confirm")) {
        confirmationWrites++;
        items = [{ id: 1, shoppingListId: 7, name: "Rice", amount: "250", unit: "g", details: "", notes: "", isChecked: false, source: "recipe_run", runId: f.input.run.id, ingredientId: "rice", structuredQuantity: "250", runStatus: "active", provenance: result.demand.ingredients[0].sources, createdAt: "x", updatedAt: "x" }];
        f.input.run = { ...f.input.run, revision: 2 };
        return jsonResponse({ confirmation: { previewId: PROCUREMENT_PREVIEW_ID, runId: f.input.run.id, runRevision: 2, shoppingListId: 7, confirmedAt: "x", stockReadAt: f.stock.readAt, createdItemIds: [1], updatedItemIds: [], removedItemIds: [], result } });
      }
      if (path === "/api/households/select") { selected++; session = { ...session, activeHousehold: session.households[1], contextRevision: "b-context" }; return jsonResponse(session); }
      throw new Error(`Unexpected request ${path}`);
    }));
    window.history.replaceState(null, "", "/#planning"); render(<MonuraApp initialSession={session} />);
    const user = userEvent.setup(); await screen.findByRole("button", { name: /Weekly shopping/ }, { timeout: 3000 });
    await user.click(screen.getByRole("tab", { name: "Week plan" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Preview shopping needs" })).toBeEnabled());
    expect(previewWrites).toBe(0);
    await user.click(screen.getByRole("button", { name: "Preview shopping needs" }));
    const dialog = within(await screen.findByRole("dialog")); await dialog.findByText("Target shopping list: Weekly shopping");
    await user.click(dialog.getByLabelText(/Review stock whose best-before/)); await user.keyboard("{Escape}");
    await user.selectOptions(screen.getByRole("combobox", { name: "Household" }), "b"); expect(selected).toBe(0);
    await user.click(screen.getByRole("button", { name: "Open shopping review" }));
    expect(dialog.getByLabelText(/Review stock whose best-before/)).toBeChecked();
    await user.click(dialog.getByRole("button", { name: "Confirm shopping update" }));
    await dialog.findByText("Shopping list updated"); expect(confirmationWrites).toBe(1); expect(previewWrites).toBe(1);
    await user.keyboard("{Escape}"); await user.click(screen.getByRole("tab", { name: "Shopping lists" }));
    expect(await screen.findByText(/From meal planning/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Delete" })).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "Edit" }));
    expect(screen.getByLabelText("Amount", { exact: true })).toBeDisabled(); expect(screen.getByLabelText("Unit", { exact: true })).toBeDisabled();
  });

  it("binds week requests to the household and discards a closed meal draft only after confirmation", async () => {
    const households = [{ id: "a", name: "Household A" }, { id: "b", name: "Household B" }];
    let session: HouseholdSessionPayload = { ...SESSION, households, activeHousehold: households[0] };
    const manifest = resolveEffectiveModuleManifest(["planning"]);
    let selections = 0;
    vi.stubGlobal("matchMedia", vi.fn(matchMediaStub)); vi.stubGlobal("React", React);
    vi.stubGlobal("fetch", vi.fn(async (path: string, init: RequestInit = {}) => {
      const method = init.method || "GET";
      if (path === "/api/session") return jsonResponse(session);
      expect(new Headers(init.headers).get("X-Monura-Context")).toBe(session.contextRevision);
      if (path === "/api/modules") return jsonResponse(manifest);
      if (path === "/api/households/select" && method === "POST") {
        expect(new Headers(init.headers).get("X-Monura-CSRF")).toBe(SESSION.csrfToken);
        const id = JSON.parse(String(init.body)).householdId;
        session = { ...session, activeHousehold: households.find(household => household.id === id)!, contextRevision: `${id}-${++selections}` };
        return jsonResponse(session);
      }
      if (path === "/api/shopping-lists") return jsonResponse({ lists: [] });
      if (path.startsWith("/api/planning/meals?")) return jsonResponse({ meals: [] });
      if (path === "/api/planning/procurement-runs") return jsonResponse({ runs: [], activeRunId: null });
      if (path === "/api/planning/recipes?archived=false") return jsonResponse({ recipes: [{ id: "00000000-0000-4000-8000-000000000001", title: `Recipe ${session.activeHousehold!.name}`, baseServings: "2", ingredients: [] }] });
      throw new Error(`Unexpected request ${method} ${path}`);
    }));
    window.history.replaceState(null, "", "/#planning"); render(<MonuraApp initialSession={session} />);
    const user = userEvent.setup(); await screen.findByText("No shopping lists yet.");
    await user.click(screen.getByRole("tab", { name: "Week plan" }));
    await user.click(screen.getByRole("button", { name: "Plan a meal" }));
    await user.selectOptions(await screen.findByRole("combobox", { name: "Recipe" }), "00000000-0000-4000-8000-000000000001");
    await user.clear(screen.getByLabelText("Target servings")); await user.type(screen.getByLabelText("Target servings"), "7");
    await user.keyboard("{Escape}");
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    await user.selectOptions(screen.getByRole("combobox", { name: "Household" }), "b");
    expect(selections).toBe(0);
    await user.click(screen.getByRole("button", { name: "Resume meal draft" })); expect(screen.getByLabelText("Target servings")).toHaveValue("7");
    await user.keyboard("{Escape}"); confirm.mockReturnValue(true);
    await user.selectOptions(screen.getByRole("combobox", { name: "Household" }), "b");
    await screen.findByText("No shopping lists yet.");
    await user.click(screen.getByRole("tab", { name: "Week plan" }));
    expect(screen.queryByRole("button", { name: "Resume meal draft" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Plan a meal" }));
    expect(await screen.findByRole("option", { name: "Recipe Household B" })).toBeInTheDocument();
    expect(screen.queryByRole("option", { name: "Recipe Household A" })).not.toBeInTheDocument();
    expect(screen.getByLabelText("Target servings")).toHaveValue("2");
    expect(selections).toBe(1);
  });

  it("guards closed recipe drafts and cancels recipe reads across household switches", async () => {
    const households = [{ id: "a", name: "Household A" }, { id: "b", name: "Household B" }];
    let session: HouseholdSessionPayload = { ...SESSION, households, activeHousehold: households[0] };
    const manifest = resolveEffectiveModuleManifest(["planning"]);
    let delayB = false;
    let finishB: ((response: Response) => void) | undefined;
    let delayedSignal: AbortSignal | null | undefined;
    const writes: string[] = [];
    vi.stubGlobal("matchMedia", vi.fn(matchMediaStub));
    vi.stubGlobal("React", React);
    vi.stubGlobal("fetch", vi.fn(async (path: string, init: RequestInit = {}) => {
      const method = init.method || "GET";
      if (path === "/api/session") return jsonResponse(session);
      expect(new Headers(init.headers).get("X-Monura-Context")).toBe(session.contextRevision);
      if (path === "/api/modules") return jsonResponse(manifest);
      if (path === "/api/households/select" && method === "POST") {
        expect(new Headers(init.headers).get("X-Monura-CSRF")).toBe(SESSION.csrfToken);
        const id = JSON.parse(String(init.body)).householdId;
        writes.push(id);
        session = { ...session, activeHousehold: households.find(value => value.id === id)!, contextRevision: `${id}-${writes.length}` };
        return jsonResponse(session);
      }
      if (path === "/api/shopping-lists") return jsonResponse({ lists: [] });
      if (path === "/api/planning/ingredients") return jsonResponse({ ingredients: [] });
      if (path.startsWith("/api/planning/recipes?") && method === "GET") {
        if (delayB && session.activeHousehold!.id === "b") {
          delayedSignal = init.signal;
          return new Promise<Response>(resolve => { finishB = resolve; });
        }
        return jsonResponse({ recipes: [{
          id: "00000000-0000-4000-8000-000000000001", title: `Recipe ${session.activeHousehold!.name}`,
          baseServings: "2", instructions: "", sourceUrl: null, archived: false, revision: 1,
          ingredients: [], createdAt: "2026-10-18", updatedAt: "2026-10-18"
        }] });
      }
      throw new Error(`Unexpected request ${method} ${path}`);
    }));
    window.history.replaceState(null, "", "/#planning");
    render(<MonuraApp initialSession={session} />);
    const user = userEvent.setup();
    await screen.findByText("No shopping lists yet.");
    await user.click(screen.getByRole("tab", { name: "Recipes" }));
    await screen.findByRole("heading", { name: "Recipe Household A" });
    await user.click(screen.getByRole("button", { name: "New recipe" }));
    await user.type(screen.getByLabelText("Recipe title"), "Private A draft");
    await user.keyboard("{Escape}");
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    await user.selectOptions(screen.getByRole("combobox", { name: "Household" }), "b");
    expect(writes).toEqual([]);
    await user.click(screen.getByRole("button", { name: "Resume recipe draft" }));
    expect(screen.getByLabelText("Recipe title")).toHaveValue("Private A draft");
    await user.keyboard("{Escape}");
    confirm.mockReturnValue(true); delayB = true;
    await user.selectOptions(screen.getByRole("combobox", { name: "Household" }), "b");
    await screen.findByText("No shopping lists yet.");
    expect(screen.queryByText("Recipe Household A")).not.toBeInTheDocument();
    await user.click(screen.getByRole("tab", { name: "Recipes" }));
    await waitFor(() => expect(finishB).toBeDefined());
    await user.selectOptions(screen.getByRole("combobox", { name: "Household" }), "a");
    await screen.findByText("No shopping lists yet.");
    expect(delayedSignal?.aborted).toBe(true);
    await user.click(screen.getByRole("tab", { name: "Recipes" }));
    await screen.findByRole("heading", { name: "Recipe Household A" });
    await act(async () => finishB!(jsonResponse({ recipes: [{ title: "Late private B recipe" }] })));
    expect(screen.queryByText("Late private B recipe")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "New recipe" })).toBeInTheDocument();
    expect(writes).toEqual(["b", "a"]);
  });

  it("confirms real Planning drafts and remounts list state across A → B → A", async () => {
    const households = [{ id: "a", name: "Household A" }, { id: "b", name: "Household B" }];
    let session: HouseholdSessionPayload = { ...SESSION, households, activeHousehold: households[0] };
    const requests: Array<{ path: string; method: string; body?: BodyInit | null }> = [];
    const manifest = resolveEffectiveModuleManifest(["planning"]);
    vi.stubGlobal("matchMedia", vi.fn(matchMediaStub));
    vi.stubGlobal("React", React);
    vi.stubGlobal("fetch", vi.fn(async (path: string, init: RequestInit = {}) => {
      const method = init.method || "GET";
      requests.push({ path, method, body: init.body });
      if (path === "/api/session") return jsonResponse(session);
      expect(new Headers(init.headers).get("X-Monura-Context")).toBe(session.contextRevision);
      if (path === "/api/modules" && method === "GET") return jsonResponse(manifest);
      if (path === "/api/households/select" && method === "POST") {
        expect(new Headers(init.headers).get("X-Monura-CSRF")).toBe(SESSION.csrfToken);
        const id = JSON.parse(String(init.body)).householdId;
        session = { ...session, activeHousehold: households.find(value => value.id === id)!, contextRevision: `${id}-${requests.length}` };
        return jsonResponse(session);
      }
      if (path === "/api/shopping-lists" && method === "GET") return jsonResponse({ lists: [{ ...PRESERVED_SHOPPING_LIST, name: `Saved ${session.activeHousehold!.name}`, items: [] }] });
      throw new Error(`Unexpected request ${method} ${path}`);
    }));
    window.history.replaceState(null, "", "/#planning");
    render(<MonuraApp initialSession={session} />);
    const user = userEvent.setup();
    await screen.findByRole("heading", { name: "Saved Household A" });
    await user.type(screen.getByRole("textbox", { name: "List name" }), "Private A draft");
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    await user.selectOptions(screen.getByRole("combobox", { name: "Household" }), "b");
    expect(screen.getByRole("textbox", { name: "List name" })).toHaveValue("Private A draft");
    expect(requests.filter(value => value.method === "POST")).toHaveLength(0);
    confirm.mockReturnValue(true);
    await user.selectOptions(screen.getByRole("combobox", { name: "Household" }), "b");
    await screen.findByRole("heading", { name: "Saved Household B" });
    expect(screen.queryByText("Saved Household A")).not.toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "List name" })).toHaveValue("");
    await user.selectOptions(screen.getByRole("combobox", { name: "Household" }), "a");
    await screen.findByRole("heading", { name: "Saved Household A" });
    expect(screen.getByRole("textbox", { name: "List name" })).toHaveValue("");
    expect(confirm).toHaveBeenCalledTimes(2);
    expect(requests.filter(value => value.method === "POST").map(value => value.body)).toEqual(['{"householdId":"b"}', '{"householdId":"a"}']);
  });

  it("loads Planning alone without Pantry, Budget, or the Pantry extension", async () => {
    const { container, requests } = renderMode(["planning"], "planning", {
      "/api/shopping-lists": { lists: [] }
    });

    expect(await screen.findByText("No shopping lists yet.")).toBeInTheDocument();
    await waitFor(() =>
      expect(requestPaths(requests)).toEqual([
        "/api/modules",
        "/api/session",
        "/api/shopping-lists"
      ])
    );

    expectOnlyGetRequests(requests);
    expect(container.querySelector('[data-module="planning"]')).toBeInTheDocument();
    expect(container.querySelector('[data-module="pantry"]')).not.toBeInTheDocument();
    expect(container.querySelector('[data-extension="pantry-planning"]')).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Add pantry item" })).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Reserve pressure" })).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Expiry timeline" })).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Priority items" })).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Current stock" })).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Reusable item catalog" })).not.toBeInTheDocument();
    expect(screen.queryByText("Standardized catalog item")).not.toBeInTheDocument();
    expect(screen.queryByText("Total items")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Restock(?:\s|$)/ })).not.toBeInTheDocument();
    expect(requests.some(({ path }) => moduleForRequest(path) === "pantry")).toBe(false);

    const moduleNavigation = within(screen.getByRole("navigation", { name: "Modules" }));
    expect(moduleNavigation.getByRole("button", { name: "Planning" })).toBeInTheDocument();
    expect(moduleNavigation.queryByRole("button", { name: "Pantry" })).not.toBeInTheDocument();
    expect(moduleNavigation.queryByRole("button", { name: "Budget" })).not.toBeInTheDocument();
  });

  it("loads Pantry alone with exactly the four Pantry reads", async () => {
    const { container, requests } = renderMode(["pantry"], "pantry", {
      "/api/overview": EMPTY_OVERVIEW,
      "/api/zones": { zones: [] },
      "/api/pantry-standard-items": { items: [] },
      "/api/items": { items: [] }
    });

    expect(await screen.findByText(/Create your first storage zone\.|Your pantry is ready for its first item\./)).toBeInTheDocument();
    await waitFor(() =>
      expect(requestPaths(requests)).toEqual([
        "/api/items",
        "/api/modules",
        "/api/overview",
        "/api/pantry-standard-items",
        "/api/session",
        "/api/zones"
      ])
    );

    expectOnlyGetRequests(requests);
    expect(container.querySelector('[data-module="pantry"]')).toBeInTheDocument();
    expect(requests.some(({ path }) => path.startsWith("/api/shopping-"))).toBe(false);
    expect(requests.some(({ path }) => path.startsWith("/api/budget/"))).toBe(false);

    act(() => {
      window.history.replaceState(null, "", "/#zones");
      window.dispatchEvent(new Event("hashchange"));
    });
    expect(screen.getByRole("heading", { name: "Storage zones" })).toBeInTheDocument();

    act(() => {
      window.history.replaceState(null, "", "/#alerts");
      window.dispatchEvent(new Event("hashchange"));
    });
    expect(screen.getByRole("heading", { name: "Current stock" })).toBeInTheDocument();
    expect(window.location.hash).toBe("#pantry");
  });

  it("acknowledges the global Pantry editor request before a module remount", async () => {
    const { container } = renderMode(["pantry", "planning"], "pantry", {
      "/api/overview": EMPTY_OVERVIEW,
      "/api/zones": {
        zones: [
          {
            id: 1,
            name: "Main shelf",
            floor: "Ground floor",
            room: "Kitchen",
            details: "",
            acceptanceMode: "universal",
            createdAt: "2026-07-15T12:00:00Z",
            updatedAt: "2026-07-15T12:00:00Z"
          }
        ]
      },
      "/api/pantry-standard-items": { items: [] },
      "/api/items": { items: [] },
      "/api/shopping-lists": { lists: [] }
    });
    const user = userEvent.setup();

    expect(await screen.findByText(/Create your first storage zone\.|Your pantry is ready for its first item\./)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Add pantry item" }));
    expect(
      screen.getByRole("heading", { name: "Add a storage item" })
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Close editor" }));

    const moduleNavigation = within(screen.getByRole("navigation", { name: "Modules" }));
    await user.click(moduleNavigation.getByRole("button", { name: "Planning" }));
    expect(await screen.findByText("No shopping lists yet.")).toBeInTheDocument();
    await user.click(moduleNavigation.getByRole("button", { name: "Pantry" }));
    expect(await screen.findByText(/Create your first storage zone\.|Your pantry is ready for its first item\./)).toBeInTheDocument();

    expect(container.querySelector(".editor-drawer")).not.toHaveAttribute("open");
    expect(
      screen.queryByRole("heading", { name: "Add a storage item" })
    ).not.toBeInTheDocument();
  });

  it("loads Budget alone and keeps every module request under /api/budget/", async () => {
    const { requests } = renderMode(["budget"], "budget", {
      "/api/budget/dashboard": BUDGET_DASHBOARD,
      "/api/budget/period": BUDGET_PERIOD,
      "/api/budget/yearly": BUDGET_YEAR_OVERVIEW,
      "/api/budget/categories": { categories: [BUDGET_CATEGORY] },
      "/api/budget/items": { items: [] },
      "/api/budget/transactions": { transactions: [] }
    });

    expect(await screen.findByText("Budget structure")).toBeInTheDocument();
    await waitFor(() =>
      expect(
        requests.some(
          ({ path, search }) =>
            path === "/api/budget/yearly" && search.includes("startMonth=1")
        )
      ).toBe(true)
    );

    expectOnlyGetRequests(requests);
    const moduleRequests = requests.filter(
      ({ path }) => path !== "/api/session" && path !== "/api/modules"
    );
    expect(moduleRequests.every(({ path }) => path.startsWith("/api/budget/"))).toBe(true);
    expect([...new Set(moduleRequests.map(({ path }) => path))].sort()).toEqual([
      "/api/budget/categories",
      "/api/budget/dashboard",
      "/api/budget/items",
      "/api/budget/period",
      "/api/budget/transactions",
      "/api/budget/yearly"
    ]);
    expect(requests.filter(({ path }) => path === "/api/session")).toHaveLength(1);
    expect(requests.filter(({ path }) => path === "/api/modules")).toHaveLength(1);
  });

  it("loads Planning plus its Pantry extension when both modules are enabled", async () => {
    const { container, requests } = renderMode(
      ["pantry", "planning"],
      "planning",
      {
        "/api/shopping-lists": { lists: [] },
        "/api/items": { items: [EXTENSION_ITEM] }
      }
    );

    expect(await screen.findByText("No shopping lists yet.")).toBeInTheDocument();
    expect(await screen.findByText("Reserve pressure")).toBeInTheDocument();
    expect(await screen.findByText("Expiry timeline")).toBeInTheDocument();
    await waitFor(() =>
      expect(requestPaths(requests)).toEqual([
        "/api/items",
        "/api/modules",
        "/api/session",
        "/api/shopping-lists"
      ])
    );

    expectOnlyGetRequests(requests);
    expect(container.querySelector('[data-extension="pantry-planning"]')).toBeInTheDocument();
    expect(container.querySelector('[data-module="pantry"]')).not.toBeInTheDocument();
    expect(requests.some(({ path }) => path.startsWith("/api/budget/"))).toBe(false);
  });

  it.each(MODULE_MATRIX)(
    "$name exposes only its enabled launchers, hashes, requests, and integrations",
    async ({ enabledModuleIds }) => {
      const { container, manifest, requests } = renderMode(
        enabledModuleIds,
        "home",
        MATRIX_FIXTURES
      );
      const user = userEvent.setup();

      await waitFor(() => {
        expect(window.location.hash).toBe("#home");
        expect(container.querySelector('[data-module="home"]')).toBeInTheDocument();
      });

      const expectedModuleLabels = manifest.modules.map(({ label }) => label);
      const expectedDestinationLabels = ["Home", ...expectedModuleLabels];
      const moduleNavigation = within(
        screen.getByRole("navigation", { name: "Modules" })
      );
      expect(
        Array.from(moduleNavigation.getAllByRole("button"), (button) =>
          button.textContent?.trim()
        )
      ).toEqual(expectedDestinationLabels);
      expect(
        Array.from(container.querySelectorAll(".module-card h2"), (heading) =>
          heading.textContent?.trim()
        )
      ).toEqual(expectedModuleLabels);

      await user.click(screen.getByRole("button", { name: "Open module launcher" }));
      const launcherPanel = container.querySelector(".launcher-panel");
      expect(launcherPanel).not.toHaveClass("hidden");
      expect(
        Array.from(container.querySelectorAll(".launcher-card h3"), (heading) =>
          heading.textContent?.trim()
        )
      ).toEqual(expectedDestinationLabels);

      expect(requestPaths(requests)).toEqual(["/api/modules", "/api/session"]);
      expect(manifest.extensions.map(({ id }) => id)).toEqual(
        enabledModuleIds.includes("pantry") && enabledModuleIds.includes("planning")
          ? ["pantry-planning"]
          : []
      );

      for (const moduleId of manifest.enabledModuleIds) {
        requests.length = 0;
        navigateToHash(moduleId);
        await waitForModule(container, moduleId);
        expect(window.location.hash).toBe(`#${moduleId}`);

        const expectedPaths = [...MODULE_REQUEST_PATHS[moduleId]];
        if (
          moduleId === "planning" &&
          enabledModuleIds.includes("pantry")
        ) {
          expectedPaths.push("/api/items");
        }
        await waitFor(() =>
          expect([...new Set(requestPaths(requests))]).toEqual(expectedPaths.sort())
        );
        expectOnlyGetRequests(requests);
        expectNoDisabledModuleRequests(requests, enabledModuleIds);

        if (moduleId === "planning") {
          const integrationExpected = enabledModuleIds.includes("pantry");
          expect(
            container.querySelector('[data-extension="pantry-planning"]') !== null
          ).toBe(integrationExpected);
          expect(
            screen.queryByRole("heading", { name: "Reserve pressure" }) !== null
          ).toBe(integrationExpected);
          expect(
            screen.queryByRole("heading", { name: "Expiry timeline" }) !== null
          ).toBe(integrationExpected);
          expect(requests.some(({ path }) => path === "/api/items")).toBe(
            integrationExpected
          );
        }
      }

      for (const moduleId of MODULE_IDS.filter(
        (candidate) => !enabledModuleIds.includes(candidate)
      )) {
        requests.length = 0;
        navigateToHash(moduleId);
        await waitFor(() => {
          expect(window.location.hash).toBe("#home");
          expect(container.querySelector('[data-module="home"]')).toBeInTheDocument();
        });
        expect(requests).toEqual([]);
        expect(container.querySelector(`[data-module="${moduleId}"]`)).not.toBeInTheDocument();
      }
    }
  );

  it.each([
    {
      name: "Planning -> add Pantry -> disable Pantry",
      stages: [
        { enabledModuleIds: ["planning"] as ModuleId[], activeModuleId: "planning" as ModuleId },
        {
          enabledModuleIds: ["pantry", "planning"] as ModuleId[],
          activeModuleId: "planning" as ModuleId
        },
        { enabledModuleIds: ["planning"] as ModuleId[], activeModuleId: "planning" as ModuleId }
      ]
    },
    {
      name: "Pantry -> add Planning -> disable Pantry",
      stages: [
        { enabledModuleIds: ["pantry"] as ModuleId[], activeModuleId: "pantry" as ModuleId },
        {
          enabledModuleIds: ["pantry", "planning"] as ModuleId[],
          activeModuleId: "planning" as ModuleId
        },
        { enabledModuleIds: ["planning"] as ModuleId[], activeModuleId: "planning" as ModuleId }
      ]
    }
  ])("keeps standalone Planning data through $name", async ({ stages }) => {
    let observedPlanningStages = 0;

    for (const { enabledModuleIds, activeModuleId } of stages) {
      const { container, requests } = renderMode(enabledModuleIds, activeModuleId, {
        ...MATRIX_FIXTURES,
        "/api/shopping-lists": { lists: [PRESERVED_SHOPPING_LIST] },
        "/api/items": { items: [EXTENSION_ITEM] }
      });

      if (activeModuleId === "pantry") {
        expect(await screen.findByRole("heading", { name: "Rice" })).toBeInTheDocument();
        expect(requests.some(({ path }) => path.startsWith("/api/shopping-"))).toBe(false);
      } else {
        observedPlanningStages += 1;
        expect(
          await screen.findByRole("button", { name: /Deployment groceries/ })
        ).toBeInTheDocument();
        expect(screen.getByText("Oat milk")).toBeInTheDocument();

        const pantryEnabled = enabledModuleIds.includes("pantry");
        if (pantryEnabled) {
          expect(await screen.findByText("Reserve pressure")).toBeInTheDocument();
          expect(await screen.findByText("Expiry timeline")).toBeInTheDocument();
        } else {
          expect(container.querySelector('[data-extension="pantry-planning"]')).not.toBeInTheDocument();
          expect(screen.queryByText("Reserve pressure")).not.toBeInTheDocument();
          expect(screen.queryByText("Expiry timeline")).not.toBeInTheDocument();
          expect(requests.some(({ path }) => moduleForRequest(path) === "pantry")).toBe(false);
        }
        expect(requests.some(({ path }) => path === "/api/items")).toBe(pantryEnabled);
      }

      expectNoDisabledModuleRequests(requests, enabledModuleIds);
      resetTransitionStage();
    }

    expect(observedPlanningStages).toBeGreaterThanOrEqual(2);
  });

  it("preserves a deep link that is enabled by the revalidated manifest", async () => {
    const { container, requests } = renderMode(
      ["budget"],
      "budget",
      {
        "/api/budget/dashboard": BUDGET_DASHBOARD,
        "/api/budget/period": BUDGET_PERIOD,
        "/api/budget/yearly": BUDGET_YEAR_OVERVIEW,
        "/api/budget/categories": { categories: [BUDGET_CATEGORY] },
        "/api/budget/items": { items: [] },
        "/api/budget/transactions": { transactions: [] }
      }
    );

    expect(await screen.findByText("Budget structure")).toBeInTheDocument();
    expect(window.location.hash).toBe("#budget");
    expect(container.querySelector('[data-module="budget"]')).toBeInTheDocument();
    expect(requests.some(({ path }) => path.startsWith("/api/shopping-"))).toBe(false);
  });

  it("does not mount a stale deep-linked module before manifest revalidation", async () => {
    const { container, requests } = renderMode(
      ["planning"],
      "budget"
    );

    await waitFor(() => {
      expect(window.location.hash).toBe("#home");
      expect(container.querySelector('[data-module="home"]')).toBeInTheDocument();
    });

    expect(requestPaths(requests)).toEqual(["/api/modules", "/api/session"]);
    expect(requests.some(({ path }) => path.startsWith("/api/budget/"))).toBe(false);
  });

  it("keeps the workspace closed when manifest revalidation fails", async () => {
    const manifest = resolveEffectiveModuleManifest(["planning"]);
    const requests: RecordedRequest[] = [];
    vi.stubGlobal("matchMedia", vi.fn(matchMediaStub));
    vi.stubGlobal("React", React);
    window.history.replaceState(null, "", "/#planning");
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
        const rawUrl =
          typeof input === "string"
            ? input
            : input instanceof URL
              ? input.toString()
              : input.url;
        const url = new URL(rawUrl, "http://localhost");
        const method = (init?.method || "GET").toUpperCase();
        requests.push({ method, path: url.pathname, search: url.search });

        if (method !== "GET") {
          throw new Error(`Unexpected request: ${method} ${url.pathname}`);
        }
        if (url.pathname === "/api/session") return jsonResponse(SESSION);
        if (url.pathname === "/api/modules") {
          return new Response(JSON.stringify({ error: "Manifest unavailable." }), {
            status: 503,
            statusText: "Service Unavailable",
            headers: { "Content-Type": "application/json" }
          });
        }
        if (url.pathname === "/api/shopping-lists") return jsonResponse({ lists: [] });
        throw new Error(`Unexpected request: GET ${url.pathname}`);
      })
    );

    const { container } = render(
      <MonuraApp initialSession={SESSION} />
    );

    expect(await screen.findByRole("heading", { name: "Household access needs attention" })).toBeInTheDocument();
    expect(window.location.hash).toBe("#planning");
    expect(container.querySelector('[data-module="planning"]')).not.toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("Manifest unavailable.");
    expect(requestPaths(requests)).toEqual(["/api/modules", "/api/session"]);
  });

  it.each(["pantry", "zones", "budget"])(
    "canonicalizes disabled #%s to #home without starting a module request",
    async (hash) => {
      const { container, requests } = renderMode(["planning"], hash);

      await waitFor(() => {
        expect(window.location.hash).toBe("#home");
        expect(container.querySelector('[data-module="home"]')).toBeInTheDocument();
        expect(requestPaths(requests)).toEqual(["/api/modules", "/api/session"]);
      });

      expectOnlyGetRequests(requests);
      expect(container.querySelector('[data-module="pantry"]')).not.toBeInTheDocument();
      expect(container.querySelector('[data-module="budget"]')).not.toBeInTheDocument();
    }
  );
});
