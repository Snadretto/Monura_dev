"use client";

import React, { useEffect, useRef, useState } from "react";
import { RecipeEditor } from "@/components/modules/recipes/recipe-editor";
import { StarterRecipePicker } from "@/components/modules/recipes/starter-recipe-picker";
import { RecipeUrlImporter } from "@/components/modules/recipes/recipe-url-importer";
import { requestJson } from "@/lib/client/api-client";
import { scaledRecipeAmount } from "@/lib/client/recipe-helpers";
import { parseServings } from "@/lib/quantities";
import type { Recipe } from "@/lib/types";

function RecipeDetail({ recipe, pending, hasDraft, onEdit, onArchive }: {
  recipe: Recipe;
  pending: boolean;
  hasDraft: boolean;
  onEdit: () => void;
  onArchive: () => void;
}) {
  const [servings, setServings] = useState(recipe.baseServings);
  let amounts: string[] = [];
  let error = "";
  try {
    parseServings(servings);
    amounts = recipe.ingredients.map(line => scaledRecipeAmount(line, recipe.baseServings, servings));
  } catch (reason) { error = reason instanceof Error ? reason.message : "Enter valid servings."; }
  return <article className="recipe-detail">
    <div className="panel-heading"><div><p className="panel-kicker">{recipe.archived ? "Archived recipe" : "Recipe"}</p><h3>{recipe.title}</h3></div>
      <div className="item-actions">
        <button className="button button-secondary" type="button" disabled={pending || hasDraft} onClick={onEdit}>Edit recipe</button>
        <button className="button button-secondary" type="button" disabled={pending || hasDraft} onClick={onArchive}>{recipe.archived ? "Restore recipe" : "Archive recipe"}</button>
      </div>
    </div>
    {hasDraft ? <p>Resume or discard your existing draft before editing another recipe.</p> : null}
    <label>View for servings<input inputMode="decimal" maxLength={64} value={servings} aria-describedby="recipe-scale-help" aria-invalid={Boolean(error)} onChange={event => setServings(event.target.value)} /></label>
    <p id="recipe-scale-help">Base recipe: {recipe.baseServings} servings. Preview amounts are rounded to three decimal places; the saved recipe stays unchanged.</p>
    {error ? <p role="alert" className="recipe-error">{error}</p> : <ul className="recipe-amounts">
      {recipe.ingredients.map((line, index) => <li key={line.id}><strong>{line.ingredientName}</strong><span>{amounts[index]}</span>{line.note ? <p>{line.note}</p> : null}</li>)}
    </ul>}
    <h4>Preparation</h4><p>Preparation text, cooking times and equipment sizes describe the base recipe. Adjust them when changing servings.</p>
    <p className="recipe-preparation">{recipe.instructions || "No preparation notes yet."}</p>
    {recipe.sourceUrl ? <a href={recipe.sourceUrl} target="_blank" rel="noopener noreferrer">Inspiration or source</a> : null}
  </article>;
}

