// @vitest-environment jsdom
import React from "react";
import { renderToString } from "react-dom/server";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { HouseholdAccess } from "@/components/household-access";
import type { HouseholdSessionPayload } from "@/lib/types";

const initial: HouseholdSessionPayload = {
  authenticated: true, user: { username: "synthetic", displayName: "Synthetic User", email: "synthetic@example.invalid" },
  logoutUrl: "/auth/logout", households: [{ id: "a", name: "Household A" }, { id: "b", name: "Household B" }],
  activeHousehold: null, contextRevision: "revision-a", csrfToken: "synthetic-csrf", isInstanceAdmin: false
};
beforeEach(() => { vi.stubGlobal("BroadcastChannel", undefined); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it("keeps server-rendered choices disabled until client handlers are ready", () => {
  const markup = document.createElement("div");
  markup.innerHTML = renderToString(<HouseholdAccess initialSession={initial} />);
  expect([...markup.querySelectorAll("button")].every(button => button.disabled)).toBe(true);
  render(<HouseholdAccess initialSession={initial} />);
  expect((screen.getByRole("button", { name: "Household A" }) as HTMLButtonElement).disabled).toBe(false);
});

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

it("shows the current selection among explicit household choices without loading domain data", () => {
  const fetchMock = vi.fn(); vi.stubGlobal("fetch", fetchMock);
  render(<HouseholdAccess initialSession={{ ...initial, activeHousehold: initial.households[0] }} />);
  expect(screen.getByRole("heading", { name: "Choose your household" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Household A (current)" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Household B" })).toBeTruthy();
  expect(fetchMock).not.toHaveBeenCalled();
});

it("offers the independent administration entry even without household membership", () => {
  render(<HouseholdAccess initialSession={{ ...initial, households: [], isInstanceAdmin: true }} />);
  expect(screen.getByRole("link", { name: "Administration" }).getAttribute("href")).toBe("/admin");
});
