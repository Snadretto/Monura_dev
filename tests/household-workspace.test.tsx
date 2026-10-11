// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import React, { useEffect, useState } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { HouseholdWorkspace } from "@/components/household-workspace";
import { ThemeProvider } from "@/components/theme-provider";
import type { ModuleApiClient } from "@/lib/client/api-client";
import { resolveEffectiveModuleManifest, type ModuleId } from "@/lib/modules";
import type { HouseholdSessionPayload } from "@/lib/types";

const capturedClients = vi.hoisted(() => [] as ModuleApiClient[]);
vi.mock("@/components/modules/module-host", () => ({
  ModuleHost: ({ activeModule, apiClient }: { activeModule: string; apiClient: ModuleApiClient }) => {
    const [data, setData] = useState("Loading module");
    const [draft, setDraft] = useState("");
    useEffect(() => {
      capturedClients.push(apiClient);
      void apiClient<{ name: string }>(`/api/${activeModule}/test`).then(value => setData(value.name)).catch(() => {});
    }, [activeModule, apiClient]);
    return <section aria-label={`${activeModule} workspace`}>
      <p>{data}</p>
      <form onSubmit={event => {
        event.preventDefault();
        void apiClient(`/api/${activeModule}/test`, { method: "POST", body: JSON.stringify({ draft }) }).catch(() => {});
      }}>
        <label>Draft<input value={draft} onChange={event => setDraft(event.target.value)} /></label>
        <button type="submit">Save draft</button>
      </form>
      <button onClick={() => void apiClient.download?.(`/api/${activeModule}/download`).then(() => setData("Downloaded")).catch(() => {})}>Download</button>
    </section>;
  }
}));

function manifestFor(ids: ModuleId[]) {
  return ids.length ? resolveEffectiveModuleManifest(ids) : { schemaVersion: 1 as const, enabledModuleIds: [], modules: [], extensions: [], capabilities: [] };
}
const households = [{ id: "a", name: "Household A" }, { id: "b", name: "Household B" }];
function payload(id: string | null, revision: string): HouseholdSessionPayload {
  return { authenticated: true, user: { username: "tester", displayName: "Tester", email: "tester@example.invalid" }, logoutUrl: "/auth/logout", households, activeHousehold: households.find(value => value.id === id) || null, contextRevision: revision, csrfToken: "synthetic-csrf", isInstanceAdmin: false };
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}
type RequestRecord = { path: string; init: RequestInit; revision: string | null };
function fixture(options: { modules?: Record<string, ModuleId[]>; domain?: (request: RequestRecord) => Promise<Response> | undefined; sessionRead?: () => Promise<Response> | undefined; select?: (request: RequestRecord) => Promise<Response> | undefined } = {}) {
  let session = payload("a", "a-1");
  const modules = options.modules || { a: ["pantry", "planning"], b: ["budget", "vehicles"] };
  const requests: RequestRecord[] = [];
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  // Exercise the storage fallback deterministically; a separate test uses BroadcastChannel.
  vi.stubGlobal("BroadcastChannel", undefined);
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit = {}) => {
    const request = { path: url, init, revision: new Headers(init.headers).get("X-Monura-Context") };
    requests.push(request);
    if (url === "/api/session") return options.sessionRead?.() || Response.json(session);
    if (url === "/api/households/select") {
      const response = options.select?.(request);
      if (response) return response;
      expect(request.revision).toBe(session.contextRevision);
      expect(new Headers(init.headers).get("X-Monura-CSRF")).toBe("synthetic-csrf");
      session = payload(JSON.parse(String(init.body)).householdId, `selected-${requests.length}`);
      return Response.json(session);
    }
    if (url === "/api/modules") {
      expect(request.revision).toBe(session.contextRevision);
      return Response.json(manifestFor(modules[session.activeHousehold!.id]));
    }
    if (/^\/api\/(planning|pantry|budget|vehicles)\/(test|download)$/.test(url)) {
      expect(request.revision).toBe(session.contextRevision);
      const custom = options.domain?.(request);
      if (custom) return custom;
      return Response.json({ name: `Data ${session.activeHousehold!.name}` });
    }
    throw new Error(`Unexpected request ${url}`);
  }));
  window.history.replaceState(null, "", "/#planning");
  const view = render(<ThemeProvider><HouseholdWorkspace initialSession={session} /></ThemeProvider>);
  return { ...view, requests, setSession: (value: HouseholdSessionPayload) => { session = value; } };
}
afterEach(() => {
  cleanup(); capturedClients.length = 0; vi.restoreAllMocks(); vi.unstubAllGlobals();
  window.localStorage.clear(); window.history.replaceState(null, "", "/");
});
const selections = (requests: RequestRecord[]) => requests.filter(value => value.path === "/api/households/select");

