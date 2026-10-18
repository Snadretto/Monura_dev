"use client";
import React, { useEffect, useRef, useState, type FormEvent } from "react";
import { EditorDrawer } from "@/components/ui/editor-drawer";
import { requestJson } from "@/lib/client/api-client";
import { calendarDate, calendarDayNumber } from "@/lib/planning-dates";
import type { ProcurementRun, ShoppingList } from "@/lib/types";

export function ProcurementRunEditor({ run, from, to, lists, open, apiClient, onClose, onDiscard, onSaved }: {
  run: ProcurementRun | null; from: string; to: string; lists: ShoppingList[]; open: boolean; apiClient: typeof requestJson;
  onClose: () => void; onDiscard: () => void; onSaved: () => void;
}) {
  const [start, setStart] = useState(run?.startOn || from), [end, setEnd] = useState(run?.endOn || to);
  const [listId, setListId] = useState(String(run?.shoppingListId || ""));
  const [pending, setPending] = useState(false), [error, setError] = useState("");
  const controller = useRef<AbortController | null>(null), busy = useRef(false), errorRef = useRef<HTMLParagraphElement>(null);
  useEffect(() => { const current = new AbortController(); controller.current = current; return () => current.abort(); }, []);
  useEffect(() => { if (error && open) errorRef.current?.focus(); }, [error, open]);
  async function save(event: FormEvent) {
    event.preventDefault(); if (busy.current) return;
    try {
      calendarDate(start); calendarDate(end);
      const days = calendarDayNumber(end) - calendarDayNumber(start) + 1;
      if (days < 1 || days > 366) throw new Error("Choose a range of 1–366 days.");
    } catch (error) { setError((error as Error).message); return; }
    busy.current = true; setPending(true); setError("");
    const signal = controller.current!.signal;
    try {
      await apiClient(run ? `/api/planning/procurement-runs/${run.id}` : "/api/planning/procurement-runs", {
        method: run ? "PATCH" : "POST", signal, body: JSON.stringify({ start_on: start, end_on: end, shopping_list_id: Number(listId), ...(run ? { expected_revision: run.revision } : {}) })
      });
      if (!signal.aborted) onSaved();
    } catch (error) { if (!signal.aborted) setError(`${(error as Error).message} Your draft is kept; refresh the week plan to review the current run.`); }
    finally { busy.current = false; if (!signal.aborted) setPending(false); }
  }
  return <EditorDrawer open={open} label={run ? "Edit procurement run" : "Start procurement run"} onClose={() => { if (!busy.current) onClose(); }}>
    <div className="drawer-header panel-heading"><h2>{run ? "Edit procurement run" : "Start procurement run"}</h2><button className="button button-secondary" type="button" disabled={pending} onClick={onClose}>Close run editor</button></div>
    <form className="recipe-form" onSubmit={event => void save(event)}>
      <p className="recipe-error" role={error ? "alert" : undefined} ref={errorRef} tabIndex={-1}>{error}</p>
      <fieldset className="recipe-fields" disabled={pending}>
        <p>One active run covers this household, including meals across multiple weeks. Changing the visible week does not create another stock allocation.</p>
        <label>Run start<input required type="date" min="1900-01-01" max="9999-12-31" value={start} onChange={event => setStart(event.target.value)} /></label>
        <label>Run end<input required type="date" min="1900-01-01" max="9999-12-31" value={end} onChange={event => setEnd(event.target.value)} /></label>
        <label>Target shopping list<select required value={listId} onChange={event => setListId(event.target.value)}><option value="">Choose shopping list</option>{lists.map(list => <option key={list.id} value={list.id}>{list.name}</option>)}</select></label>
        {!lists.length ? <p>Create a shopping list in Shopping lists first.</p> : null}
        <p>This step does not calculate shortages or change Pantry stock. Closing keeps your draft.</p>
      </fieldset>
      <div className="drawer-actions"><button className="button button-secondary" type="button" disabled={pending} onClick={() => { if (window.confirm("Discard this procurement run draft?")) onDiscard(); }}>Discard run draft</button><button className="button button-primary" type="submit" disabled={pending || !lists.length}>{pending ? "Saving…" : "Save procurement run"}</button></div>
    </form>
  </EditorDrawer>;
}
