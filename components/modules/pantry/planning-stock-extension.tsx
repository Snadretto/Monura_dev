"use client";
import React, { useEffect, useRef, useState } from "react";
import { EditorDrawer } from "@/components/ui/editor-drawer";
import { requestJson } from "@/lib/client/api-client";
import { areQuantityUnitsCompatible } from "@/lib/quantities";
import { calendarDate } from "@/lib/planning-dates";
import type { PantryStandardItem, PlanningIngredient, PlanningStockSnapshot, StockReviewIssue } from "@/lib/types";

const issueLabels: Record<StockReviewIssue, string> = {
  unmapped: "No confirmed Pantry link", missing_reference: "Linked Pantry item no longer exists", incompatible_unit: "Incompatible or unknown unit",
  invalid_stock_quantity: "Quantity needs review", invalid_best_before: "Best-before date needs review", expiry_review: "Best-before is before the cooking date; review separately", unassigned: "No reusable Pantry item assigned"
};

export function PlanningStockExtension({ apiClient = requestJson, scheduledOn, onLinkChange }: { apiClient?: typeof requestJson; scheduledOn: string; onLinkChange?: () => void }) {
  const [visible, setVisible] = useState(false), [loading, setLoading] = useState(false), [error, setError] = useState("");
  const [snapshot, setSnapshot] = useState<PlanningStockSnapshot | null>(null), [reload, setReload] = useState(0);
  const [reviewDate, setReviewDate] = useState(scheduledOn);
  const [draft, setDraft] = useState<{ ingredient: PlanningIngredient; catalog: readonly PantryStandardItem[] } | null>(null);
  const [selected, setSelected] = useState(""), [open, setOpen] = useState(false), [pending, setPending] = useState(false), [saveError, setSaveError] = useState("");
  const lifetime = useRef<AbortController | null>(null), busy = useRef(false), errorRef = useRef<HTMLParagraphElement>(null);
  useEffect(() => { const controller = new AbortController(); lifetime.current = controller; return () => controller.abort(); }, []);
  useEffect(() => setReviewDate(scheduledOn), [scheduledOn]);
  useEffect(() => { if (open && saveError) errorRef.current?.focus(); }, [open, saveError]);
  useEffect(() => {
    if (!visible) return;
    const controller = new AbortController(); setLoading(true); setError(""); setSnapshot(null);
    void apiClient<{ snapshot: PlanningStockSnapshot }>(`/api/planning/pantry-stock?scheduled_on=${reviewDate}`, { signal: controller.signal })
      .then(payload => { if (!controller.signal.aborted) setSnapshot(payload.snapshot); })
      .catch(error => { if (!controller.signal.aborted) setError((error as Error).message); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [apiClient, visible, reviewDate, reload]);
  function edit(ingredient: PlanningIngredient) {
    setDraft({ ingredient, catalog: snapshot!.catalog }); setSelected(snapshot!.catalog.find(item => item.id === ingredient.pantryStandardItemId && item.referenceId === ingredient.pantryReferenceId)?.referenceId || "");
    setSaveError(""); setOpen(true);
  }
  async function save(unlink = false) {
    if (!draft || busy.current) return;
    const target = draft.catalog.find(item => item.referenceId === selected);
    if (!unlink && (!target || !areQuantityUnitsCompatible(target.unit, draft.ingredient.unit))) return;
    busy.current = true; setPending(true); setSaveError("");
    const signal = lifetime.current!.signal;
    try {
      await apiClient(`/api/planning/ingredients/${draft.ingredient.id}/pantry-link`, { method: unlink ? "DELETE" : "PUT", signal,
        body: JSON.stringify({ expected_revision: draft.ingredient.revision, ...(!unlink ? { standard_item_id: target!.id, reference_id: target!.referenceId } : {}) }) });
      if (!signal.aborted) { setDraft(null); setOpen(false); setReload(value => value + 1); onLinkChange?.(); }
    } catch (error) { if (!signal.aborted) setSaveError(`${(error as Error).message} Your selection is kept. Close and refresh the stock view before retrying a conflict.`); }
    finally { busy.current = false; if (!signal.aborted) setPending(false); }
  }

  return <section className="procurement-summary" data-extension="planning-stock" aria-label="Ingredient stock links">
    <div className="panel-heading"><h3>Ingredient stock links</h3><div className="item-actions"><button className="button button-secondary" type="button" disabled={pending || loading} onClick={() => { if (draft) setOpen(true); else { setVisible(true); setReload(value => value + 1); } }}>{draft ? "Resume stock link draft" : visible ? "Refresh ingredient stock" : "Review ingredient stock"}</button>{draft ? <button className="button button-secondary" type="button" disabled={pending || loading} onClick={() => setReload(value => value + 1)}>Refresh ingredient stock</button> : null}</div></div>
    <p>Link ingredients explicitly to reusable Pantry items. Matching names alone do not count as stock. Reviewing stock does not reserve or change quantities.</p>
    {visible ? <label>Stock review date<input type="date" min="1900-01-01" max="9999-12-31" value={reviewDate} onChange={event => { try { setReviewDate(calendarDate(event.target.value)); } catch { /* Keep the last valid review date. */ } }} /></label> : null}
    {loading ? <p role="status">Reading Pantry stock…</p> : error ? <div role="alert"><p>{error}</p><button type="button" className="button button-secondary" onClick={() => setReload(value => value + 1)}>Retry ingredient stock</button></div> : snapshot ? <>
      <p>Eligible on {snapshot.scheduledOn} · read at {snapshot.readAt}. Stock with an earlier or invalid best-before date is excluded pending separate review.</p>
      {!snapshot.ingredients.length ? <p>Create recipe ingredients in Recipes first.</p> : null}
      <div className="stock-link-grid">{snapshot.ingredients.map(entry => <article className="recipe-detail" key={entry.ingredient.id} aria-label={`Stock for ${entry.ingredient.name}`}>
        <h4>{entry.ingredient.name}</h4><p>{entry.eligibleQuantity === null ? "Stock needs review" : `Eligible stock: ${entry.eligibleQuantity} ${entry.baseUnit}`}</p>
        {entry.issues.map(issue => <p key={issue}>{issueLabels[issue]}</p>)}
        <button className="button button-secondary" type="button" disabled={pending || Boolean(draft)} onClick={() => edit(entry.ingredient)}>{entry.ingredient.pantryReferenceId ? "Review stock link" : "Link Pantry item"}</button>
        {entry.positions.length ? <details><summary>Stock across zones</summary><ul className="stock-position-list">{entry.positions.map(position => <li key={position.id}><strong>{position.storageZone}</strong> · {position.quantity} {position.unit}{position.bestBefore ? ` · best before ${position.bestBefore}` : " · no best-before date"}{position.issues.map(issue => <p key={issue}>{issueLabels[issue]}</p>)}</li>)}</ul></details> : null}
      </article>)}</div>
      {snapshot.unassignedItems.length ? <details><summary>Unassigned stock ({snapshot.unassignedItems.length})</summary><p>These free-form Pantry items are not counted for any ingredient.</p><ul className="stock-position-list">{snapshot.unassignedItems.map(item => <li key={item.id}>{item.name} · {item.storageZone} · {item.quantity} {item.unit}{item.bestBefore ? ` · best before ${item.bestBefore}` : ""}{item.issues.map(issue => <p key={issue}>{issueLabels[issue]}</p>)}</li>)}</ul></details> : null}
    </> : null}
    {draft ? <EditorDrawer open={open} label="Confirm ingredient stock link" onClose={() => { if (!busy.current) setOpen(false); }}>
      <div className="drawer-header panel-heading"><h2>Link {draft.ingredient.name}</h2><button className="button button-secondary" type="button" disabled={pending} onClick={() => setOpen(false)}>Close stock link editor</button></div>
      <form className="recipe-form" onSubmit={event => { event.preventDefault(); void save(); }}>
        <p className="recipe-error" role={saveError ? "alert" : undefined} tabIndex={-1} ref={errorRef}>{saveError}</p>
        <fieldset className="recipe-fields" disabled={pending}>
          <p>Choose the exact reusable item. Only compatible units can be linked; no quantity or stock movement is created.</p>
          <label>Pantry item<select required value={selected} onChange={event => setSelected(event.target.value)}><option value="">Choose Pantry item</option>{draft.catalog.map(item => <option key={item.referenceId} value={item.referenceId} disabled={!areQuantityUnitsCompatible(item.unit, draft.ingredient.unit)}>{item.name} ({item.unit})</option>)}</select></label>
          {!draft.catalog.length ? <p>Create a reusable item in Pantry first.</p> : null}
          {draft.ingredient.pantryReferenceId ? <button className="button button-secondary" type="button" onClick={() => { if (window.confirm("Remove this saved Pantry link?")) void save(true); }}>Remove stock link</button> : null}
        </fieldset>
        <div className="drawer-actions"><button className="button button-secondary" type="button" disabled={pending} onClick={() => { if (window.confirm("Discard this stock link draft?")) { setDraft(null); setOpen(false); } }}>Discard link draft</button><button className="button button-primary" type="submit" disabled={pending || !selected}>{pending ? "Saving…" : "Confirm stock link"}</button></div>
      </form>
    </EditorDrawer> : null}
  </section>;
}
