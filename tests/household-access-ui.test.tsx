// @vitest-environment jsdom
import React from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { HouseholdAccess } from "@/components/household-access";
import type { HouseholdSessionPayload } from "@/lib/types";

const initial: HouseholdSessionPayload = {
  authenticated: true, user: { username: "synthetic", displayName: "Synthetic User", email: "synthetic@example.invalid" },
  logoutUrl: "/auth/logout", households: [{ id: "a", name: "Household A" }, { id: "b", name: "Household B" }],
  activeHousehold: null, contextRevision: "revision-a", csrfToken: "synthetic-csrf", isInstanceAdmin: false
};
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it("shows a no-household state and logout without loading domain data", () => {
  const fetchMock = vi.fn(); vi.stubGlobal("fetch", fetchMock);
  render(<HouseholdAccess initialSession={{ ...initial, households: [], isInstanceAdmin: true }} />);
  expect(screen.getByRole("heading", { name: "No household assigned" })).toBeTruthy();
  expect(screen.getByRole("link", { name: "Sign out" }).getAttribute("href")).toBe("/auth/logout");
  expect(screen.getByText(/You are an instance administrator/)).toBeTruthy();
  expect(fetchMock).not.toHaveBeenCalled();
});

it("lists explicit choices and posts the rendered revision and CSRF token without retrying stale selections", async () => {
  const fetchMock = vi.fn(async (url: string) => url === "/api/households/select"
    ? Response.json({ error: "Changed" }, { status: 409 })
    : Response.json({ ...initial, contextRevision: "revision-b" }));
  vi.stubGlobal("fetch", fetchMock);
  render(<HouseholdAccess initialSession={initial} />);
  expect(fetchMock).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Household B" }));
  await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("choose again"));
  const calls = fetchMock.mock.calls as unknown as [string, RequestInit][];
  expect(calls.map(([url]) => url)).toEqual(["/api/households/select", "/api/households"]);
  expect(JSON.parse(calls[0][1].body as string)).toEqual({ householdId: "b" });
  expect(new Headers(calls[0][1].headers).get("X-Monura-Context")).toBe("revision-a");
  expect(new Headers(calls[0][1].headers).get("X-Monura-CSRF")).toBe("synthetic-csrf");
});

it("shows the selected household without mounting unconverted module clients", () => {
  const fetchMock = vi.fn(); vi.stubGlobal("fetch", fetchMock);
  render(<HouseholdAccess initialSession={{ ...initial, activeHousehold: initial.households[0] }} workspace />);
  expect(screen.getByRole("heading", { name: "Household A" })).toBeTruthy();
  expect(screen.getByText(/Module access is not enabled/)).toBeTruthy();
  expect(fetchMock).not.toHaveBeenCalled();
});

it("keeps a household with no available modules on Home, distinct from having no household", () => {
  const fetchMock = vi.fn(); vi.stubGlobal("fetch", fetchMock);
  render(<HouseholdAccess initialSession={{ ...initial, activeHousehold: initial.households[0] }} workspace noModules />);
  expect(screen.getByText("Home")).toBeTruthy();
  expect(screen.getByRole("heading", { name: "No modules available" })).toBeTruthy();
  expect(screen.queryByText("No household assigned")).toBeNull();
  expect(screen.queryByRole("link", { name: "Administration" })).toBeNull();
  expect(fetchMock).not.toHaveBeenCalled();
});

it("offers the independent administration entry even without household membership", () => {
  render(<HouseholdAccess initialSession={{ ...initial, households: [], isInstanceAdmin: true }} />);
  expect(screen.getByRole("link", { name: "Administration" }).getAttribute("href")).toBe("/admin");
});
