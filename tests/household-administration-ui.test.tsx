// @vitest-environment jsdom
import React from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { HouseholdAdministration } from "@/components/household-administration";
import type { AdminHousehold, AdminHouseholdList } from "@/lib/administration-types";

const a: AdminHousehold = { id: "a", name: "Household A", active: true, moduleIds: [], members: [], revision: "revision-a" };
const b: AdminHousehold = { ...a, id: "b", name: "Household B", revision: "revision-b" };
const initial: AdminHouseholdList = { households: [a, b], modules: [
  { id: "planning", label: "Planning", globallyEnabled: true }, { id: "budget", label: "Budget", globallyEnabled: false }
], next: null, directoryConfigured: true };
const fetchMock = vi.fn<typeof fetch>();
beforeEach(() => {
  fetchMock.mockReset().mockImplementation(async url => Response.json(String(url).endsWith("/a") ? a : String(url).endsWith("/b") ? b : initial));
  vi.stubGlobal("fetch", fetchMock); vi.spyOn(window, "confirm").mockReturnValue(true);
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
async function openA() {
  fireEvent.click(screen.getByRole("button", { name: "Household A" }));
  await screen.findByRole("heading", { name: "Manage Household A" });
}
function requestBody(call: [RequestInfo | URL, RequestInit?]) { return JSON.parse(String(call[1]?.body)); }
function mutations() { return fetchMock.mock.calls.filter(([, options]) => options?.method && options.method !== "GET"); }

it("creates a household with an explicitly empty module selection and no domain requests", async () => {
  fetchMock.mockImplementation(async (url, options) => options?.method === "POST" ? Response.json({ ...a, id: "new", name: "New home" }) : Response.json(initial));
  render(<HouseholdAdministration initial={initial} csrfToken="synthetic-csrf" />);
  expect(fetchMock).not.toHaveBeenCalled();
  expect(screen.getByLabelText(/Budget — temporarily disabled/)).toBeTruthy();
  fireEvent.change(screen.getByLabelText("New household name"), { target: { value: "New home" } });
  fireEvent.change(screen.getByLabelText("Reason for creation"), { target: { value: "Explicit empty household" } });
  fireEvent.click(screen.getByRole("button", { name: "Create household" }));
  await screen.findByRole("heading", { name: "Manage New home" });
  expect(mutations()).toHaveLength(1);
  expect(requestBody(mutations()[0])).toEqual({ name: "New home", moduleIds: [], reason: "Explicit empty household" });
  expect(new Headers(mutations()[0][1]?.headers).get("X-Monura-CSRF")).toBe("synthetic-csrf");
  expect(fetchMock.mock.calls.every(([url]) => String(url).startsWith("/api/admin/"))).toBe(true);
});

it("preserves the draft on conflict, never retries and discards it only on explicit reload", async () => {
  fetchMock.mockImplementation(async (url, options) => options?.method === "PATCH"
    ? Response.json({ error: "Household changed; review the current state." }, { status: 409 })
    : Response.json(String(url).endsWith("/a") ? a : initial));
  render(<HouseholdAdministration initial={initial} csrfToken="synthetic-csrf" />);
  await openA();
  fireEvent.change(screen.getByLabelText("Household name"), { target: { value: "My unsaved draft" } });
  fireEvent.change(screen.getByLabelText("Reason for administrative change"), { target: { value: "Rename explicitly" } });
  fireEvent.click(screen.getByRole("button", { name: "Rename household" }));
  await screen.findByRole("alert");
  expect((screen.getByLabelText("Household name") as HTMLInputElement).value).toBe("My unsaved draft");
  expect(mutations()).toHaveLength(1); expect(requestBody(mutations()[0]).revision).toBe("revision-a");
  fireEvent.click(screen.getByRole("button", { name: "Reload household (discard changes)" }));
  await waitFor(() => expect((screen.getByLabelText("Household name") as HTMLInputElement).value).toBe("Household A"));
  expect(screen.queryByRole("alert")).toBeNull(); expect(mutations()).toHaveLength(1);
});

it("searches before granting and submits only the reviewed exact user ID", async () => {
  fetchMock.mockImplementation(async (url, options) => String(url).includes("/directory/users?")
    ? Response.json({ users: [{ subject: "exact-subject", username: "synthetic-user", displayName: "", email: "synthetic@example.invalid", enabled: true }], next: null })
    : Response.json(String(url).endsWith("/a") ? a : options?.method === "POST" ? { changed: true } : initial));
  render(<HouseholdAdministration initial={initial} csrfToken="synthetic-csrf" />); await openA();
  fireEvent.change(screen.getByLabelText("Search users"), { target: { value: "synthetic" } });
  fireEvent.click(screen.getByRole("button", { name: "Search Keycloak" }));
  fireEvent.click(await screen.findByRole("radio"));
  expect(mutations()).toHaveLength(0);
  fireEvent.change(screen.getByLabelText("Reason for administrative change"), { target: { value: "Explicit assignment" } });
  fireEvent.click(screen.getByRole("button", { name: "Assign selected user" }));
  await waitFor(() => expect(mutations()).toHaveLength(1));
  expect(window.confirm).toHaveBeenCalledWith(expect.stringContaining("exact-subject"));
  expect(requestBody(mutations()[0])).toEqual({ subject: "exact-subject", revision: "revision-a", reason: "Explicit assignment" });
  expect(mutations()[0][0]).toBe("/api/admin/households/a/memberships");
});

it("keeps revocation available when directory access is unconfigured", async () => {
  fetchMock.mockImplementation(async url => Response.json(String(url).includes("?first=") ? initial : { ...a, members: [{ identityId: "member", subject: "exact-subject", issuer: "https://identity.invalid", identityActive: true, self: false }] }));
  render(<HouseholdAdministration initial={{ ...initial, directoryConfigured: false }} csrfToken="synthetic-csrf" />); await openA();
  expect((screen.getByRole("button", { name: "Search Keycloak" }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.change(screen.getByLabelText("Reason for administrative change"), { target: { value: "Revoke household A only" } });
  fireEvent.click(screen.getByRole("button", { name: "Remove access" }));
  await waitFor(() => expect(mutations()).toHaveLength(1));
  expect(mutations()[0][0]).toBe("/api/admin/households/a/memberships/member");
  expect(mutations()[0][1]?.method).toBe("DELETE");
});

it("does not render a late A response over a subsequently selected B", async () => {
  let resolveA!: (response: Response) => void;
  fetchMock.mockImplementation(async url => String(url).endsWith("/a") ? new Promise(resolve => { resolveA = resolve; }) : Response.json(b));
  render(<HouseholdAdministration initial={initial} csrfToken="synthetic-csrf" />);
  fireEvent.click(screen.getByRole("button", { name: "Household A" }));
  fireEvent.click(screen.getByRole("button", { name: "Household B" }));
  await screen.findByRole("heading", { name: "Manage Household B" });
  resolveA(Response.json(a));
  await waitFor(() => expect(screen.queryByRole("heading", { name: "Manage Household A" })).toBeNull());
});

it("does not retarget or reopen A when its admitted write completes after opening B", async () => {
  let finish!: (response: Response) => void;
  fetchMock.mockImplementation(async (url, options) => options?.method === "PATCH" ? new Promise(resolve => { finish = resolve; })
    : Response.json(String(url).endsWith("/a") ? a : String(url).endsWith("/b") ? b : initial));
  render(<HouseholdAdministration initial={initial} csrfToken="synthetic-csrf" />); await openA();
  fireEvent.change(screen.getByLabelText("Reason for administrative change"), { target: { value: "A only" } });
  fireEvent.click(screen.getByRole("button", { name: "Rename household" }));
  fireEvent.click(screen.getByRole("button", { name: "Household B" }));
  await screen.findByRole("heading", { name: "Manage Household B" });
  finish(Response.json({ ...a, revision: "new-a" }));
  await waitFor(() => expect(fetchMock.mock.calls.some(([url]) => String(url).includes("?first="))).toBe(true));
  expect(mutations()[0][0]).toBe("/api/admin/households/a");
  expect(within(screen.getByRole("main")).getByRole("heading", { name: "Manage Household B" })).toBeTruthy();
});
