// @vitest-environment jsdom

import "@testing-library/jest-dom/vitest";

import React from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { BudgetApp } from "@/components/modules/budget/budget-app";
import { createHouseholdApiClient } from "@/lib/client/api-client";
import type {
  BudgetCategory,
  BudgetDashboard,
  BudgetScenario,
  BudgetYearOverview,
  UserProfile
} from "@/lib/types";

type DeferredRequest = {
  init: RequestInit;
  method: string;
  url: URL;
  resolve: (payload: unknown, status?: number) => void;
};

const TEST_USER: UserProfile = {
  username: "budget-race-tester",
  displayName: "Budget Race Tester",
  email: "budget-race-tester@example.com"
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

beforeEach(() => {
  vi.stubGlobal("React", React);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function createDeferredFetch(requests: DeferredRequest[]) {
  return vi.fn(
    (input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> =>
      new Promise((resolve) => {
        const rawUrl =
          typeof input === "string"
            ? input
            : input instanceof URL
              ? input.toString()
              : input.url;
        requests.push({
          init,
          method: (init.method || (input instanceof Request ? input.method : "GET")).toUpperCase(),
          url: new URL(rawUrl, "http://localhost"),
          resolve: (payload, status = 200) =>
            resolve(
              new Response(JSON.stringify(payload), {
                status,
                headers: { "Content-Type": "application/json" }
              })
            )
        });
      })
  );
}

function dashboard(
  month: string,
  scenario: BudgetScenario,
  periodStart: string,
  periodEnd: string
): BudgetDashboard {
  return {
    month,
    periodStart,
    periodEnd,
    scenario,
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
}

function yearOverview(year: number, scenario: BudgetScenario): BudgetYearOverview {
  return {
    year,
    startMonth: 1,
    endMonth: 12,
    scenario,
    currency: "CHF",
    periodStart: `${year}-01-01`,
    periodEnd: `${year}-12-31`,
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
}

async function resolveCurrentPeriodRequest(
  requests: DeferredRequest[],
  period = {
    month: "2026-07",
    startDate: "2026-06-25",
    endDate: "2026-07-24"
  }
): Promise<void> {
  await waitFor(() => expect(requests).toHaveLength(1));
  expect(requests[0]?.url.pathname).toBe("/api/budget/period");
  expect(requests[0]?.url.searchParams.get("date")).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  await act(async () => {
    requests[0]?.resolve({ period });
    await Promise.resolve();
  });
  await waitFor(() => expect(requests).toHaveLength(6));
}

async function resolveRefreshBatch(
  requests: DeferredRequest[],
  offset: number,
  values: {
    month: string;
    year: number;
    scenario: BudgetScenario;
    periodStart: string;
    periodEnd: string;
    categories?: BudgetCategory[];
  }
): Promise<void> {
  const batch = requests.slice(offset, offset + 5);
  expect(batch).toHaveLength(5);

  await act(async () => {
    for (const request of batch) {
      switch (request.url.pathname) {
        case "/api/budget/dashboard":
          request.resolve(
            dashboard(
              values.month,
              values.scenario,
              values.periodStart,
              values.periodEnd
            )
          );
          break;
        case "/api/budget/yearly":
          request.resolve(yearOverview(values.year, values.scenario));
          break;
        case "/api/budget/categories":
          request.resolve({ categories: values.categories ?? [BUDGET_CATEGORY] });
          break;
        case "/api/budget/items":
          request.resolve({ items: [] });
          break;
        case "/api/budget/transactions":
          request.resolve({ transactions: [] });
          break;
        default:
          throw new Error(`Unexpected refresh request: ${request.url.pathname}`);
      }
    }
    await Promise.resolve();
  });
}

async function finishInitialLoad(requests: DeferredRequest[], categories?: BudgetCategory[]): Promise<void> {
  await resolveCurrentPeriodRequest(requests);
  await resolveRefreshBatch(requests, 1, {
    month: "2026-07",
    year: 2026,
    scenario: "current",
    periodStart: "2026-06-25",
    periodEnd: "2026-07-24",
    categories
  });

  await waitFor(() => expect(requests).toHaveLength(11));
  await resolveRefreshBatch(requests, 6, {
    month: "2026-07",
    year: 2026,
    scenario: "current",
    periodStart: "2026-06-25",
    periodEnd: "2026-07-24",
    categories
  });
  await screen.findByText("25 Jun 2026 – 24 Jul 2026");
}

describe("Budget request lifecycle", () => {
  it("downloads JSON and CSV through the mounted household client and revokes temporary URLs", async () => {
    const requests: DeferredRequest[] = [];
    const deferred = createDeferredFetch(requests);
    const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => String(input).includes("/api/budget/export")
      ? Promise.resolve(new Response(String(input).includes("csv") ? "date,amount\n2026-07-10,500" : '{"currency":"CHF"}'))
      : deferred(input, init));
    vi.stubGlobal("fetch", fetchMock);
    const createObjectURL = vi.fn(() => "blob:synthetic-export"), revokeObjectURL = vi.fn();
    vi.stubGlobal("URL", class extends URL { static createObjectURL = createObjectURL; static revokeObjectURL = revokeObjectURL; });
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    render(<BudgetApp initialUser={TEST_USER} embedded apiClient={createHouseholdApiClient({ contextRevision: "rendered-a", csrfToken: "synthetic" })} />);
    await finishInitialLoad(requests);
    fireEvent.click(screen.getByRole("tab", { name: "Settings" }));
    for (const format of ["JSON", "CSV"]) {
      fireEvent.click(screen.getByRole("button", { name: `${format} Export` }));
      await waitFor(() => expect(click).toHaveBeenCalledTimes(format === "JSON" ? 1 : 2));
    }
    expect(revokeObjectURL).toHaveBeenCalledTimes(2);
    for (const [, init] of fetchMock.mock.calls) expect(new Headers(init?.headers).get("X-Monura-Context")).toBe("rendered-a");
    expect(screen.queryByRole("link", { name: "CSV Export" })).not.toBeInTheDocument();
  });

  it("aborts a pending export on unmount and ignores a late download response", async () => {
    const requests: DeferredRequest[] = [];
    vi.stubGlobal("fetch", createDeferredFetch(requests));
    let complete!: (blob: Blob) => void;
    const download = vi.fn((_url: string, _options?: RequestInit) => new Promise<Blob>(resolve => { complete = resolve; }));
    const client = Object.assign(createHouseholdApiClient({ contextRevision: "a", csrfToken: "synthetic" }), { download });
    const createObjectURL = vi.fn();
    vi.stubGlobal("URL", class extends URL { static createObjectURL = createObjectURL; });
    const { unmount } = render(<BudgetApp initialUser={TEST_USER} embedded apiClient={client} />);
    await finishInitialLoad(requests);
    fireEvent.click(screen.getByRole("tab", { name: "Settings" }));
    fireEvent.click(screen.getByRole("button", { name: "CSV Export" }));
    const signal = download.mock.calls[0][1]!.signal!;
    unmount(); expect(signal.aborted).toBe(true);
    await act(async () => { complete(new Blob(["late"])); });
    expect(createObjectURL).not.toHaveBeenCalled();
  });

  it("offers optional inline setup and changes views without extra module requests", async () => {
    const requests: DeferredRequest[] = [];
    vi.stubGlobal("fetch", createDeferredFetch(requests));
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    render(<BudgetApp initialUser={TEST_USER} embedded />);
    await finishInitialLoad(requests, []);

    expect(confirm).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Set up my budget" })).toBeVisible();
    expect(screen.getByRole("tabpanel", { name: "Overview" })).toBeVisible();
    fireEvent.click(screen.getByRole("tab", { name: "Transactions" }));
    expect(screen.getByRole("tabpanel", { name: "Transactions" })).toBeVisible();
    expect(screen.queryByRole("tabpanel", { name: "Overview" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("tab", { name: "Settings" }));
    expect(screen.getByRole("button", { name: "Save start" })).toBeVisible();
    expect(requests).toHaveLength(11);
    expect(requests.every(request => request.method === "GET")).toBe(true);
  });

  it("loads the budget month containing today according to its configured start date", async () => {
    const requests: DeferredRequest[] = [];
    vi.stubGlobal("fetch", createDeferredFetch(requests));

    render(<BudgetApp initialUser={TEST_USER} embedded />);
    await resolveCurrentPeriodRequest(requests, {
      month: "2026-08",
      startDate: "2026-07-24",
      endDate: "2026-08-24"
    });

    expect(screen.getByLabelText("Budget month (ending month)")).toHaveValue("2026-08");
    expect(
      requests.find(({ url }) => url.pathname === "/api/budget/dashboard")?.url.searchParams.get("month")
    ).toBe("2026-08");
    expect(
      requests.find(({ url }) => url.pathname === "/api/budget/transactions")?.url.searchParams.get("month")
    ).toBe("2026-08");
  });

  it("uses the shared request defaults and aborts an active refresh on unmount", async () => {
    const requests: DeferredRequest[] = [];
    vi.stubGlobal("fetch", createDeferredFetch(requests));

    const view = render(<BudgetApp initialUser={TEST_USER} embedded />);
    await resolveCurrentPeriodRequest(requests);

    for (const request of requests.slice(1)) {
      expect(request.method).toBe("GET");
      expect(request.init.cache).toBe("no-store");
      expect(new Headers(request.init.headers).has("Content-Type")).toBe(false);
      expect(request.init.signal).toBeInstanceOf(AbortSignal);
      expect(request.init.signal?.aborted).toBe(false);
    }

    view.unmount();
    expect(requests.every((request) => request.init.signal?.aborted)).toBe(true);
  });

  it("aborts every peer request when one refresh request fails", async () => {
    const requests: DeferredRequest[] = [];
    vi.stubGlobal("fetch", createDeferredFetch(requests));

    const view = render(<BudgetApp initialUser={TEST_USER} embedded />);
    await resolveCurrentPeriodRequest(requests);
    const failedRequest = requests.find(
      ({ url }) => url.pathname === "/api/budget/dashboard"
    );
    expect(failedRequest).toBeDefined();

    await act(async () => {
      failedRequest?.resolve({ error: "Dashboard unavailable." }, 503);
      await Promise.resolve();
    });

    expect(await screen.findByText("Could not load Budget.")).toBeInTheDocument();
    expect(screen.getByText("Dashboard unavailable.")).toBeInTheDocument();
    expect(requests.every(({ init }) => init.signal?.aborted)).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: "Retry Budget" }));
    await waitFor(() => expect(requests).toHaveLength(11));
    expect(requests.slice(6).every(({ init }) => !init.signal?.aborted)).toBe(true);

    view.unmount();
    expect(requests.slice(6).every(({ init }) => init.signal?.aborted)).toBe(true);
  });

  it("commits only the latest month, year, and scenario refresh", async () => {
    const requests: DeferredRequest[] = [];
    vi.stubGlobal("fetch", createDeferredFetch(requests));
    vi.spyOn(window, "confirm").mockReturnValue(false);

    render(<BudgetApp initialUser={TEST_USER} embedded />);
    await finishInitialLoad(requests);

    fireEvent.change(screen.getByLabelText("Budget month (ending month)"), {
      target: { value: "2026-08" }
    });
    await waitFor(() => expect(requests).toHaveLength(16));

    fireEvent.click(screen.getByRole("tab", { name: "Annual overview" }));
    fireEvent.change(screen.getByLabelText("Overview year"), {
      target: { value: "2027" }
    });
    await waitFor(() => expect(requests).toHaveLength(21));

    fireEvent.click(screen.getByRole("button", { name: "Target plan" }));
    await waitFor(() => expect(requests).toHaveLength(26));

    await resolveRefreshBatch(requests, 21, {
      month: "2026-08",
      year: 2027,
      scenario: "target",
      periodStart: "2026-08-05",
      periodEnd: "2026-09-04"
    });
    await screen.findByText("5 Aug 2026 – 4 Sept 2026");

    await resolveRefreshBatch(requests, 11, {
      month: "1999-01",
      year: 1999,
      scenario: "current",
      periodStart: "1999-01-01",
      periodEnd: "1999-01-31"
    });
    await resolveRefreshBatch(requests, 16, {
      month: "2000-02",
      year: 2000,
      scenario: "current",
      periodStart: "2000-02-01",
      periodEnd: "2000-02-29"
    });

    expect(screen.getByText("5 Aug 2026 – 4 Sept 2026")).toBeInTheDocument();
    expect(screen.queryByText(/1999-01-01|2000-02-01/)).not.toBeInTheDocument();
  });

  it("refreshes a completed mutation with the latest selection and aborts mutations on unmount", async () => {
    const requests: DeferredRequest[] = [];
    vi.stubGlobal("fetch", createDeferredFetch(requests));
    vi.spyOn(window, "confirm").mockReturnValue(false);

    const view = render(<BudgetApp initialUser={TEST_USER} embedded />);
    await finishInitialLoad(requests);

    fireEvent.click(screen.getByRole("tab", { name: "Settings" }));
    fireEvent.click(screen.getByRole("button", { name: "Save start" }));
    await waitFor(() => expect(requests).toHaveLength(12));
    const mutation = requests[11];
    expect(mutation.method).toBe("PATCH");
    expect(mutation.url.pathname).toBe("/api/budget/period");
    expect(mutation.url.searchParams.get("month")).toBe("2026-07");

    fireEvent.change(screen.getByLabelText("Budget month (ending month)"), {
      target: { value: "2026-08" }
    });
    await waitFor(() => expect(requests).toHaveLength(17));
    await resolveRefreshBatch(requests, 12, {
      month: "2026-08",
      year: 2026,
      scenario: "current",
      periodStart: "2026-07-25",
      periodEnd: "2026-08-24"
    });

    await act(async () => {
      mutation.resolve({ startDate: "2026-06-25" });
      await Promise.resolve();
    });
    await waitFor(() => expect(requests).toHaveLength(22));

    const mutationRefresh = requests.slice(17, 22);
    expect(
      mutationRefresh.find(({ url }) => url.pathname === "/api/budget/dashboard")?.url.searchParams.get(
        "month"
      )
    ).toBe("2026-08");
    expect(
      mutationRefresh.find(({ url }) => url.pathname === "/api/budget/transactions")?.url.searchParams.get(
        "month"
      )
    ).toBe("2026-08");

    await resolveRefreshBatch(requests, 17, {
      month: "2026-08",
      year: 2026,
      scenario: "current",
      periodStart: "2026-07-25",
      periodEnd: "2026-08-24"
    });
    await screen.findByText("Budget month start updated.");

    fireEvent.click(screen.getByRole("button", { name: "Save start" }));
    await waitFor(() => expect(requests).toHaveLength(23));
    const pendingMutation = requests[22];
    expect(pendingMutation.method).toBe("PATCH");
    expect(pendingMutation.init.signal?.aborted).toBe(false);

    view.unmount();
    expect(pendingMutation.init.signal?.aborted).toBe(true);
  });
});
