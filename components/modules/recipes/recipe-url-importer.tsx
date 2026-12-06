"use client";

import React, { useEffect, useRef, useState } from "react";
import { EditorDrawer } from "@/components/ui/editor-drawer";
import { RecipeSourceSearch } from "./recipe-source-search";
import { requestJson } from "@/lib/client/api-client";
import { RECIPE_UNITS } from "@/lib/client/recipe-helpers";
import { areQuantityUnitsCompatible, parseRecipeQuantity, parseServings, type QuantityUnit } from "@/lib/quantities";
import type { ImportedRecipe, RecipeImportPreview } from "@/lib/planning-import";
import type { PlanningIngredient, Recipe } from "@/lib/types";

type Line = { key: number; original: string; choice: string; name: string; preferredUnit: QuantityUnit | ""; quantity: string; unit: QuantityUnit; manual: boolean; note: string };
type Draft = { title: string; servings: string; instructions: string; attribution: string; sourceUrl: string; lines: Line[] };
const emptyLine = (key: number): Line => ({ key, original: "", choice: "", name: "", preferredUnit: "", quantity: "", unit: "g", manual: true, note: "" });
function importedDraft(recipe: ImportedRecipe, sourceUrl: string, nextKey: { current: number }): Draft {
  return { title: recipe.title, servings: recipe.baseServings || "", instructions: recipe.instructions,
    attribution: recipe.attribution, sourceUrl,
    lines: recipe.ingredients.length ? recipe.ingredients.map(row => ({ key: nextKey.current++, original: row.original, choice: "", name: row.name,
      preferredUnit: row.unit || "", quantity: row.quantity || "", unit: row.unit || "g", manual: row.quantity === null, note: row.original })) : [emptyLine(nextKey.current++)] };
}

