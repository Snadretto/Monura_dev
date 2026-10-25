"use client";

import React, { useEffect, useRef, useState } from "react";
import { EditorDrawer } from "@/components/ui/editor-drawer";
import { requestJson } from "@/lib/client/api-client";
import { areQuantityUnitsCompatible } from "@/lib/quantities";
import type { StarterCatalog, StarterImportResult, StarterResolution } from "@/lib/planning-starters";

export function StarterRecipePicker({ open, apiClient, onClose, onAdded, onDiscard }: {
  open: boolean; apiClient: typeof requestJson; onClose: () => void;
  onAdded: (result: StarterImportResult) => void; onDiscard: () => void;
}) {
  const [catalog, setCatalog] = useState<StarterCatalog | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [choices, setChoices] = useState<Record<string, string>>({});
  const [names, setNames] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [reload, setReload] = useState(0);
  const lifetime = useRef<AbortController | null>(null);
  const busy = useRef(false);
  useEffect(() => { const controller = new AbortController(); lifetime.current = controller; return () => controller.abort(); }, []);
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true); setError("");
    void apiClient<{ catalog: StarterCatalog }>("/api/planning/starter-recipes", { signal: controller.signal })
      .then(({ catalog }) => { if (!controller.signal.aborted) setCatalog(catalog); })
      .catch(reason => { if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : "Could not load starter recipes."); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [apiClient, reload]);
  const imported = new Set(catalog?.imported.map(row => row.templateId));
  const available = catalog?.recipes.filter(recipe => !imported.has(recipe.id)) || [];
  const selection = available.filter(recipe => selected.includes(recipe.id));
  const needed = new Set(selection.flatMap(recipe => recipe.ingredients.map(line => line.ingredientId)));
  const conflicts = (catalog?.ingredients || []).filter(ingredient => {
    if (!needed.has(ingredient.id)) return false;
    const link = catalog?.links.find(row => row.templateId === ingredient.id);
    const existing = catalog?.householdIngredients.find(row => row.id === link?.ingredientId);
    return !(existing && areQuantityUnitsCompatible(existing.unit, ingredient.unit)) &&
      (Boolean(link) || catalog?.householdIngredients.some(row => row.name.toLowerCase() === ingredient.name.toLowerCase()));
  });
  async function add(event: React.FormEvent) {
    event.preventDefault();
    if (!catalog || !selection.length || busy.current) return;
    const resolutions: StarterResolution[] = [];
    for (const ingredient of conflicts) {
      const choice = choices[ingredient.id];
      if (!choice) { setError(`Choose how to add ${ingredient.name}.`); return; }
      if (choice === "new") resolutions.push({ template_ingredient_id: ingredient.id, name: names[ingredient.id] || "" });
      else {
        const existing = catalog.householdIngredients.find(row => row.id === choice);
        if (!existing) { setError("Refresh ingredient choices and try again."); return; }
        resolutions.push({ template_ingredient_id: ingredient.id, ingredient_id: choice, expected_revision: existing.revision });
      }
    }
    const signal = lifetime.current!.signal;
    busy.current = true; setPending(true); setError("");
    try {
      const { result } = await apiClient<{ result: StarterImportResult }>("/api/planning/starter-recipes", {
        method: "POST", signal, body: JSON.stringify({ catalog_version: catalog.version, template_ids: selection.map(recipe => recipe.id), resolutions })
      });
      if (!signal.aborted) onAdded(result);
    } catch (reason) { if (!signal.aborted) setError(reason instanceof Error ? reason.message : "Could not add starter recipes. You can safely retry the same selection."); }
    finally { busy.current = false; if (!signal.aborted) setPending(false); }
  }
  return <EditorDrawer open={open} label="Add Swiss starter recipes" onClose={() => { if (!busy.current) onClose(); }}>
    <div className="panel-heading"><h2>Add Swiss starter recipes</h2><button className="button button-secondary" type="button" disabled={pending} onClick={onClose}>Close selection</button></div>
    <p>Choose from 50 independently written Swiss recipes in German, inspired by Betty Bossi and regional sources. Added copies can be edited or archived.</p>
    <p>Previously added recipes, including archived copies, will be skipped. Shared starter ingredients are reused by their saved identity. No Pantry connection is needed.</p>
    <p>Amounts can be scaled after adding a recipe. Preparation text, cooking times and equipment sizes describe the base recipe.</p>
    {loading ? <p role="status">Loading starter recipes…</p> : null}
    {error ? <div role="alert"><p>{error}</p><button className="button button-secondary" type="button" disabled={pending || loading} onClick={() => setReload(value => value + 1)}>Refresh starter recipes</button></div> : null}
    {catalog ? <form className="recipe-form starter-recipe-form" onSubmit={event => void add(event)}>
      <fieldset disabled={pending || loading}><legend>Recipe selection</legend>
        <div className="item-actions">
          <button type="button" className="button button-secondary" data-household-edit disabled={!available.length} onClick={() => setSelected(available.map(recipe => recipe.id))}>Select all available</button>
          <button type="button" className="button button-secondary" data-household-edit onClick={() => setSelected([])}>Clear selection</button>
        </div>
        <p role="status">{selection.length} selected · {catalog.imported.length} previously added</p>
        {catalog.recipes.map(recipe => <div className="starter-recipe-option" key={recipe.id}>
          <label className="recipe-checkbox"><input type="checkbox" disabled={imported.has(recipe.id)} checked={selected.includes(recipe.id) && !imported.has(recipe.id)}
            onChange={event => setSelected(current => event.target.checked ? [...current, recipe.id] : current.filter(id => id !== recipe.id))} />
            <span lang="de-CH">{recipe.title}{imported.has(recipe.id) ? " · Already added" : ""}</span></label>
          <details><summary>View recipe: {recipe.title}</summary>
            <p>{recipe.category} · {recipe.yieldNote}</p>
            <ul lang="de-CH">{recipe.ingredients.map((line, index) => <li key={index}>{catalog.ingredients.find(row => row.id === line.ingredientId)?.name}: {line.quantity === null ? "Manual check" : `${line.quantity} ${line.unit}`}{line.note ? ` · ${line.note}` : ""}</li>)}</ul>
            <p className="recipe-preparation" lang="de-CH">{recipe.instructions}</p>
            <a href={recipe.sourceUrl} target="_blank" rel="noopener noreferrer">Inspiration and reference</a>
          </details>
        </div>)}
      </fieldset>
      {conflicts.length ? <fieldset disabled={pending || loading}><legend>Review existing ingredients</legend>
        <p>A matching name needs your choice. Reuse a compatible ingredient or create one with a different name. Existing ingredients and Pantry mappings are not changed.</p>
        <button type="button" className="button button-secondary" data-household-edit onClick={() => setChoices(current => ({ ...current,
          ...Object.fromEntries(conflicts.flatMap(ingredient => {
            const match = catalog.householdIngredients.find(row => row.name.toLowerCase() === ingredient.name.toLowerCase() && areQuantityUnitsCompatible(row.unit, ingredient.unit));
            return match ? [[ingredient.id, match.id]] : [];
          })) }))}>Reuse compatible name matches</button>
        {conflicts.map(ingredient => <div className="recipe-line" key={ingredient.id}>
          <label>Ingredient choice: {ingredient.name}<select required value={choices[ingredient.id] || ""} onChange={event => setChoices(current => ({ ...current, [ingredient.id]: event.target.value }))}>
            <option value="">Choose explicitly</option><option value="new">Create with a different name</option>
            {catalog.householdIngredients.filter(row => areQuantityUnitsCompatible(row.unit, ingredient.unit)).map(row => <option key={row.id} value={row.id}>Reuse {row.name} ({row.unit})</option>)}
          </select></label>
          {choices[ingredient.id] === "new" ? <label>New name for {ingredient.name}<input required maxLength={120} value={names[ingredient.id] || ""} onChange={event => setNames(current => ({ ...current, [ingredient.id]: event.target.value }))} /></label> : null}
        </div>)}
      </fieldset> : null}
      <div className="item-actions"><button className="button button-primary" type="submit" disabled={pending || loading || !selection.length}>{pending ? "Adding recipes…" : `Add selected recipes (${selection.length})`}</button>
        <button className="button button-secondary" type="button" disabled={pending} onClick={onDiscard}>Discard selection</button></div>
      <p>All selected recipes are added together. If a request fails, you can safely retry; repeated imports do not create duplicates.</p>
    </form> : null}
  </EditorDrawer>;
}
