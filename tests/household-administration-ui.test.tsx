// @vitest-environment jsdom
import React from "react";
import { cleanup, fireEvent, render as renderView, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { HouseholdAdministration } from "@/components/household-administration";
import { ThemeProvider } from "@/components/theme-provider";
import type { AdminHousehold, AdminHouseholdList } from "@/lib/administration-types";

const a: AdminHousehold = { id: "a", name: "Household A", active: true, moduleIds: [], members: [], revision: "revision-a" };
const b: AdminHousehold = { ...a, id: "b", name: "Household B", revision: "revision-b" };
const initial: AdminHouseholdList = { households: [a, b], modules: [
  { id: "planning", label: "Planning", globallyEnabled: true }, { id: "budget", label: "Budget", globallyEnabled: false }
], next: null, directoryConfigured: true };
function render(element: React.ReactElement) { return renderView(<ThemeProvider>{element}</ThemeProvider>); }
const fetchMock = vi.fn<typeof fetch>();
beforeEach(() => {
  fetchMock.mockReset().mockImplementation(async url => Response.json(String(url).endsWith("/a") ? a : String(url).endsWith("/b") ? b : initial));
  vi.stubGlobal("fetch", fetchMock); vi.spyOn(window, "confirm").mockReturnValue(true);
  vi.stubGlobal("matchMedia", vi.fn(() => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() })));
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
async function openA() {
  fireEvent.click(screen.getByRole("button", { name: "Household A" }));
  await screen.findByRole("heading", { name: "Manage Household A" });
}
function requestBody(call: [RequestInfo | URL, RequestInit?]) { return JSON.parse(String(call[1]?.body)); }
function mutations() { return fetchMock.mock.calls.filter(([, options]) => options?.method && options.method !== "GET"); }

it("lets an admin explicitly assign registered Recipes while explaining it is unavailable", async () => {
  const registered: AdminHouseholdList = { ...initial, modules: [...initial.modules, { id: "recipes", label: "Recipes", globallyEnabled: true, runtimeReady: false }] };
  fetchMock.mockImplementation(async (_url, options) => options?.method === "POST" ? Response.json({ ...a, id: "new", name: "Recipe home", moduleIds: ["recipes"] }) : Response.json(registered));
  render(<HouseholdAdministration initial={registered} csrfToken="synthetic-csrf" />);
  const choice = screen.getByLabelText("Recipes — not available yet") as HTMLInputElement;
  expect(choice.disabled).toBe(false); expect(choice.checked).toBe(false);
  fireEvent.click(choice);
  fireEvent.change(screen.getByLabelText("New household name"), { target: { value: "Recipe home" } });
  fireEvent.change(screen.getByLabelText("Reason for creation"), { target: { value: "Explicit pending module assignment" } });
  fireEvent.click(screen.getByRole("button", { name: "Create household" }));
  await screen.findByRole("heading", { name: "Manage Recipe home" });
  expect(requestBody(mutations()[0]).moduleIds).toEqual(["recipes"]);
  expect(fetchMock.mock.calls.every(([url]) => String(url).startsWith("/api/admin/"))).toBe(true);
});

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
  expect(screen.getByRole("button", { name: "Assign selected user" }).matches(":disabled")).toBe(true);
  expect(screen.getByText("Enter a reason above to enable assignment.")).toBeTruthy();
  fireEvent.change(screen.getByLabelText("Reason for assigning this user"), { target: { value: "Explicit assignment" } });
  expect(screen.getByRole("button", { name: "Assign selected user" }).matches(":disabled")).toBe(false);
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

it.each(["Rename household", "Save module assignments", "Deactivate household"])("does not retarget A's %s when its write completes after opening B", async label => {
  let finish!: (response: Response) => void;
  fetchMock.mockImplementation(async (url, options) => options?.method ? new Promise(resolve => { finish = resolve; })
    : Response.json(String(url).endsWith("/a") ? a : String(url).endsWith("/b") ? b : initial));
  render(<HouseholdAdministration initial={initial} csrfToken="synthetic-csrf" />); await openA();
  fireEvent.change(screen.getByLabelText("Reason for administrative change"), { target: { value: "A only" } });
  fireEvent.click(screen.getByRole("button", { name: label }));
  fireEvent.click(screen.getByRole("button", { name: "Household B" }));
  await screen.findByRole("heading", { name: "Manage Household B" });
  finish(Response.json({ ...a, revision: "new-a" }));
  await waitFor(() => expect(fetchMock.mock.calls.some(([url]) => String(url).includes("?first="))).toBe(true));
  expect(mutations()[0][0]).toBe(`/api/admin/households/a${label === "Rename household" ? "" : label === "Save module assignments" ? "/modules" : "/activation"}`);
  expect(within(screen.getByRole("main")).getByRole("heading", { name: "Manage Household B" })).toBeTruthy();
});

it("reviews module assignments, preserves globally disabled options and submits the editor revision", async () => {
  render(<HouseholdAdministration initial={initial} csrfToken="synthetic-csrf" />); await openA();
  const editor = within(screen.getByRole("region", { name: "Manage Household A" }));
  fireEvent.click(editor.getByLabelText("Planning"));
  fireEvent.click(editor.getByLabelText(/Budget — temporarily disabled/));
  fireEvent.change(editor.getByLabelText("Reason for administrative change"), { target: { value: "Reviewed assignments" } });
  fireEvent.click(editor.getByRole("button", { name: "Save module assignments" }));
  await waitFor(() => expect(mutations()).toHaveLength(1));
  expect(mutations()[0][0]).toBe("/api/admin/households/a/modules");
  expect(mutations()[0][1]?.method).toBe("PUT");
  expect(requestBody(mutations()[0])).toEqual({ moduleIds: ["planning", "budget"], revision: "revision-a", reason: "Reviewed assignments" });
  expect(new Headers(mutations()[0][1]?.headers).get("X-Monura-CSRF")).toBe("synthetic-csrf");
  expect(window.confirm).toHaveBeenCalledWith(expect.stringContaining("preserves its stored data"));
  expect(fetchMock.mock.calls.every(([url]) => String(url).startsWith("/api/admin/"))).toBe(true);
});

it("preserves a failed module draft and permits an empty selection after explicit reload", async () => {
  const assigned = { ...a, moduleIds: ["planning"] };
  fetchMock.mockImplementation(async (url, options) => options?.method === "PUT"
    ? Response.json({ error: "Household changed; review the current state." }, { status: 409 })
    : Response.json(String(url).endsWith("/a") ? assigned : initial));
  render(<HouseholdAdministration initial={initial} csrfToken="synthetic-csrf" />); await openA();
  const editor = () => within(screen.getByRole("region", { name: "Manage Household A" }));
  fireEvent.click(editor().getByLabelText("Planning"));
  fireEvent.change(editor().getByLabelText("Reason for administrative change"), { target: { value: "Remove assignments" } });
  fireEvent.click(editor().getByRole("button", { name: "Save module assignments" }));
  await screen.findByRole("alert");
  expect((editor().getByLabelText("Planning") as HTMLInputElement).checked).toBe(false);
  expect(requestBody(mutations()[0]).moduleIds).toEqual([]);
  expect(editor().getByRole("button", { name: "Save module assignments" }).matches(":disabled")).toBe(true);
  expect(mutations()).toHaveLength(1);
  fireEvent.click(editor().getByRole("button", { name: "Reload household (discard changes)" }));
  await waitFor(() => expect((editor().getByLabelText("Planning") as HTMLInputElement).checked).toBe(true));
  expect(screen.queryByRole("alert")).toBeNull(); expect(mutations()).toHaveLength(1);
});

it.each([true, false])("explicitly confirms household activation changes from active=%s", async active => {
  fetchMock.mockImplementation(async url => Response.json(String(url).endsWith("/a") ? { ...a, active } : initial));
  render(<HouseholdAdministration initial={initial} csrfToken="synthetic-csrf" />); await openA();
  fireEvent.change(screen.getByLabelText("Reason for administrative change"), { target: { value: "Reviewed availability" } });
  fireEvent.click(screen.getByRole("button", { name: active ? "Deactivate household" : "Reactivate household" }));
  await waitFor(() => expect(mutations()).toHaveLength(1));
  expect(mutations()[0][0]).toBe("/api/admin/households/a/activation");
  expect(requestBody(mutations()[0])).toEqual({ active: !active, revision: "revision-a", reason: "Reviewed availability" });
  expect(window.confirm).toHaveBeenCalledWith(expect.stringContaining(active ? "preserved" : "Existing members regain access"));
});

it("does not mutate modules or household availability when confirmation is declined", async () => {
  vi.mocked(window.confirm).mockReturnValue(false);
  render(<HouseholdAdministration initial={initial} csrfToken="synthetic-csrf" />); await openA();
  fireEvent.change(screen.getByLabelText("Reason for administrative change"), { target: { value: "Review first" } });
  fireEvent.click(screen.getByRole("button", { name: "Save module assignments" }));
  fireEvent.click(screen.getByRole("button", { name: "Deactivate household" }));
  expect(window.confirm).toHaveBeenCalledTimes(2); expect(mutations()).toHaveLength(0);
});

it("requires explicit removal of an uninstalled assignment without silently dropping it on another edit", async () => {
  fetchMock.mockImplementation(async url => Response.json(String(url).endsWith("/a") ? { ...a, moduleIds: ["vehicles"] } : initial));
  render(<HouseholdAdministration initial={initial} csrfToken="synthetic-csrf" />); await openA();
  const editor = within(screen.getByRole("region", { name: "Manage Household A" }));
  fireEvent.click(editor.getByLabelText("Planning"));
  expect((editor.getByLabelText(/vehicles — not installed/) as HTMLInputElement).checked).toBe(true);
  fireEvent.click(editor.getByLabelText(/vehicles — not installed/));
  fireEvent.change(editor.getByLabelText("Reason for administrative change"), { target: { value: "Remove absent module explicitly" } });
  fireEvent.click(editor.getByRole("button", { name: "Save module assignments" }));
  await waitFor(() => expect(mutations()).toHaveLength(1));
  expect(requestBody(mutations()[0]).moduleIds).toEqual(["planning"]);
});
