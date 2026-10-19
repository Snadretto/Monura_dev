"use client";

import React, { useEffect, useRef, useState, type FormEvent } from "react";
import { EditorDrawer } from "@/components/ui/editor-drawer";
import { ApiRequestError, requestJson } from "@/lib/client/api-client";
import { emptyRecipeLine, recipeDraft, recipeDraftPayload, RECIPE_UNITS, type RecipeDraftLine } from "@/lib/client/recipe-helpers";
import { areQuantityUnitsCompatible, type QuantityUnit } from "@/lib/quantities";
import type { PlanningIngredient, Recipe } from "@/lib/types";

export function RecipeEditor({ recipe, open, apiClient, onClose, onSaved, onDiscard, onIngredientsChanged }: {
  recipe: Recipe | null;
  open: boolean;
  apiClient: typeof requestJson;
  onClose: () => void;
  onSaved: (recipe: Recipe) => void;
  onDiscard: () => void;
  onIngredientsChanged?: () => void;
}) {
  const [draft, setDraft] = useState(() => recipeDraft(recipe));
  const [ingredients, setIngredients] = useState<PlanningIngredient[]>([]);
  const [loading, setLoading] = useState(true);
  const [catalogError, setCatalogError] = useState("");
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const [newName, setNewName] = useState("");
  const [newUnit, setNewUnit] = useState<QuantityUnit>("g");
  const [ingredientNotice, setIngredientNotice] = useState("");
  const [reload, setReload] = useState(0);
  const lifetime = useRef<AbortController | null>(null);
  const busy = useRef(false);
  const nextKey = useRef(draft.lines.length);
  const errorRef = useRef<HTMLParagraphElement>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const addRowRef = useRef<HTMLButtonElement>(null);
  const focusRow = useRef<number | null>(null);

  useEffect(() => {
    if (open && error) errorRef.current?.focus();
  }, [open, error]);

  useEffect(() => {
    if (focusRow.current === null || !open) return;
    formRef.current?.querySelector<HTMLSelectElement>(`[data-recipe-row="${focusRow.current}"] select`)?.focus();
    focusRow.current = null;
  }, [draft.lines, open]);

  useEffect(() => {
    const controller = new AbortController();
    lifetime.current = controller;
    return () => controller.abort();
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true); setCatalogError("");
    void apiClient<{ ingredients: PlanningIngredient[] }>("/api/planning/ingredients", { signal: controller.signal })
      .then(payload => { if (!controller.signal.aborted) setIngredients(payload.ingredients); })
      .catch(error => { if (!controller.signal.aborted) setCatalogError(error instanceof Error ? error.message : "Could not load ingredients."); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [apiClient, reload]);

  function report(error: unknown) {
    const conflict = error instanceof ApiRequestError && error.status === 409;
    setError(`${error instanceof Error ? error.message : "Could not save."}${conflict ? " Your draft is kept. Review the saved recipe before making another change." : ""}`);
  }

  function changeLine(key: number, patch: Partial<RecipeDraftLine>) {
    setDraft(current => ({ ...current, lines: current.lines.map(line => line.key === key ? { ...line, ...patch } : line) }));
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy.current || loading || catalogError) return;
    let payload: ReturnType<typeof recipeDraftPayload>;
    try {
      if (newName.trim()) throw new Error("Create the new ingredient or clear its name before saving the recipe.");
      payload = recipeDraftPayload(draft, ingredients);
    }
    catch (error) { report(error); return; }
    busy.current = true; setPending(true); setError("");
    const signal = lifetime.current!.signal;
    try {
      const response = await apiClient<{ recipe: Recipe }>(recipe ? `/api/planning/recipes/${recipe.id}` : "/api/planning/recipes", {
        method: recipe ? "PATCH" : "POST", signal,
        body: JSON.stringify({ ...payload, ...(recipe ? { expected_revision: recipe.revision } : {}) })
      });
      if (!signal.aborted) onSaved(response.recipe);
    } catch (error) { if (!signal.aborted) report(error); }
    finally { busy.current = false; if (!signal.aborted) setPending(false); }
  }

  async function createIngredient() {
    if (busy.current || !newName.trim()) return;
    busy.current = true; setPending(true); setError(""); setIngredientNotice("");
    const signal = lifetime.current!.signal;
    try {
      const { ingredient } = await apiClient<{ ingredient: PlanningIngredient }>("/api/planning/ingredients", {
        method: "POST", signal, body: JSON.stringify({ name: newName.trim(), unit: newUnit })
      });
      if (signal.aborted) return;
      setIngredients(current => [...current, ingredient].sort((a, b) => a.name.localeCompare(b.name)));
      setDraft(current => {
        const empty = current.lines.find(line => !line.ingredientId);
        return empty ? { ...current, lines: current.lines.map(line => line.key === empty.key ? { ...line, ingredientId: ingredient.id, unit: ingredient.unit } : line) } : current;
      });
      setNewName(""); setIngredientNotice(`${ingredient.name} created and available in the ingredient list.`);
    } catch (error) { if (!signal.aborted) report(error); }
    finally { busy.current = false; if (!signal.aborted) setPending(false); }
  }

  async function unlinkIngredient(ingredient: PlanningIngredient) {
    if (busy.current || !window.confirm(`Remove the saved Pantry link for ${ingredient.name}?`)) return;
    busy.current = true; setPending(true); setError("");
    const signal = lifetime.current!.signal;
    try {
      const payload = await apiClient<{ ingredient: PlanningIngredient }>(`/api/planning/ingredients/${ingredient.id}/pantry-link`, { method: "DELETE", signal, body: JSON.stringify({ expected_revision: ingredient.revision }) });
      if (!signal.aborted) { setIngredients(current => current.map(entry => entry.id === ingredient.id ? payload.ingredient : entry)); setIngredientNotice("Saved stock link removed. Recipe quantities are unchanged."); onIngredientsChanged?.(); }
    } catch (error) { if (!signal.aborted) report(error); }
    finally { busy.current = false; if (!signal.aborted) setPending(false); }
  }

  function moveLine(index: number, offset: number) {
    setDraft(current => {
      const lines = [...current.lines];
      [lines[index], lines[index + offset]] = [lines[index + offset], lines[index]];
      return { ...current, lines };
    });
  }

  function addLine() {
    const key = nextKey.current++;
    focusRow.current = key;
    setDraft(current => ({ ...current, lines: [...current.lines, emptyRecipeLine(key)] }));
  }

  return <EditorDrawer open={open} label={recipe ? "Edit recipe" : "New recipe"} onClose={() => { if (!busy.current) onClose(); }}>
    <div className="drawer-header panel-heading"><div><h2>{recipe ? "Edit recipe" : "New recipe"}</h2><p>Closing keeps your draft in this household.</p></div>
      <button className="button button-secondary" type="button" disabled={pending} onClick={onClose}>Close editor</button></div>
    <form className="recipe-form" ref={formRef} onSubmit={event => void save(event)}>
      <p className="recipe-error" role={error ? "alert" : undefined} tabIndex={-1} ref={errorRef}>{error}</p>
      <fieldset disabled={pending} className="recipe-fields">
        <label>Recipe title<input required maxLength={120} value={draft.title} onChange={event => setDraft({ ...draft, title: event.target.value })} /></label>
        <label>Base servings<input required inputMode="decimal" maxLength={64} value={draft.baseServings} onChange={event => setDraft({ ...draft, baseServings: event.target.value })} aria-describedby="recipe-servings-help" /></label>
        <p id="recipe-servings-help">These ingredients make this many servings. Use a positive number up to 1000, with up to three decimal places (e.g. 2.5).</p>
        <h3>Ingredients</h3>
        <p>Reuse an ingredient or create one below. Quantities use a decimal point and up to three decimal places, from 0.001 to 1,000,000.</p>
        {loading ? <p role="status">Loading ingredients…</p> : null}
        {catalogError ? <div role="alert"><p>{catalogError}</p><button type="button" className="button button-secondary" onClick={() => setReload(value => value + 1)}>Retry ingredients</button></div> : null}
        {draft.lines.map((line, index) => {
          const ingredient = ingredients.find(entry => entry.id === line.ingredientId);
          const units = ingredient ? RECIPE_UNITS.filter(unit => areQuantityUnitsCompatible(ingredient.unit, unit)) : RECIPE_UNITS;
          return <fieldset className="recipe-line" data-recipe-row={line.key} key={line.key}>
            <legend>Ingredient {index + 1}</legend>
            <label>Ingredient<select required disabled={loading || Boolean(catalogError)} value={line.ingredientId} onChange={event => {
              const selected = ingredients.find(entry => entry.id === event.target.value);
              changeLine(line.key, { ingredientId: event.target.value, ...(selected && !areQuantityUnitsCompatible(line.unit, selected.unit) ? { unit: selected.unit } : {}) });
            }}><option value="">Choose ingredient</option>{ingredients.map(entry => <option key={entry.id} value={entry.id}>{entry.name}</option>)}</select></label>
            <label className="recipe-checkbox"><input type="checkbox" data-household-edit checked={line.unquantified} onChange={event => changeLine(line.key, { unquantified: event.target.checked, ...(!event.target.checked && ingredient && !areQuantityUnitsCompatible(line.unit, ingredient.unit) ? { unit: ingredient.unit } : {}) })} />No measured quantity (manual check)</label>
            {!line.unquantified ? <div className="recipe-quantity-fields">
              <label>Quantity<input required inputMode="decimal" maxLength={64} value={line.quantity} onChange={event => changeLine(line.key, { quantity: event.target.value })} /></label>
              <label>Unit<select value={line.unit} onChange={event => changeLine(line.key, { unit: event.target.value as QuantityUnit })}>{units.map(unit => <option key={unit} value={unit}>{unit}</option>)}</select></label>
            </div> : <p>Shown as a manual check; it will not be treated as zero.</p>}
            <label>{line.unquantified ? "Note (required)" : "Ingredient note"}<input required={line.unquantified} maxLength={1000} value={line.note} placeholder={line.unquantified ? "For example: to taste" : "Optional preparation note"} onChange={event => changeLine(line.key, { note: event.target.value })} /></label>
            {ingredient?.pantryReferenceId ? <button className="button button-secondary" type="button" onClick={() => void unlinkIngredient(ingredient)}>Remove saved stock link for {ingredient.name}</button> : null}
            <div className="item-actions">
              <button className="action-chip" type="button" data-household-edit disabled={index === 0} aria-label={`Move ingredient ${index + 1} up`} onClick={() => moveLine(index, -1)}>Move up</button>
              <button className="action-chip" type="button" data-household-edit disabled={index === draft.lines.length - 1} aria-label={`Move ingredient ${index + 1} down`} onClick={() => moveLine(index, 1)}>Move down</button>
              <button className="action-chip" type="button" data-household-edit disabled={draft.lines.length === 1} aria-label={`Remove ingredient ${index + 1}`} onClick={() => { setDraft(current => ({ ...current, lines: current.lines.filter(entry => entry.key !== line.key) })); addRowRef.current?.focus(); }}>Remove</button>
            </div>
          </fieldset>;
        })}
        <button className="button button-secondary" type="button" ref={addRowRef} data-household-edit disabled={draft.lines.length >= 200} onClick={addLine}>Add ingredient row</button>
        <fieldset className="recipe-line" disabled={loading || Boolean(catalogError)}><legend>New reusable ingredient</legend>
          <p>Created ingredients are saved immediately and can be reused in other recipes.</p>
          <label>New ingredient name<input maxLength={120} value={newName} onChange={event => setNewName(event.target.value)} /></label>
          <label>Preferred unit<select value={newUnit} onChange={event => setNewUnit(event.target.value as QuantityUnit)}>{RECIPE_UNITS.map(unit => <option key={unit} value={unit}>{unit}</option>)}</select></label>
          <button className="button button-secondary" type="button" data-household-edit disabled={!newName.trim()} onClick={() => void createIngredient()}>Create ingredient</button>
          {ingredientNotice ? <p role="status">{ingredientNotice}</p> : null}
        </fieldset>
        <label>Preparation<textarea rows={7} maxLength={20000} value={draft.instructions} onChange={event => setDraft({ ...draft, instructions: event.target.value })} /></label>
        <label>Source URL (optional)<input type="url" maxLength={2048} value={draft.sourceUrl} placeholder="https://…" onChange={event => setDraft({ ...draft, sourceUrl: event.target.value })} /></label>
      </fieldset>
      <div className="drawer-actions">
        <button className="button button-secondary" type="button" disabled={pending} onClick={() => { if (window.confirm("Discard this recipe draft?")) onDiscard(); }}>Discard draft</button>
        <button className="button button-primary" type="submit" disabled={pending || loading || Boolean(catalogError)}>{pending ? "Saving…" : "Save recipe"}</button>
      </div>
    </form>
  </EditorDrawer>;
}