export function RecipeBook({ apiClient = requestJson, onChanged }: { apiClient?: typeof requestJson; onChanged?: () => void }) {
  const [recipes, setRecipes] = useState<Recipe[]>([]);
  const [search, setSearch] = useState("");
  const [archived, setArchived] = useState("false");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [pending, setPending] = useState(false);
  const [reload, setReload] = useState(0);
  // undefined means no draft; null means a new recipe draft.
  const [editorRecipe, setEditorRecipe] = useState<Recipe | null | undefined>(undefined);
  const [editorOpen, setEditorOpen] = useState(false);
  const [starterMounted, setStarterMounted] = useState(false);
  const [starterOpen, setStarterOpen] = useState(false);
  const [importMounted, setImportMounted] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const lifetime = useRef<AbortController | null>(null);
  const busy = useRef(false);
  const selected = recipes.find(recipe => recipe.id === selectedId);

  useEffect(() => {
    const controller = new AbortController();
    lifetime.current = controller;
    return () => controller.abort();
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true); setError(""); setRecipes([]);
    const timer = window.setTimeout(() => {
      const query = new URLSearchParams({ search, archived });
      void apiClient<{ recipes: Recipe[] }>(`/api/recipes?${query}`, { signal: controller.signal })
        .then(payload => {
          if (controller.signal.aborted) return;
          setRecipes(payload.recipes);
          setSelectedId(current => payload.recipes.some(recipe => recipe.id === current) ? current : payload.recipes[0]?.id || null);
        })
        .catch(reason => { if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : "Could not load recipes."); })
        .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    }, search ? 200 : 0);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [apiClient, search, archived, reload]);

  function openEditor(recipe: Recipe | null) {
    setEditorRecipe(recipe); setEditorOpen(true); setNotice("");
  }

  async function toggleArchive(recipe: Recipe) {
    if (busy.current || !window.confirm(recipe.archived ? `Restore "${recipe.title}"?` : `Archive "${recipe.title}"?`)) return;
    busy.current = true; setPending(true); setNotice("");
    const signal = lifetime.current!.signal;
    try {
      await apiClient<{ recipe: Recipe }>(`/api/recipes/${recipe.id}`, {
        method: "PATCH", signal, body: JSON.stringify({ expected_revision: recipe.revision, archived: !recipe.archived })
      });
      if (signal.aborted) return;
      setNotice(recipe.archived ? "Recipe restored." : "Recipe archived.");
      setReload(value => value + 1);
      onChanged?.();
    } catch (reason) { if (!signal.aborted) setNotice(reason instanceof Error ? reason.message : "Could not update recipe. Refresh the recipe book and try again."); }
    finally { busy.current = false; if (!signal.aborted) setPending(false); }
  }

  return <section className="inventory-panel recipe-book" aria-label="Recipe book">
    <div className="panel-heading"><div><p className="panel-kicker">Recipes</p><h2>Your household recipe book</h2></div>
      <div className="item-actions"><button className="button button-secondary" type="button" disabled={pending || editorRecipe !== undefined || importMounted} onClick={() => { setStarterMounted(true); setStarterOpen(true); }}>Add Swiss starter recipes</button>
        <button className="button button-secondary" type="button" disabled={pending || starterMounted || editorRecipe !== undefined} onClick={() => { setImportMounted(true); setImportOpen(true); }}>{importMounted ? "Resume URL import" : "Import recipe from URL"}</button>
        <button className="button button-secondary" type="button" disabled={pending || starterMounted || editorRecipe !== undefined} onClick={() => { setImportMounted(true); setImportOpen(true); }}>Search Betty Bossi</button>
        <button className="button button-primary" type="button" disabled={pending || starterMounted || importMounted} onClick={() => editorRecipe === undefined ? openEditor(null) : setEditorOpen(true)}>{editorRecipe === undefined ? "New recipe" : "Resume recipe draft"}</button></div>
    </div>
    <div className="recipe-filters">
      <label>Search recipes<input type="search" maxLength={120} placeholder="Title or ingredient" value={search} onChange={event => setSearch(event.target.value)} /></label>
      <label>Show recipes<select value={archived} onChange={event => setArchived(event.target.value)}><option value="false">Active</option><option value="true">Archived</option><option value="all">All recipes</option></select></label>
      <button className="button button-secondary" type="button" disabled={loading || pending} onClick={() => setReload(value => value + 1)}>Refresh recipes</button>
    </div>
    {notice ? <p role="status">{notice}</p> : null}
    {loading ? <p role="status">Loading recipes…</p> : error ? <div role="alert"><p>{error}</p><button className="button button-secondary" type="button" onClick={() => setReload(value => value + 1)}>Retry recipes</button></div> : !recipes.length ? <div className="empty-state"><strong>{search || archived !== "false" ? "No matching recipes." : "No recipes yet."}</strong><p>{search || archived !== "false" ? "Try a different search or show active recipes." : "Create your first recipe and reuse its ingredients in other recipes."}</p></div> : <div className="recipe-layout">
      <div className="recipe-list" aria-label="Recipes">{recipes.map(recipe => <button type="button" key={recipe.id} className={`shopping-list-card${selectedId === recipe.id ? " is-active" : ""}`} aria-pressed={selectedId === recipe.id} onClick={() => setSelectedId(recipe.id)}>
        <strong>{recipe.title}</strong><span>{recipe.baseServings} servings · {recipe.ingredients.length} ingredients{recipe.archived ? " · Archived" : ""}</span>
      </button>)}</div>
      {selected ? <RecipeDetail key={`${selected.id}:${selected.revision}`} recipe={selected} pending={pending || starterMounted || importMounted} hasDraft={editorRecipe !== undefined} onEdit={() => openEditor(selected)} onArchive={() => void toggleArchive(selected)} /> : null}
    </div>}
    {importMounted ? <RecipeUrlImporter open={importOpen} apiClient={apiClient} onClose={() => setImportOpen(false)} onDiscard={() => { setImportMounted(false); setImportOpen(false); }}
      onSaved={recipe => { setImportMounted(false); setImportOpen(false); setSelectedId(recipe.id); setSearch(""); setArchived("false"); setNotice("Imported recipe saved."); setReload(value => value + 1); onChanged?.(); }} /> : null}
    {starterMounted ? <StarterRecipePicker open={starterOpen} apiClient={apiClient} onClose={() => setStarterOpen(false)}
      onDiscard={() => { setStarterOpen(false); setStarterMounted(false); }}
      onAdded={result => { setStarterOpen(false); setStarterMounted(false); setSearch(""); setArchived("false"); setSelectedId(result.recipeIds[0] || null);
        setNotice(`${result.added} starter recipes added. ${result.skipped} previously added recipes skipped.`); setReload(value => value + 1); onChanged?.(); }} /> : null}
    {editorRecipe !== undefined ? <RecipeEditor recipe={editorRecipe} open={editorOpen} apiClient={apiClient} onClose={() => setEditorOpen(false)}
      onDiscard={() => { setEditorOpen(false); setEditorRecipe(undefined); }}
      onSaved={recipe => {
        setEditorOpen(false); setEditorRecipe(undefined); setSelectedId(recipe.id);
        setNotice("Recipe saved."); setSearch(""); setArchived(recipe.archived ? "true" : "false"); setReload(value => value + 1); onChanged?.();
      }} /> : null}
  </section>;
}
