"use client";
import React, { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { EditorDrawer } from "@/components/ui/editor-drawer";
import { ApiRequestError, requestJson, type ModuleApiClient } from "@/lib/client/api-client";
import type { StockBooking, StockBookingKind, StockBookingLine, StockBookingSource, StockBookingWorkspace } from "@/lib/stock-bookings";
type Row = {
  key: string;
  ingredient: string;
  position: string;
  quantity: string;
  unit: string;
  catalog: string;
  zone: string;
  expiry: string;
  omission: string;
};
type Pending = {
  url: string;
  method: "POST" | "PUT";
  body: string;
};
const blank = (ingredient = "", quantity = "", unit = "pcs"): Row => ({ key: crypto.randomUUID(), ingredient, position: "", quantity, unit, catalog: "", zone: "", expiry: "", omission: "" });
type Props = {
  apiClient?: ModuleApiClient;
  kind?: StockBookingKind;
  from?: string;
  onChanged?: () => void;
};
/** A replacement household client must dispose even a closed or uncertain draft. */
export function StockBookingPanel(props: Props) {
  const client = props.apiClient ?? requestJson;
  const clientKey = useMemo(() => crypto.randomUUID(), [client]);
  return <StockBookingEditor key={clientKey} {...props} apiClient={client} />;
}
/** Pantry owns both the physical writes and their independent correction history. */
function StockBookingEditor({ apiClient = requestJson, kind, from, onChanged }: Props) {
  const [open, setOpen] = useState(false);
  const [workspace, setWorkspace] = useState<StockBookingWorkspace | null>(null);
  const [source, setSource] = useState<StockBookingSource | null>(null);
  const [booking, setBooking] = useState<StockBooking | null>(null);
  const [reversing, setReversing] = useState(false);
  const [rows, setRows] = useState<Row[]>([]);
  const [reason, setReason] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [pending, setPending] = useState<Pending | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [lookup, setLookup] = useState("");
  const [loadedFrom, setLoadedFrom] = useState(from);
  const lifetime = useRef<AbortController | null>(null);
  const inFlight = useRef(false);
  useEffect(() => {
    const controller = new AbortController();
    lifetime.current = controller;
    return () => { controller.abort(); };
  }, [apiClient]);
  const title = kind === "purchase" ? "Put away purchases" : kind === "cooking" ? "Record cooking consumption" : "Stock booking history";
  function endpoint() {
    if (!kind)
      return "/api/pantry/stock-bookings";
    if (kind === "purchase")
      return "/api/planning/stock-bookings";
    const start = from || new Date().toISOString().slice(0, 10);
    const end = new Date(`${start}T12:00:00Z`);
    end.setUTCDate(end.getUTCDate() + 6);
    return `/api/recipes/stock-bookings?from=${encodeURIComponent(start)}&to=${end.toISOString().slice(0, 10)}`;
  }
  async function reload() {
    const signal = lifetime.current!.signal;
    const result = await apiClient<{
      workspace: StockBookingWorkspace;
    }>(endpoint(), { signal });
    if (!signal.aborted) {
      setWorkspace(result.workspace);
      setLoadedFrom(from);
    }
  }
  async function show() {
    setOpen(true);
    if (inFlight.current || (workspace && (kind !== "cooking" || loadedFrom === from || source || pending)))
      return;
    inFlight.current = true;
    setBusy(true);
    setError("");
    try {
      await reload();
    }
    catch (e) {
      if (!lifetime.current?.signal.aborted)
        setError((e as Error).message);
    }
    finally {
      inFlight.current = false;
      if (!lifetime.current?.signal.aborted)
        setBusy(false);
    }
  }
  function choose(selected: StockBookingSource | null, saved: StockBooking | null = null, reverse = false) {
    setSource(selected);
    setBooking(saved);
    setReversing(reverse);
    setConfirmed(false);
    setReason("");
    setError("");
    setNotice("");
    if (saved) {
      setRows([
        ...saved.current.allocations.map(a => ({ ...blank(a.ingredientId || "", a.quantity, a.unit), position: String(a.itemId) })),
        ...saved.current.skipped.map(a => ({ ...blank(a.ingredient_id), position: "skip", omission: a.reason }))
      ]);
    }
    else
      setRows(selected?.kind === "cooking" ? selected.ingredients.map(i => blank(i.id, i.quantity || "", i.unit)) : selected ? [blank()] : []);
  }
  function patch(key: string, change: Partial<Row>) { setRows(values => values.map(row => row.key === key ? { ...row, ...change } : row)); }
  function buildRequest(): Pending {
    if (!source || !workspace || !confirmed)
      throw new Error("Review and confirm the actual stock change.");
    const lines: StockBookingLine[] = [];
    const skipped: {
      ingredient_id: string;
      reason: string;
    }[] = [];
    for (const row of reversing ? [] : rows) {
      if (row.position === "skip") {
        skipped.push({ ingredient_id: row.ingredient, reason: row.omission });
        continue;
      }
      const line: StockBookingLine = { quantity: row.quantity, unit: row.unit, ...(row.ingredient ? { ingredient_id: row.ingredient } : {}) };
      if (row.position === "new") {
        const standard = workspace.catalog.find(s => String(s.id) === row.catalog);
        if (!standard)
          throw new Error("Choose a catalog identity for each new lot.");
        line.new_position = { standard_item_id: standard.id, reference_id: standard.referenceId, zone_id: Number(row.zone), best_before: row.expiry || null };
      }
      else {
        const item = workspace.items.find(i => String(i.id) === row.position);
        if (!item)
          throw new Error("Choose a current stock position for every quantity.");
        line.item_id = item.id;
        line.expected_fingerprint = item.fingerprint;
      }
      lines.push(line);
    }
    const operation_id = crypto.randomUUID();
    const body = booking ? {
      operation_id, expected_revision: booking.current.revision, confirmed: true, reason,
      ...(reversing ? {} : { lines, skipped })
    } : { operation_id, source_id: source.id, expected_source_fingerprint: source.fingerprint, confirmed: true, reason, lines, skipped };
    return {
      url: booking ? `/api/pantry/stock-bookings/${booking.id}${reversing ? "/reverse" : ""}` : source.kind === "purchase" ? "/api/planning/stock-bookings" : "/api/recipes/stock-bookings",
      method: booking && !reversing ? "PUT" : "POST", body: JSON.stringify(body)
    };
  }
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (inFlight.current)
      return;
    let request: Pending;
    try {
      request = pending || buildRequest();
    }
    catch (e) {
      setError((e as Error).message);
      return;
    }
    inFlight.current = true;
    setPending(request);
    setBusy(true);
    setError("");
    setNotice("");
    const signal = lifetime.current!.signal;
    try {
      const { result } = await apiClient<{
        result: {
          booking: StockBooking;
          replayed: boolean;
        };
      }>(request.url, { method: request.method, body: request.body, signal });
      if (signal.aborted)
        return;
      setPending(null);
      choose(null);
      setNotice(`${result.replayed ? "Previously saved" : "Saved"}: ${result.booking.source.label}. Stock and history are committed together.`);
      onChanged?.();
      try {
        await reload();
      }
      catch {
        if (!signal.aborted)
          setError("The booking was saved. Refresh stock and history to load current stock.");
      }
    }
    catch (e) {
      if (signal.aborted)
        return;
      // A failed transport or server response may have happened after COMMIT.
      // Freeze its exact request and UUID until the identical retry is resolved.
      if (e instanceof ApiRequestError && [400, 403, 404, 409, 422].includes(e.status))
        setPending(null);
      setError((e as Error).message);
    }
    finally {
      inFlight.current = false;
      if (!signal.aborted)
        setBusy(false);
    }
  }
  async function refresh() {
    if (inFlight.current || pending)
      return;
    inFlight.current = true;
    setBusy(true);
    setError("");
    try {
      await reload();
      choose(null);
    }
    catch (e) {
      if (!lifetime.current?.signal.aborted)
        setError((e as Error).message);
    }
    finally {
      inFlight.current = false;
      if (!lifetime.current?.signal.aborted)
        setBusy(false);
    }
  }
  async function loadHistory(id: string, before?: number) {
    if (inFlight.current || pending)
      return;
    inFlight.current = true;
    setBusy(true);
    setError("");
    const signal = lifetime.current!.signal;
    try {
      const result = await apiClient<{
        booking: StockBooking;
      }>(`/api/pantry/stock-bookings/${encodeURIComponent(id)}${before ? `?before_revision=${before}` : ""}`, { signal });
      if (signal.aborted)
        return;
      setWorkspace(w => w && {
        ...w, bookings: w.bookings.some(b => b.id === id) ? w.bookings.map(b => b.id !== id ? b : {
          ...result.booking, events: before ? [...result.booking.events, ...b.events].filter((e, i, all) => all.findIndex(a => a.id === e.id) === i) : result.booking.events
        }) : [result.booking, ...w.bookings]
      });
    }
    catch (e) {
      if (!signal.aborted)
        setError((e as Error).message);
    }
    finally {
      inFlight.current = false;
      if (!signal.aborted)
        setBusy(false);
    }
  }
  return <section className="stock-booking-panel">
    <button type="button" className="button button-outline" onClick={() => void show()}>{title}</button>
    {(open || workspace) && <EditorDrawer open={open} label={title} onClose={() => setOpen(false)}>
      <header className="section-header"><h2>{title}</h2><button type="button" className="button button-outline" onClick={() => setOpen(false)}>Close</button></header>
      <p>Only explicitly confirmed quantities change Pantry. Shopping checkmarks and meal plans never change stock automatically.</p>
      {error && <p role="alert">{error}</p>}{notice && <p role="status">{notice}</p>}
      {busy && <p role="status">Loading…</p>}
      <button type="button" className="button button-outline" disabled={busy || !!pending} onClick={() => void refresh()}>Refresh stock and history (discard editor)</button>
      {workspace && <>
        {kind === "cooking" && loadedFrom !== from && <p role="status">The editor retains the earlier week's sources. Finish or discard this draft, then refresh to load the selected week.</p>}
        {kind && <label>Source<select aria-label="Booking source" value={booking ? "" : source?.id || ""} disabled={busy || !!pending} onChange={e => choose(workspace.sources.find(s => s.id === e.target.value) || null)}>
          <option value="">Choose a {kind === "purchase" ? "purchased shopping item" : "planned meal"}</option>
          {workspace.sources.map(s => <option key={s.key} value={s.id}>{s.label} — {s.detail}{workspace.bookings.some(b => b.source.key === s.key && b.source.kind === s.kind) ? " (already booked; use history)" : ""}</option>)}
        </select></label>}
        {kind && !workspace.sources.length && <p>No {kind === "purchase" ? "checked shopping items" : "planned meals in this week"} available.</p>}
        {source && <form onSubmit={e => void submit(e)} data-household-draft>
          <h3>{reversing ? "Reverse" : booking ? "Correct" : "Confirm"}: {source.label}</h3><p>{source.detail}</p>
          {booking && <p>Revision {booking.current.revision}. {reversing ? "This compensates the latest allocations. Original history remains available." : "Enter the replacement total allocation, not an additional quantity."}</p>}
          {pending && <p role="status">The result is uncertain. Your confirmation is preserved. Retry sends exactly the same operation; it cannot book it twice.</p>}
          <fieldset disabled={busy || !!pending}>
            {!reversing && rows.map((row, index) => {
              const ingredient = source.ingredients.find(i => i.id === row.ingredient);
              const positions = workspace.items.filter(i => !ingredient || (i.standardItemId === ingredient.standardItemId && !!ingredient.referenceId && workspace.catalog.some(c => c.id === i.standardItemId && c.referenceId === ingredient.referenceId)));
              return <fieldset key={row.key} className="stock-booking-row"><legend>{ingredient?.name || `Purchase allocation ${index + 1}`}</legend>
                {ingredient?.note && <p>{ingredient.note}</p>}
                {ingredient && (!ingredient.standardItemId || !ingredient.referenceId) && <p>No Pantry identity is linked. Link the ingredient and refresh, or record an omission with a reason.</p>}
                <label>Stock position<select aria-label={`Stock position ${index + 1}`} required value={row.position} onChange={e => patch(row.key, { position: e.target.value })}>
                  <option value="">Choose explicitly</option>
                  {positions.map(i => <option key={i.id} value={i.id}>{i.name} · {i.storageZone} · {i.quantity} {i.unit} · {i.bestBefore || "no expiry"}</option>)}
                  {source.kind === "purchase" && <option value="new">New catalog-linked lot</option>}
                  {ingredient && <option value="skip">Not taken from Pantry (reason required)</option>}
                </select></label>
                {row.position === "skip" ? <label>Omission reason<input required maxLength={500} value={row.omission} onChange={e => patch(row.key, { omission: e.target.value })} /></label> : <>
                  {row.position === "new" && <>
                    <label>Catalog identity<select required value={row.catalog} onChange={e => { const c = workspace.catalog.find(c => String(c.id) === e.target.value); patch(row.key, { catalog: e.target.value, unit: c?.unit || row.unit }); }}><option value="">Choose catalog item</option>{workspace.catalog.map(c => <option key={c.id} value={c.id}>{c.name} ({c.unit})</option>)}</select></label>
                    <label>Storage zone<select required value={row.zone} onChange={e => patch(row.key, { zone: e.target.value })}><option value="">Choose zone</option>{workspace.zones.filter(z => z.acceptanceMode !== "freeform_only").map(z => <option key={z.id} value={z.id}>{z.name}</option>)}</select></label>
                    <label>Best before<input type="date" value={row.expiry} onChange={e => patch(row.key, { expiry: e.target.value })} /></label>
                  </>}
                  <label>Actual quantity<input aria-label={`Actual quantity ${index + 1}`} type="number" min="0.001" step="0.001" required value={row.quantity} onChange={e => patch(row.key, { quantity: e.target.value })} /></label>
                  <label>Unit<input aria-label={`Unit ${index + 1}`} required maxLength={20} value={row.unit} onChange={e => patch(row.key, { unit: e.target.value })} /></label>
                </>}
                {ingredient && <button type="button" className="button button-outline" data-household-edit onClick={() => setRows(v => [...v, blank(ingredient.id, "", ingredient.unit)])}>Split {ingredient.name} across another lot</button>}
                <button type="button" className="button button-outline" data-household-edit onClick={() => setRows(v => v.filter(r => r.key !== row.key))}>Remove allocation {index + 1}</button>
              </fieldset>;
            })}
            {!reversing && source.kind === "purchase" && <button type="button" className="button button-outline" data-household-edit onClick={() => setRows(v => [...v, blank()])}>Add allocation</button>}
            {!reversing && source.kind === "cooking" && source.ingredients.filter(i => !rows.some(r => r.ingredient === i.id)).map(i => <button key={i.id} type="button" className="button button-outline" data-household-edit onClick={() => setRows(v => [...v, blank(i.id, i.quantity || "", i.unit)])}>Review {i.name}</button>)}
            {reversing && booking?.current.allocations.map((a, i) => <p key={i}>{a.name} · {a.zone}: compensate {a.quantity} {a.unit}</p>)}
            <label>{booking ? "Correction reason (required)" : "Booking note"}<input required={!!booking} maxLength={500} value={reason} onChange={e => setReason(e.target.value)} /></label>
            <label><input type="checkbox" required checked={confirmed} onChange={e => setConfirmed(e.target.checked)} />I reviewed the actual quantities, identities, storage positions and expiry dates.</label>
          </fieldset>
          <button className="button button-primary" type="submit" disabled={busy || (!pending && !confirmed)}>{pending ? "Retry same confirmation" : reversing ? "Confirm reversal" : booking ? "Confirm correction" : "Confirm stock booking"}</button>
          <button type="button" className="button button-outline" disabled={busy || !!pending} onClick={() => choose(null)}>Discard editor</button>
        </form>}
        <h3>Recent stock bookings</h3><p>Recent bookings appear here. Use the booking ID from a receipt to find an older record.</p>
        <label>Booking ID<input value={lookup} onChange={e => setLookup(e.target.value)} /></label>
        <button type="button" className="button button-outline" disabled={busy || !!pending || !lookup.trim()} onClick={() => void loadHistory(lookup.trim())}>Look up booking</button>
        {!workspace.bookings.length && <p>No stock bookings yet.</p>}
        {workspace.bookings.map(b => <article key={b.id}>
          <h4>{b.source.label} · {b.source.kind}</h4><p>{b.current.action} · revision {b.current.revision} · {b.current.createdAt}</p>
          <button type="button" className="button button-outline" disabled={busy || !!pending} onClick={() => choose(b.source, b)}>Correct booking</button>
          <button type="button" className="button button-outline" disabled={busy || !!pending || b.current.action === "reverse"} onClick={() => choose(b.source, b, true)}>Reverse booking</button>
          <button type="button" className="button button-outline" disabled={busy || !!pending} onClick={() => void loadHistory(b.id)}>Load booking history</button>
          {b.events[0]?.revision > 1 && <button type="button" className="button button-outline" disabled={busy || !!pending} onClick={() => void loadHistory(b.id, b.events[0].revision)}>Load earlier revisions</button>}
          <details><summary>Booking history</summary><p>Booking ID: {b.id}</p>{b.events.map(e => <div key={e.id}><p>Revision {e.revision} · {e.action} · {e.createdAt} · {e.reason}</p><p>Operation: {e.id}</p>{e.changes.map((c, i) => <p key={i}>{c.name} · {c.zone}: {c.before} → {c.after} {c.unit}</p>)}{e.skipped.map(s => <p key={s.ingredient_id}>Omitted: {b.source.ingredients.find(i => i.id === s.ingredient_id)?.name} — {s.reason}</p>)}</div>)}</details>
        </article>)}
      </>}
    </EditorDrawer>}
  </section>;
}
