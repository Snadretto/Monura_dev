"use client";

import React, { useEffect, useRef, useState } from "react";
import { ProcurementRunEditor } from "./procurement-run-editor";
import { requestJson } from "@/lib/client/api-client";
import type { ProcurementRun, ShoppingList } from "@/lib/types";

export type ProcurementExtensionProps = {
  run: ProcurementRun | null;
  revisionKey: string;
  disabled: boolean;
  onChanged: () => void;
};

/** Planning-owned controls; mounting the authorized Recipes integration follows in #92. */
export function ProcurementRuns({ apiClient = requestJson, from, to, lists, onChanged, revisionKey = "", disabled = false, children }: {
  apiClient?: typeof requestJson;
  from: string;
  to: string;
  lists: ShoppingList[];
  onChanged?: () => void;
  revisionKey?: string;
  disabled?: boolean;
  children?: (props: ProcurementExtensionProps) => React.ReactNode;
}) {
  const [runs, setRuns] = useState<ProcurementRun[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [reload, setReload] = useState(0);
  const [pending, setPending] = useState(false);
  const [draft, setDraft] = useState<{ run: ProcurementRun | null; from: string; to: string } | null>(null);
  const [open, setOpen] = useState(false);
  const lifetime = useRef<AbortController | null>(null), busy = useRef(false);
  const active = runs.find(run => run.status === "active");
  useEffect(() => {
    const controller = new AbortController(); lifetime.current = controller;
    return () => controller.abort();
  }, []);
  useEffect(() => {
    const controller = new AbortController(); setLoading(true); setError("");
    void apiClient<{ runs: ProcurementRun[] }>("/api/planning/procurement-runs", { signal: controller.signal })
      .then(payload => { if (!controller.signal.aborted) setRuns(payload.runs); })
      .catch(reason => { if (!controller.signal.aborted) setError((reason as Error).message); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [apiClient, reload, revisionKey]);

  function changed(message: string) { setNotice(message); setReload(value => value + 1); onChanged?.(); }
  async function finish(run: ProcurementRun, action: "close" | "cancel") {
    const confirmation = action === "close"
      ? "Confirm that physical stock changes have been recorded separately in Pantry, or that you are proceeding without stock reconciliation. Close this run?"
      : "Cancel this procurement run? This does not change Pantry stock or manual shopping items.";
    if (busy.current || !window.confirm(confirmation)) return;
    busy.current = true; setPending(true); setNotice("");
    const signal = lifetime.current!.signal;
    try {
      await apiClient(`/api/planning/procurement-runs/${run.id}/${action}`, { method: "POST", signal,
        body: JSON.stringify({ expected_revision: run.revision, ...(action === "close" ? { inventory_reconciled: true } : { remove_open_generated: true }) }) });
      if (!signal.aborted) changed(`Procurement run ${action === "close" ? "closed" : "cancelled"}.`);
    } catch (reason) { if (!signal.aborted) setNotice(`${(reason as Error).message} Refresh the procurement run before trying again.`); }
    finally { busy.current = false; if (!signal.aborted) setPending(false); }
  }

  const blocked = pending || loading || Boolean(draft) || disabled || Boolean(error);
  return <section className="procurement-summary" aria-label="Procurement run">
    <h3>Household procurement run</h3>
    {notice ? <p role="status">{notice}</p> : null}
    {loading ? <p role="status">Loading procurement run…</p> : error ? <div role="alert"><p>{error}</p>
      <button className="button button-secondary" type="button" onClick={() => setReload(value => value + 1)}>Retry procurement run</button></div>
      : active ? <>
        <p><strong>Active run</strong> · <time dateTime={active.startOn}>{active.startOn}</time> to <time dateTime={active.endOn}>{active.endOn}</time> · revision {active.revision}</p>
        <p>Target list: {lists.find(list => list.id === active.shoppingListId)?.name || "Shopping list"}. This same run remains active across week changes.</p>
        <div className="item-actions">
          <button className="button button-secondary" type="button" disabled={blocked} onClick={() => { setDraft({ run: active, from, to }); setOpen(true); }}>Edit run range</button>
          <button className="button button-secondary" type="button" disabled={blocked} onClick={() => void finish(active, "close")}>Close run</button>
          <button className="button button-secondary" type="button" disabled={blocked} onClick={() => void finish(active, "cancel")}>Cancel run</button>
        </div>
      </> : <><p>No active procurement run. Start one to group meals across one or more weeks.</p>
        <button className="button button-secondary" type="button" disabled={blocked} onClick={() => { setDraft({ run: null, from, to }); setOpen(true); }}>Start procurement run</button></>}
    <p>This run groups meals across its date range. It does not reserve stock or create shopping items; manage shopping quantities and physical stock separately.</p>
    {draft ? <button className="button button-secondary" type="button" disabled={pending} onClick={() => setOpen(true)}>Resume run draft</button> : null}
    {children?.({ run: active ?? null, revisionKey: `${revisionKey}:${reload}`, disabled: blocked, onChanged: () => changed("Shopping list updated. Record physical stock separately in Pantry.") })}
    {draft ? <ProcurementRunEditor run={draft.run} from={draft.from} to={draft.to} lists={lists} open={open} apiClient={apiClient}
      onClose={() => setOpen(false)} onDiscard={() => { setDraft(null); setOpen(false); }}
      onSaved={() => { setDraft(null); setOpen(false); changed("Procurement run saved. Previous previews are out of date."); }} /> : null}
  </section>;
}