export function RecipeUrlImporter({ open, apiClient, onClose, onDiscard, onSaved }: {
  open: boolean; apiClient: typeof requestJson; onClose: () => void; onDiscard: () => void; onSaved: (recipe: Recipe) => void;
}) {
  const [url, setUrl] = useState("");
  const [preview, setPreview] = useState<RecipeImportPreview | null>(null);
  const [selection, setSelection] = useState("");
  const [draft, setDraft] = useState<Draft | null>(null);
  const [ingredients, setIngredients] = useState<PlanningIngredient[]>([]);
  const [catalogError, setCatalogError] = useState("");
  const [loading, setLoading] = useState(true);
  const [reload, setReload] = useState(0);
  const [error, setError] = useState("");
  const [pending, setPending] = useState<"fetch" | "save" | null>(null);
  const [reviewed, setReviewed] = useState(false);
  const lifetime = useRef<AbortController | null>(null);
  const operation = useRef<AbortController | null>(null);
  const busy = useRef(false);
  const errorRef = useRef<HTMLParagraphElement>(null);
  const nextKey = useRef(0);
  useEffect(() => { const controller = new AbortController(); lifetime.current = controller; return () => { controller.abort(); operation.current?.abort(); }; }, []);
  useEffect(() => { if (open && error) errorRef.current?.focus(); }, [open, error]);
  useEffect(() => {
    const controller = new AbortController(); setLoading(true); setCatalogError("");
    void apiClient<{ ingredients: PlanningIngredient[] }>("/api/recipes/ingredients", { signal: controller.signal })
      .then(result => { if (!controller.signal.aborted) setIngredients(result.ingredients); })
      .catch(reason => { if (!controller.signal.aborted) setCatalogError(reason instanceof Error ? reason.message : "Could not load ingredient choices."); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [apiClient, reload]);

  function edit(patch: Partial<Draft>) { setDraft(current => current ? { ...current, ...patch } : current); setReviewed(false); }
  function editLine(key: number, patch: Partial<Line>) { if (draft) edit({ lines: draft.lines.map(row => row.key === key ? { ...row, ...patch } : row) }); }
  function selectRecipe(index: string, result = preview) {
    if (!result) return;
    if (draft && !window.confirm("Replace this import draft with the selected recipe?")) return;
    if (index === "") { setSelection(""); setDraft(null); setReviewed(false); return; }
    const recipe: ImportedRecipe | undefined = result.recipes[Number(index)];
    if (!recipe) return;
    setSelection(index); setReviewed(false); setError("");
    setDraft(importedDraft(recipe, result.sourceUrl, nextKey));
  }
  async function fetchPreview(event: React.FormEvent) {
    event.preventDefault();
    if (busy.current || draft && !window.confirm("Replace this import draft with a new source?")) return;
    const controller = new AbortController(); operation.current = controller;
    busy.current = true; setPending("fetch"); setError("");
    try {
      const { preview: result } = await apiClient<{ preview: RecipeImportPreview }>("/api/recipes/import", {
        method: "POST", signal: controller.signal, body: JSON.stringify({ url })
      });
      if (controller.signal.aborted || lifetime.current?.signal.aborted) return;
      setPreview(result); setDraft(null); setSelection(""); setReviewed(false);
      if (result.recipes.length === 1) {
        // No ambiguous multi-recipe auto-selection.
        const recipe = result.recipes[0];
        setSelection("0");
        setDraft(importedDraft(recipe, result.sourceUrl, nextKey));
      }
    } catch (reason) { if (!controller.signal.aborted && !lifetime.current?.signal.aborted) setError(reason instanceof Error ? reason.message : "Could not read the source. Enter the recipe manually."); }
    finally { busy.current = false; if (!lifetime.current?.signal.aborted) setPending(null); }
  }
  function manualDraft() {
    if (draft && !window.confirm("Replace this import draft with an empty recipe?")) return;
    let source: URL;
    try { source = new URL(url); if (!["http:", "https:"].includes(source.protocol) || source.username || source.password) throw new Error(); }
    catch { setError("Enter a complete public HTTP(S) source URL first."); return; }
    setSelection(""); setReviewed(false); setError("");
    setDraft({ title: "", servings: "", instructions: "", attribution: source.hostname, sourceUrl: source.href, lines: [emptyLine(nextKey.current++)] });
  }
  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (!draft || busy.current || loading || catalogError) return;
    let body;
    try {
      if (!reviewed) throw new Error("Confirm that you reviewed the complete recipe.");
      parseServings(draft.servings);
      body = { reviewed: true, title: draft.title, base_servings: draft.servings, instructions: draft.instructions, source_url: draft.sourceUrl, attribution: draft.attribution,
        ingredients: draft.lines.map((line, index) => {
          if (!line.choice) throw new Error(`Choose an ingredient identity for row ${index + 1}.`);
          if (line.manual ? !line.note.trim() : !line.quantity) throw new Error(`Confirm a quantity or a manual note for row ${index + 1}.`);
          if (!line.manual) parseRecipeQuantity(line.quantity);
          const ingredient = ingredients.find(row => row.id === line.choice);
          if (line.choice === "new" && (!line.name.trim() || !line.preferredUnit)) throw new Error(`Name the new ingredient and choose its preferred unit for row ${index + 1}.`);
          if (line.choice !== "new" && !ingredient) throw new Error("Refresh ingredient choices and review your draft.");
          const preferred = ingredient?.unit || line.preferredUnit;
          if (!line.manual && !areQuantityUnitsCompatible(preferred, line.unit)) throw new Error(`Choose a compatible unit for row ${index + 1}.`);
          return { ...(ingredient ? { ingredient_id: ingredient.id, expected_revision: ingredient.revision } : { name: line.name, preferred_unit: line.preferredUnit }),
            quantity: line.manual ? null : line.quantity, unit: line.manual ? null : line.unit, note: line.note };
        }) };
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Review the recipe."); return; }
    busy.current = true; setPending("save"); setError("");
    const signal = lifetime.current!.signal;
    try {
      const result = await apiClient<{ recipe: Recipe }>("/api/recipes/import/confirm", { method: "POST", signal, body: JSON.stringify(body) });
      if (!signal.aborted) onSaved(result.recipe);
    } catch (reason) { if (!signal.aborted) { setError(`${reason instanceof Error ? reason.message : "Could not save."} Your draft is kept. If the response was lost, refresh the recipe book before saving again.`); setReviewed(false); } }
    finally { busy.current = false; if (!signal.aborted) setPending(null); }
  }
  function close() { if (pending === "save") return; operation.current?.abort(); onClose(); }
  const selected = selection !== "" ? preview?.recipes[Number(selection)] : null;
  return <EditorDrawer open={open} label="Import recipe from URL" onClose={close}>
    <div className="panel-heading"><h2>Import recipe from URL</h2><button type="button" className="button button-secondary" disabled={pending === "save"} onClick={close}>Close import</button></div>
    <p>Public pages with Schema.org Recipe data are supported. Review the source and every field before saving. Closing keeps your draft in this household.</p>
    <p role={error ? "alert" : undefined} className="recipe-error" tabIndex={-1} ref={errorRef}>{error}</p>
    <RecipeSourceSearch open={open} disabled={Boolean(pending)} apiClient={apiClient} onSelect={source => { if (!busy.current) { setUrl(source); setError(""); } }} />
    <form className="recipe-form" onSubmit={event => void fetchPreview(event)}>
      <label>Recipe page URL<input required type="url" maxLength={2048} disabled={Boolean(pending)} value={url} onChange={event => setUrl(event.target.value)} placeholder="https://…" /></label>
      <div className="item-actions"><button className="button button-secondary" type="submit" data-household-edit disabled={Boolean(pending)}>{pending === "fetch" ? "Reading source…" : "Read recipe source"}</button>
        <button className="button button-secondary" type="button" data-household-edit disabled={Boolean(pending)} onClick={manualDraft}>Enter manually with source link</button></div>
    </form>
    {preview?.warnings.map(message => <p key={message} role="status">{message}</p>)}
    {preview && preview.recipes.length > 1 ? <div data-household-draft><label>Choose source recipe<select value={selection} disabled={Boolean(pending)} onChange={event => selectRecipe(event.target.value)}><option value="">Choose a recipe explicitly</option>{preview.recipes.map((recipe, index) => <option key={index} value={index}>{index + 1}. {recipe.title}</option>)}</select></label></div> : null}
    {draft ? <form className="recipe-form" onSubmit={event => void save(event)}>
      <fieldset disabled={Boolean(pending)}>
        <legend>Review recipe draft</legend>
        {selected?.originalYield ? <p>Source yield: {selected.originalYield}</p> : null}
        {selected?.warnings.map(message => <p key={message}>{message}</p>)}
        <label>Recipe title<input required maxLength={120} value={draft.title} onChange={event => edit({ title: event.target.value })} /></label>
        <label>Base servings<input required inputMode="decimal" maxLength={64} value={draft.servings} onChange={event => edit({ servings: event.target.value })} /></label>
        <p>Confirm servings, rather than a number of cakes or loaves. Use a decimal point and at most three decimal places.</p>
        {loading ? <p role="status">Loading ingredient choices…</p> : null}
        {catalogError ? <div role="alert"><p>{catalogError}</p></div> : null}
        <button type="button" className="button button-secondary" disabled={loading} onClick={() => { setReviewed(false); setReload(value => value + 1); }}>Refresh ingredient choices</button>
        <p>Choose each ingredient explicitly. New ingredients are saved together with the recipe. Matching names do not create Pantry links.</p>
        {draft.lines.map((line, index) => <fieldset className="recipe-line" key={line.key}>
          <legend>Imported ingredient {index + 1}</legend>
          {line.original ? <p>Source text: {line.original}</p> : null}
          <label>Ingredient identity<select required value={line.choice} disabled={loading || Boolean(catalogError)} onChange={event => editLine(line.key, { choice: event.target.value })}>
            <option value="">Choose explicitly</option><option value="new">Create new ingredient</option>{ingredients.map(row => <option key={row.id} value={row.id}>Reuse {row.name} ({row.unit})</option>)}
          </select></label>
          {line.choice === "new" ? <><label>New ingredient name<input required maxLength={120} value={line.name} onChange={event => editLine(line.key, { name: event.target.value })} /></label>
            <label>Preferred unit<select required value={line.preferredUnit} onChange={event => editLine(line.key, { preferredUnit: event.target.value as QuantityUnit })}><option value="">Choose a unit</option>{RECIPE_UNITS.map(unit => <option key={unit} value={unit}>{unit}</option>)}</select></label></> : null}
          <label className="recipe-checkbox"><input type="checkbox" checked={line.manual} onChange={event => editLine(line.key, { manual: event.target.checked })} />No measured quantity (manual check)</label>
          {!line.manual ? <div className="recipe-quantity-fields"><label>Quantity<input required inputMode="decimal" maxLength={64} value={line.quantity} onChange={event => editLine(line.key, { quantity: event.target.value })} /></label>
            <label>Unit<select value={line.unit} onChange={event => editLine(line.key, { unit: event.target.value as QuantityUnit })}>{RECIPE_UNITS.map(unit => <option key={unit} value={unit}>{unit}</option>)}</select></label></div> : null}
          <label>{line.manual ? "Manual note (required)" : "Ingredient note"}<input required={line.manual} maxLength={1000} value={line.note} onChange={event => editLine(line.key, { note: event.target.value })} /></label>
          <button type="button" className="action-chip" data-household-edit disabled={draft.lines.length === 1} onClick={() => edit({ lines: draft.lines.filter(row => row.key !== line.key) })}>Remove ingredient {index + 1}</button>
        </fieldset>)}
        <button type="button" className="button button-secondary" data-household-edit disabled={draft.lines.length >= 200} onClick={() => edit({ lines: [...draft.lines, emptyLine(nextKey.current++)] })}>Add ingredient row</button>
        <label>Preparation<textarea required rows={7} maxLength={18000} value={draft.instructions} onChange={event => edit({ instructions: event.target.value })} /></label>
        <label>Source attribution<input required maxLength={500} value={draft.attribution} onChange={event => edit({ attribution: event.target.value })} /></label>
        <label>Source URL<input required type="url" maxLength={2048} value={draft.sourceUrl} onChange={event => edit({ sourceUrl: event.target.value })} /></label>
        <p>Attribution is saved with the preparation text. Source text is kept in ingredient notes. This creates a household copy; it does not change stock, meal plans or shopping lists.</p>
        <label className="recipe-checkbox"><input type="checkbox" required checked={reviewed} onChange={event => setReviewed(event.target.checked)} />I reviewed the source, attribution, servings, preparation and every ingredient, including manual checks.</label>
      </fieldset>
      <button type="submit" className="button button-primary" disabled={Boolean(pending) || loading || Boolean(catalogError) || !reviewed}>{pending === "save" ? "Saving recipe…" : "Save reviewed recipe"}</button>
    </form> : null}
    <button type="button" className="button button-secondary" disabled={pending === "save"} onClick={() => { if (window.confirm("Discard this recipe import draft?")) { operation.current?.abort(); onDiscard(); } }}>Discard import draft</button>
  </EditorDrawer>;
}
