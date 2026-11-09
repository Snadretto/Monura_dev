"use client";

import React, { useEffect, useRef, useState } from "react";
import { HouseholdAccess } from "@/components/household-access";
import { MonuraApp } from "@/components/monura-app";
import { createHouseholdApiClient, requestJson, type ModuleApiClient } from "@/lib/client/api-client";
import { createHouseholdDraftGuard } from "@/lib/client/household-drafts";
import { notifyHouseholdChange, subscribeHouseholdChanges } from "@/lib/client/household-notifications";
import type { EffectiveModuleManifest } from "@/lib/modules";
import type { HouseholdSessionPayload } from "@/lib/types";

type Workspace = {
  session: HouseholdSessionPayload;
  manifest: EffectiveModuleManifest;
  controller: AbortController;
  drafts: ReturnType<typeof createHouseholdDraftGuard>;
  client: ModuleApiClient;
  writes: number;
};

export function HouseholdWorkspace({ initialSession }: {
  initialSession: HouseholdSessionPayload;
}) {
  const [workspace, setWorkspace] = useState<Workspace | null>(null);
  const [session, setSession] = useState(initialSession);
  const [message, setMessage] = useState("Opening household…");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const current = useRef<Workspace | null>(null);
  const operation = useRef<AbortController | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const status = useRef<HTMLHeadingElement>(null);
  const mounted = useRef(false);
  const checking = useRef<Workspace | null>(null);
  const restoreFocus = useRef(false);

  function detach() {
    current.current?.controller.abort();
    current.current = null;
    checking.current = null;
    setWorkspace(null);
    setSaving(false);
  }

  function invalidate(reason: string) {
    if (!mounted.current) return;
    operation.current?.abort();
    detach();
    setMessage(reason);
    setLoading(false);
    restoreFocus.current = true;
  }

  async function metadata(signal: AbortSignal, selected?: HouseholdSessionPayload) {
    const next = selected || await requestJson<HouseholdSessionPayload>("/api/session", { signal });
    signal.throwIfAborted();
    const manifest = next.activeHousehold ? await createHouseholdApiClient(next, { signal })<EffectiveModuleManifest>("/api/modules") : null;
    signal.throwIfAborted();
    return { session: next, manifest };
  }

  function install(next: Awaited<ReturnType<typeof metadata>>, controller: AbortController) {
    if (!mounted.current || controller.signal.aborted || operation.current !== controller) return;
    setSession(next.session);
    if (next.manifest && next.session.activeHousehold) {
      const value: Workspace = {
        session: next.session, manifest: next.manifest, controller,
        drafts: createHouseholdDraftGuard(), writes: 0,
        client: createHouseholdApiClient(next.session, {
          signal: controller.signal,
          onContextError: () => invalidate("Your household context or access changed. Open the current household again. Unsaved changes have been discarded."),
          onMutationChange: delta => {
            value.writes += delta;
            if (current.current === value && mounted.current) setSaving(value.writes > 0);
          }
        })
      };
      current.current = value;
      setWorkspace(value);
    }
    setLoading(false);
    setMessage("");
  }

  async function open(householdId?: string) {
    const previous = current.current;
    if (householdId) {
      if (!previous || previous.writes || householdId === previous.session.activeHousehold?.id) return;
      if (previous.drafts.hasChanges() && !window.confirm("Discard unsaved changes and switch household?")) return;
    }
    restoreFocus.current = Boolean(householdId) || restoreFocus.current;
    operation.current?.abort();
    detach();
    const controller = new AbortController();
    operation.current = controller;
    setLoading(true);
    setMessage(householdId ? "Switching household…" : "Opening household…");
    try {
      let selected: HouseholdSessionPayload | undefined;
      if (householdId && previous) {
        selected = await createHouseholdApiClient(previous.session, { signal: controller.signal })<HouseholdSessionPayload>("/api/households/select", {
          method: "POST", body: JSON.stringify({ householdId })
        });
        notifyHouseholdChange();
      }
      install(await metadata(controller.signal, selected), controller);
    } catch (error) {
      if (controller.signal.aborted || !mounted.current) return;
      // A lost selection response may still have committed. Other tabs must
      // recheck; never retry a mutation or guess the selected household.
      if (householdId) notifyHouseholdChange();
      setMessage(`${error instanceof Error ? error.message : "Household could not be opened."} Open the current household again. No changes were retried; discarded drafts cannot be restored.`);
      setLoading(false);
    }
  }

  useEffect(() => {
    mounted.current = true;
    void open();
    const unsubscribe = subscribeHouseholdChanges(() => invalidate("The household selection changed in another tab. Unsaved changes have been discarded. Open the current household again."));
    async function revalidate() {
      const previous = current.current;
      if (!previous || checking.current === previous || document.visibilityState === "hidden") return;
      checking.current = previous;
      try {
        const next = await metadata(previous.controller.signal);
        if (current.current !== previous) return;
        if (next.session.contextRevision !== previous.session.contextRevision ||
            next.session.activeHousehold?.id !== previous.session.activeHousehold?.id ||
            JSON.stringify(next.manifest) !== JSON.stringify(previous.manifest)) {
          invalidate("Your household selection or available modules changed. Unsaved changes have been discarded. Open the current household again.");
        } else if (JSON.stringify(next.session) !== JSON.stringify(previous.session)) {
          previous.session = next.session;
          setSession(next.session);
          setWorkspace({ ...previous });
        }
      } catch (error) {
        if (!previous.controller.signal.aborted && current.current === previous) invalidate("Household access could not be verified. Open the current household again.");
      } finally { if (checking.current === previous) checking.current = null; }
    }
    const beforeUnload = (event: BeforeUnloadEvent) => {
      if (current.current?.drafts.hasChanges() || current.current?.writes) { event.preventDefault(); event.returnValue = ""; }
    };
    window.addEventListener("focus", revalidate);
    document.addEventListener("visibilitychange", revalidate);
    window.addEventListener("beforeunload", beforeUnload);
    const timer = window.setInterval(revalidate, 30_000);
    return () => {
      mounted.current = false;
      operation.current?.abort();
      current.current?.controller.abort();
      current.current = null;
      unsubscribe();
      window.clearInterval(timer);
      window.removeEventListener("focus", revalidate);
      document.removeEventListener("visibilitychange", revalidate);
      window.removeEventListener("beforeunload", beforeUnload);
    };
  }, []);

  useEffect(() => {
    if (workspace && root.current) {
      const cleanup = workspace.drafts.attach(root.current);
      if (restoreFocus.current) {
        root.current.querySelector<HTMLElement>('[aria-label="Household"], #workspace')?.focus();
        restoreFocus.current = false;
      }
      return cleanup;
    }
    if (!loading && message) status.current?.focus();
  }, [workspace?.controller, loading]);

  if (workspace) return <div ref={root} data-household-workspace>
    <MonuraApp key={`${workspace.session.contextRevision}:${JSON.stringify(workspace.manifest)}`}
      session={workspace.session} manifest={workspace.manifest} apiClient={workspace.client}
      onBeforeModuleChange={() => {
        if (current.current?.writes) return false;
        return !current.current?.drafts.hasChanges() || window.confirm("Discard unsaved changes and switch module?");
      }}
      saving={saving} onSelectHousehold={householdId => void open(householdId)} />
  </div>;
  if (!loading && !message && !session.activeHousehold) return <HouseholdAccess initialSession={session} />;
  return <main className="auth-shell auth-compact" aria-busy={loading}>
    <section className="auth-card">
      <h1 ref={status} tabIndex={-1}>{loading ? "Opening household" : "Household access needs attention"}</h1>
      <p role={loading ? "status" : "alert"}>{message}</p>
      {!loading ? <button className="button button-primary" type="button" onClick={() => void open()}>Open current household</button> : null}
      {!loading ? <a href="/households">Choose household</a> : null}
      <a href={session.logoutUrl}>Sign out</a>
    </section>
  </main>;
}