describe("household workspace lifetime", () => {
  it("switches A → B → A, replaces module availability and restores selector focus", async () => {
    const user = userEvent.setup();
    const { requests } = fixture();
    expect(await screen.findByText("Data Household A")).toBeInTheDocument();
    await user.selectOptions(screen.getByRole("combobox", { name: "Household" }), "b");
    await waitFor(() => expect(screen.getByRole("combobox")).toHaveValue("b"));
    expect(screen.queryByText("Data Household A")).not.toBeInTheDocument();
    expect(window.location.hash).toBe("#home");
    expect(screen.getByRole("combobox")).toHaveFocus();
    const nav = screen.getByRole("navigation", { name: "Modules" });
    expect(nav).toHaveTextContent("Budget"); expect(nav).toHaveTextContent("Vehicles");
    expect(nav).not.toHaveTextContent("Pantry"); expect(nav).not.toHaveTextContent("Planning");
    await user.click(screen.getByRole("button", { name: "Budget" }));
    expect(await screen.findByText("Data Household B")).toBeInTheDocument();
    await user.selectOptions(screen.getByRole("combobox"), "a");
    await waitFor(() => expect(screen.getByRole("combobox")).toHaveValue("a"));
    expect(window.location.hash).toBe("#home");
    await user.click(screen.getByRole("button", { name: "Planning" }));
    expect(await screen.findByText("Data Household A")).toBeInTheDocument();
    expect(selections(requests)).toHaveLength(2);
  });

  it("keeps unsaved drafts on a cancelled switch and discards them only after confirmation", async () => {
    const user = userEvent.setup();
    const { requests } = fixture({ modules: { a: ["planning"], b: ["planning"] } });
    await screen.findByText("Data Household A");
    await user.type(screen.getByLabelText("Draft"), "A private draft");
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    await user.selectOptions(screen.getByRole("combobox"), "b");
    expect(confirm).toHaveBeenCalledWith("Discard unsaved changes and switch household?");
    expect(screen.getByLabelText("Draft")).toHaveValue("A private draft");
    expect(screen.getByRole("combobox")).toHaveValue("a");
    expect(selections(requests)).toHaveLength(0);
    confirm.mockReturnValue(true);
    await user.selectOptions(screen.getByRole("combobox"), "b");
    await screen.findByText("Data Household B");
    expect(screen.getByLabelText("Draft")).toHaveValue("");
    expect(String(selections(requests)[0].init.body)).not.toContain("A private draft");
  });

  it("drops late reads and downloads even when the transport ignores abort", async () => {
    const read = deferred<Response>(); const download = deferred<Response>();
    const { requests } = fixture({ domain: request => request.revision === "a-1" ? request.path.endsWith("download") ? download.promise : read.promise : undefined });
    await screen.findByRole("region", { name: "planning workspace" });
    fireEvent.click(screen.getByRole("button", { name: "Download" }));
    await waitFor(() => expect(requests.filter(value => value.path.endsWith("download"))).toHaveLength(1));
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "b" } });
    await waitFor(() => expect(screen.getByRole("combobox")).toHaveValue("b"));
    for (const request of requests.filter(value => value.revision === "a-1" && /test|download/.test(value.path))) expect(request.init.signal?.aborted).toBe(true);
    await act(async () => { read.resolve(Response.json({ name: "Late private A" })); download.resolve(new Response("private file")); });
    expect(screen.queryByText("Late private A")).not.toBeInTheDocument();
    expect(screen.queryByText("Downloaded")).not.toBeInTheDocument();
    const count = requests.length;
    await expect(capturedClients[0]("/api/planning/test", { method: "POST", body: "{}" })).rejects.toMatchObject({ name: "AbortError" });
    expect(requests).toHaveLength(count);
  });

  it("waits for a confirmed selection and manifest before mounting new domain data", async () => {
    const select = deferred<Response>();
    const { requests, setSession } = fixture({ select: () => select.promise });
    await screen.findByText("Data Household A");
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "b" } });
    expect(await screen.findByRole("heading", { name: "Opening household" })).toBeInTheDocument();
    expect(screen.queryByText("Data Household A")).not.toBeInTheDocument();
    expect(requests.filter(value => value.path === "/api/modules")).toHaveLength(1);
    const next = payload("b", "b-2"); setSession(next);
    await act(async () => { select.resolve(Response.json(next)); });
    await waitFor(() => expect(screen.getByRole("combobox")).toHaveValue("b"));
    expect(requests.filter(value => value.path === "/api/modules").at(-1)?.revision).toBe("b-2");
  });

  it("blocks household changes during a pending write without retargeting the save", async () => {
    const save = deferred<Response>();
    const { requests } = fixture({ domain: request => request.init.method === "POST" ? save.promise : undefined });
    await screen.findByText("Data Household A");
    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
    await waitFor(() => expect(screen.getByRole("combobox")).toBeDisabled());
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "b" } });
    expect(selections(requests)).toHaveLength(0);
    expect(requests.find(value => value.init.method === "POST")?.revision).toBe("a-1");
    await act(async () => { save.resolve(Response.json({ ok: true })); });
    expect(screen.getByRole("combobox")).toBeEnabled();
  });

  it("locks old tabs on a storage notification and requires explicit reopening", async () => {
    const { requests, setSession } = fixture();
    await screen.findByText("Data Household A");
    setSession(payload("b", "b-external"));
    act(() => window.dispatchEvent(new StorageEvent("storage", { key: "monura-context-notice", newValue: "opaque-notice" })));
    expect(screen.getByRole("alert")).toHaveTextContent("another tab");
    expect(screen.queryByText("Data Household A")).not.toBeInTheDocument();
    expect(screen.getByRole("heading")).toHaveFocus();
    expect(selections(requests)).toHaveLength(0);
    fireEvent.click(screen.getByRole("button", { name: "Open current household" }));
    await waitFor(() => expect(screen.getByRole("combobox")).toHaveValue("b"));
    expect(selections(requests)).toHaveLength(0);
  });

  it("rechecks focus without broadcasting and closes a revoked household", async () => {
    const { setSession } = fixture();
    await screen.findByText("Data Household A");
    setSession({ ...payload(null, "revoked"), households: [] });
    act(() => window.dispatchEvent(new Event("focus")));
    expect(await screen.findByRole("alert")).toHaveTextContent("selection or available modules changed");
    fireEvent.click(screen.getByRole("button", { name: "Open current household" }));
    expect(await screen.findByRole("heading", { name: "No household assigned" })).toBeInTheDocument();
    expect(screen.queryByText("Data Household A")).not.toBeInTheDocument();
  });

  it("does not let an abandoned A revalidation block checks in B", async () => {
    const delayed = deferred<Response>();
    let delay = false;
    const { setSession } = fixture({ sessionRead: () => delay ? delayed.promise : undefined });
    await screen.findByText("Data Household A");
    delay = true;
    act(() => window.dispatchEvent(new Event("focus")));
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "b" } });
    await waitFor(() => expect(screen.getByRole("combobox")).toHaveValue("b"));
    delay = false;
    setSession({ ...payload(null, "revoked-b"), households: [] });
    act(() => window.dispatchEvent(new Event("focus")));
    expect(await screen.findByRole("alert")).toHaveTextContent("selection or available modules changed");
    await act(async () => { delayed.resolve(Response.json(payload("a", "a-1"))); });
    expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
  });

  it("never retries a conflicting selection or a stale form write", async () => {
    const { requests } = fixture({ domain: request => request.init.method === "POST" ? Promise.resolve(Response.json({ error: "Context changed" }, { status: 409 })) : undefined });
    await screen.findByText("Data Household A");
    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("context or access changed");
    expect(requests.filter(value => value.init.method === "POST")).toHaveLength(1);
    expect(requests.filter(value => value.path === "/api/session")).toHaveLength(1);
  });

  it("keeps failed selections closed and exposes explicit recovery without a retry", async () => {
    const { requests } = fixture({ select: () => Promise.resolve(Response.json({ error: "Context changed" }, { status: 409 })) });
    await screen.findByText("Data Household A");
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "b" } });
    expect(await screen.findByRole("alert")).toHaveTextContent("Context changed");
    expect(screen.queryByText("Data Household A")).not.toBeInTheDocument();
    expect(selections(requests)).toHaveLength(1);
    expect(requests.filter(value => value.path === "/api/session")).toHaveLength(1);
  });

  it("renders a named Home for zero modules and guards hashes after back navigation", async () => {
    const { requests, setSession } = fixture({ modules: { a: [], b: [] } });
    await waitFor(() => expect(window.location.hash).toBe("#home"));
    expect(screen.getByRole("status")).toHaveTextContent("No modules available");
    act(() => { window.history.replaceState(null, "", "/#vehicles"); window.dispatchEvent(new HashChangeEvent("hashchange")); });
    await waitFor(() => expect(window.location.hash).toBe("#home"));
    expect(requests.every(value => ["/api/session", "/api/modules"].includes(value.path))).toBe(true);
    // An admin still sees only their own single active membership in the shell.
    setSession({ ...payload("a", "a-1"), households: [households[0]], isInstanceAdmin: true });
    act(() => window.dispatchEvent(new Event("focus")));
    await waitFor(() => expect(screen.queryByRole("combobox")).not.toBeInTheDocument());
    expect(screen.getByText("Household A")).toBeInTheDocument();
    fireEvent.click(screen.getByText("Account"));
    expect(screen.getByRole("link", { name: "Administration" })).toHaveAttribute("href", "/admin");
    const stored = Object.entries(window.localStorage).map(([key, value]) => `${key}:${value}`).join(" ");
    expect(stored).not.toMatch(/Household|synthetic|a-1|Draft|Data/);
  });
});
