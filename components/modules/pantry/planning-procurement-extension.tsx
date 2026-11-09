"use client";
import React, { useEffect, useRef, useState } from "react";
import { ApiRequestError, requestJson } from "@/lib/client/api-client";
import { EditorDrawer } from "@/components/ui/editor-drawer";
import type { ProcurementPreview, ProcurementConfirmation, ProcurementDecisions, ProcurementPurchaseDecision } from "@/lib/types";
import type { ProcurementExtensionProps } from "@/components/modules/planning/procurement-runs";

const empty = (): ProcurementDecisions => ({ expiryDecisions: [], purchaseDecisions: [] });
const labels: Record<string, string> = {
  unmapped: "No stock link: the full measured amount remains needed.", missing_reference: "The saved stock reference is missing or replaced.",
  incompatible_unit: "An incompatible unit is excluded from stock.", invalid_stock_quantity: "An invalid stock quantity is excluded.",
  invalid_best_before: "An invalid best-before date is excluded.", expiry_review: "Review stock whose best-before is earlier than cooking.",
  unquantified: "This ingredient has a manual instruction without a calculable quantity.", checked_purchase_review: "Review a purchase already marked picked.",
  purchase_surplus: "Confirm the already-purchased surplus.", stock_unavailable: "Stock is unavailable; confirmation is blocked."
};
export function PlanningProcurementExtension({ run, revisionKey, disabled, onChanged, apiClient = requestJson }: ProcurementExtensionProps & { apiClient?: typeof requestJson }) {
  const [preview, setPreview] = useState<ProcurementPreview | null>(null), [capturedKey, setCapturedKey] = useState("");
  const [decisions, setDecisions] = useState<ProcurementDecisions>(empty), [acknowledged, setAcknowledged] = useState<string[]>([]);
  const [edited, setEdited] = useState(false), [open, setOpen] = useState(false), [pending, setPending] = useState(false), [error, setError] = useState("");
  const [conflict, setConflict] = useState(false), [receipt, setReceipt] = useState<ProcurementConfirmation | null>(null), [now, setNow] = useState(Date.now);
  const lifetime = useRef<AbortController | null>(null), busy = useRef(false), errorRef = useRef<HTMLParagraphElement>(null);
  const lastAttempt = useRef<string | null>(null), [uncertain, setUncertain] = useState(false);
  const currentRun = useRef(run?.id); currentRun.current = run?.id;
  const stale = Boolean(preview && (conflict || capturedKey !== revisionKey || preview.runRevision !== run?.revision || new Date(preview.expiresAt).getTime() <= now));
  useEffect(() => { const controller = new AbortController(); lifetime.current = controller; return () => controller.abort(); }, []);
  useEffect(() => { if (!preview) return; const timer = window.setInterval(() => setNow(Date.now()), 1000); return () => window.clearInterval(timer); }, [preview?.id]);
  useEffect(() => { if (open && error) errorRef.current?.focus(); }, [open, error]);
  function change(next: ProcurementDecisions) { setDecisions(next); setEdited(true); setAcknowledged([]); }
  function purchaseDecision(itemId: number, update: Partial<ProcurementPurchaseDecision>) {
    const previous = decisions.purchaseDecisions.find(row => row.shopping_item_id === itemId);
    const next = { ...previous, shopping_item_id: itemId, ...update } as ProcurementPurchaseDecision;
    if (next.decision === "recorded_in_pantry") { delete next.quantity; delete next.accept_surplus; }
    change({ ...decisions, purchaseDecisions: [...decisions.purchaseDecisions.filter(row => row.shopping_item_id !== itemId), next] });
  }
  async function create(reset = false) {
    if (!run || busy.current || disabled) return;
    busy.current = true; setPending(true); setError(""); setOpen(true);
    const signal = lifetime.current!.signal, id = run.id, key = revisionKey;
    const chosen = reset ? empty() : decisions;
    try {
      const response = await apiClient<{ preview: ProcurementPreview }>(`/api/planning/procurement-runs/${id}/preview`, { method: "POST", signal,
        body: JSON.stringify({ expected_revision: run.revision, expiry_decisions: chosen.expiryDecisions, purchase_decisions: chosen.purchaseDecisions }) });
      if (signal.aborted || currentRun.current !== id) return;
      setPreview(response.preview); setDecisions(response.preview.decisions); setCapturedKey(key); setEdited(false); setAcknowledged([]); setConflict(false); setReceipt(null);
      lastAttempt.current = null; setUncertain(false); setNow(Date.now());
    } catch (reason) { if (!signal.aborted && currentRun.current === id) { setError((reason as Error).message); setConflict(true); } }
    finally { busy.current = false; if (!signal.aborted) setPending(false); }
  }
  async function confirm(retry = false) {
    if (!preview || busy.current || (!retry && (stale || edited || disabled || preview.result.blocked))) return;
    const payload = retry ? lastAttempt.current : JSON.stringify({ preview_id: preview.id, expected_revision: preview.runRevision,
      acknowledgements: acknowledged, expiry_decisions: preview.decisions.expiryDecisions, purchase_decisions: preview.decisions.purchaseDecisions });
    if (!payload) return;
    lastAttempt.current = payload; busy.current = true; setPending(true); setError("");
    const signal = lifetime.current!.signal, id = preview.runId;
    try {
      const response = await apiClient<{ confirmation: ProcurementConfirmation }>(`/api/planning/procurement-runs/${id}/confirm`, { method: "POST", body: payload, signal });
      if (signal.aborted || currentRun.current !== id) return;
      setReceipt(response.confirmation); setPreview(null); setDecisions(empty()); setAcknowledged([]); setEdited(false); setUncertain(false); lastAttempt.current = null; onChanged();
    } catch (reason) {
      if (signal.aborted || currentRun.current !== id) return;
      setError((reason as Error).message);
      if (reason instanceof ApiRequestError && reason.status >= 400 && reason.status < 500) { setConflict(true); lastAttempt.current = null; setUncertain(false); }
      else setUncertain(true);
    } finally { busy.current = false; if (!signal.aborted) setPending(false); }
  }
  const complete = preview && preview.result.requiredAcknowledgements.every(id => acknowledged.includes(id));
  const secondaryActions = <>
    <button className="button button-secondary" type="button" disabled={pending || disabled || !run || uncertain} onClick={() => { if (window.confirm("Discard review decisions and read a fresh shopping preview?")) void create(true); }}>Create fresh shopping preview</button>
    <button className="button button-secondary" type="button" disabled={pending} onClick={() => { if (window.confirm("Discard this shopping review? A saved server preview expires automatically; confirmed changes remain saved.")) { setPreview(null); setError(""); setReceipt(null); setDecisions(empty()); setAcknowledged([]); setOpen(false); lastAttempt.current = null; setUncertain(false); } }}>Discard shopping review</button>
  </>;
  return <section className="procurement-summary" data-extension="planning-procurement" aria-label="Shopping preview">
    <div className="panel-heading"><h3>Shopping preview</h3><button className="button button-secondary" type="button" disabled={pending || disabled || !run} onClick={() => { if (preview || error || receipt) setOpen(true); else void create(true); }}>{preview || error || receipt ? "Open shopping review" : "Preview shopping needs"}</button></div>
    <p>Review the entire active run before changing its target shopping list. Planning and marking items picked do not book Pantry stock; record physical stock changes separately.</p>
    {!run ? <p>Start an active procurement run to preview shopping needs.</p> : null}
    {preview && (stale || edited) ? <p role="status">This shopping preview needs a fresh review before confirmation.</p> : null}
    {preview || error || receipt || pending ? <EditorDrawer open={open} label="Review shopping needs" onClose={() => { if (!busy.current) setOpen(false); }}>
      <div className="drawer-header panel-heading"><h2>Review shopping needs</h2><button className="button button-secondary" type="button" disabled={pending} onClick={() => setOpen(false)}>Close shopping review</button></div>
      <p role={error ? "alert" : undefined} className="recipe-error" ref={errorRef} tabIndex={-1}>{error}</p>
      {pending ? <p role="status">{lastAttempt.current ? "Confirming shopping list…" : "Reading planning and Pantry…"}</p> : null}
      {receipt ? <div role="status"><h3>Shopping list updated</h3><p>{receipt.createdItemIds.length} created, {receipt.updatedItemIds.length} updated, {receipt.removedItemIds.length} removed. Stock read at {receipt.stockReadAt}.</p><p>Pantry stock was not changed.</p></div> : null}
      {preview ? <form className="recipe-form" data-household-draft onSubmit={event => { event.preventDefault(); void confirm(); }}>
        <h3>Target shopping list: {preview.shoppingList.name}</h3>
        <p>Plan from {preview.result.demand.run.startOn} to {preview.result.demand.run.endOn}. Valid until {preview.expiresAt}.</p>
        <p>Stock read at {preview.result.demand.stockReadAt}. Confirmation reads it again; changed demand or stock requires a new preview.</p>
        <section aria-label="Proposed shopping changes"><h3>Proposed shopping changes</h3><p>Manual items and picked purchases stay untouched.</p>
          {!preview.result.changes.length ? <p>No open generated positions are needed.</p> : <ul>{preview.result.changes.map(change => <li key={`${change.ingredientId}:${change.kind}`}>
            {change.kind === "create" ? "Add" : change.kind === "update" ? "Update" : change.kind === "remove" ? "Remove" : "Keep"} {change.name}: {change.previousQuantity !== null ? `${change.previousQuantity} ${change.unit}` : "no existing position"}{change.quantity !== null && change.kind !== "keep" ? ` → ${change.quantity} ${change.unit}` : ""}{change.kind === "update" && change.previousQuantity === change.quantity ? " · meal origins refreshed" : ""}
          </li>)}</ul>}
        </section>
        {stale ? <p role="status">Out of date. Create and review a new preview.</p> : edited ? <p role="status">Decisions changed. Update the preview before confirming.</p> : null}
        <div className="stock-link-grid">{preview.result.lines.map(line => {
          const demand = preview.result.demand.ingredients.find(row => row.ingredientId === line.ingredientId);
          return <article className="recipe-detail" key={line.ingredientId}><h3>{line.name}</h3>
            <dl className="procurement-amounts"><dt>Demand</dt><dd>{demand?.totalDemand?.display ?? (demand ? "Manual check" : "0")} {line.unit}</dd>
              <dt>Stock allocated</dt><dd>{demand ? demand.allocatedStock?.display ?? "Manual check" : "0"} {line.unit}</dd><dt>Shortage</dt><dd>{line.shortage?.display ?? "Unknown"} {line.unit}</dd>
              <dt>Already purchased, not stocked</dt><dd>{line.purchased.display} {line.unit}</dd><dt>Open purchase</dt><dd>{line.purchase ?? "Manual check"} {line.unit}</dd>
              <dt>Purchased surplus</dt><dd>{line.surplus?.display ?? "Unknown"} {line.unit}</dd></dl>
            <p>Open need before rounding: {line.openNeed?.display ?? "Manual check"} {line.unit} · rounding extra: {line.roundingExtra?.display ?? "Manual check"} {line.unit}.</p>
            {demand ? <details><summary>Amounts, rounding and meal origins</summary><p>Exact shortage: {demand.shortage?.exact.numerator ?? "?"}/{demand.shortage?.exact.denominator ?? "?"} {line.unit}. Stock read: {demand.readStock?.display ?? "Unknown"}; eligible: {demand.eligibleStock?.display ?? "Unknown"}; remaining: {demand.remainingStock?.display ?? "Unknown"}.</p><p>Before purchase decisions: rounded purchase {demand.purchase?.display ?? "Manual check"}; rounding extra {demand.roundingExtra?.display ?? "Unknown"}.</p><ul>{demand.sources.map(source => <li key={`${source.mealId}:${source.recipeLineId}`}>{source.scheduledOn} · {source.recipeTitle} · {source.demand?.display ?? source.note} {source.demand ? line.unit : ""}</li>)}</ul></details> : null}
          </article>;
        })}</div>
        <fieldset className="recipe-fields" disabled={pending || uncertain}>
          {preview.result.expiryOptions.map(option => { const decision = decisions.expiryDecisions.find(row => row.item_id === option.itemId && row.scheduled_on === option.scheduledOn); return <label key={`${option.itemId}:${option.scheduledOn}`} className="procurement-check"><input type="checkbox" checked={decision?.include === true} onChange={event => change({ ...decisions,
            expiryDecisions: [...decisions.expiryDecisions.filter(row => row.item_id !== option.itemId || row.scheduled_on !== option.scheduledOn), { item_id: option.itemId, scheduled_on: option.scheduledOn, expected_item_fingerprint: option.fingerprint, include: event.target.checked }] })} />Include {option.ingredientName}: {option.quantity} {option.unit} in {option.storageZone}, best before {option.bestBefore}, for cooking on {option.scheduledOn}. This is your explicit review, not a food-safety assessment.</label>; })}
          {preview.result.purchases.map(purchase => {
            const decision = decisions.purchaseDecisions.find(row => row.shopping_item_id === purchase.itemId);
            return <div className="recipe-detail" key={purchase.generationId}><h3>Picked: {purchase.name} · {purchase.quantity} {purchase.unit}</h3><label>Purchase handling for {purchase.name}<select required value={decision?.decision ?? ""} onChange={event => {
              if (!event.target.value) { change({ ...decisions, purchaseDecisions: decisions.purchaseDecisions.filter(row => row.shopping_item_id !== purchase.itemId) }); return; }
              purchaseDecision(purchase.itemId, event.target.value === "recorded_in_pantry" ? { decision: "recorded_in_pantry" } : { decision: "purchased_not_stocked", quantity: purchase.quantity, accept_surplus: false });
            }}><option value="">Choose how this purchase was handled</option><option value="recorded_in_pantry">Recorded separately in Pantry</option><option value="purchased_not_stocked">Purchased, still available outside stock</option></select></label>
              {decision?.decision === "purchased_not_stocked" ? <><label>Available purchased quantity for {purchase.name}<input inputMode="decimal" required maxLength={64} value={decision.quantity ?? ""} onChange={event => purchaseDecision(purchase.itemId, { quantity: event.target.value })} /></label>
                <label className="procurement-check"><input type="checkbox" checked={decision.accept_surplus === true} onChange={event => purchaseDecision(purchase.itemId, { accept_surplus: event.target.checked })} />Accept any purchased surplus shown for {purchase.name}</label></> : null}
            </div>;
          })}
          {preview.result.reviews.map(review => <label className="procurement-check" key={review.id}><input type="checkbox" checked={acknowledged.includes(review.id)} disabled={stale || edited || review.blocking} onChange={event => setAcknowledged(current => event.target.checked ? [...current, review.id] : current.filter(id => id !== review.id))} />{labels[review.code] ?? "Review stock"} {review.detail}{review.blocking ? " Update the preview after resolving this decision." : ""}</label>)}
        </fieldset>
        <div className="item-actions">{secondaryActions}</div>
        <div className="drawer-actions"><button className="button button-secondary" type="button" disabled={pending || disabled || uncertain || !run} onClick={() => void create(false)}>Update shopping preview</button>
          <button className="button button-primary" type="submit" disabled={pending || disabled || stale || edited || uncertain || preview.result.blocked || !complete}>Confirm shopping update</button></div>
      </form> : null}
      {uncertain ? <div role="status"><p>The outcome is uncertain. Retry the same confirmation to recover its receipt; it cannot add the same items twice.</p><button className="button button-primary" type="button" disabled={pending || disabled} onClick={() => void confirm(true)}>Retry same confirmation</button></div> : null}
      {!preview ? <div className="drawer-actions">{secondaryActions}</div> : null}
    </EditorDrawer> : null}
  </section>;
}
