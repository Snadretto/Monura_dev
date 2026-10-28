"use client";
import React, { useEffect, useRef, useState, type FormEvent } from "react";
import { EditorDrawer } from "@/components/ui/editor-drawer";
import { requestJson } from "@/lib/client/api-client";
import { scaledRecipeAmount } from "@/lib/client/recipe-helpers";
import { calendarDate } from "@/lib/planning-dates";
import { parseServings } from "@/lib/quantities";
import type { PlannedMeal, Recipe, RecipeIngredient } from "@/lib/types";

export function MealIngredients({ ingredients, base, target }: { ingredients: readonly RecipeIngredient[]; base: string; target: string }) {
  let amounts: string[];
  try { parseServings(target); amounts = ingredients.map(line => scaledRecipeAmount(line, base, target)); }
  catch (error) { return <p className="recipe-error" role="alert">{(error as Error).message}</p>; }
  return <ul className="recipe-amounts">{ingredients.map((line, index) => <li key={line.id}><strong>{line.ingredientName}</strong><span>{amounts[index]}</span>{line.note ? <p>{line.note}</p> : null}</li>)}</ul>;
}

export function MealEditor({ meal, date, open, apiClient, onClose, onDiscard, onSaved }: {
  meal: PlannedMeal | null; date: string; open: boolean; apiClient: typeof requestJson;
  onClose: () => void; onDiscard: () => void; onSaved: () => void;
}) {
  const [scheduledOn, setScheduledOn] = useState(meal?.scheduledOn || date);
  const [servings, setServings] = useState(meal?.targetServings || "2");
  const [recipeId, setRecipeId] = useState("");
  const [recipes, setRecipes] = useState<Recipe[]>([]);
  const [latest, setLatest] = useState<Recipe | null>(null);
  const [loading, setLoading] = useState(!meal);
  const [loadError, setLoadError] = useState("");
  const [reload, setReload] = useState(0);
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const controller = useRef<AbortController | null>(null), busy = useRef(false);
  const errorRef = useRef<HTMLParagraphElement>(null);
  useEffect(() => { const current = new AbortController(); controller.current = current; return () => current.abort(); }, []);
  useEffect(() => { if (open && error) errorRef.current?.focus(); }, [open, error]);
  useEffect(() => {
    if (meal) return;
    const current = new AbortController(); setLoading(true); setLoadError("");
    void apiClient<{ recipes: Recipe[] }>("/api/planning/recipes?archived=false", { signal: current.signal })
      .then(payload => { if (!current.signal.aborted) setRecipes(payload.recipes); })
      .catch(error => { if (!current.signal.aborted) setLoadError((error as Error).message); })
      .finally(() => { if (!current.signal.aborted) setLoading(false); });
    return () => current.abort();
  }, [apiClient, meal, reload]);
  const selected = meal?.recipeSnapshot || recipes.find(recipe => recipe.id === recipeId);
  const dirtySchedule = meal && (scheduledOn !== meal.scheduledOn || servings !== meal.targetServings);

  async function perform(work: (signal: AbortSignal) => Promise<void>) {
    if (busy.current) return;
    busy.current = true; setPending(true); setError("");
    const signal = controller.current!.signal;
    try { await work(signal); }
    catch (error) { if (!signal.aborted) setError(`${(error as Error).message} Your draft is kept.`); }
    finally { busy.current = false; if (!signal.aborted) setPending(false); }
  }
  async function save(event: FormEvent) {
    event.preventDefault();
    try { calendarDate(scheduledOn); parseServings(servings); }
    catch (error) { setError((error as Error).message); return; }
    await perform(async signal => {
      await apiClient(meal ? `/api/planning/meals/${meal.id}` : "/api/planning/meals", {
        method: meal ? "PATCH" : "POST", signal, body: JSON.stringify({ scheduled_on: scheduledOn, target_servings: servings,
          ...(meal ? { expected_revision: meal.revision } : { recipe_id: recipeId }) })
      });
      if (!signal.aborted) onSaved();
    });
  }
  async function review() {
    if (!meal) return;
    await perform(async signal => {
      const payload = await apiClient<{ recipe: Recipe }>(`/api/planning/recipes/${meal.recipeSnapshot.recipeId}`, { signal });
      if (!signal.aborted) setLatest(payload.recipe);
    });
  }
  async function refresh() {
    if (!meal || !latest || !window.confirm(`Replace this meal's saved recipe with revision ${latest.revision}?`)) return;
    await perform(async signal => {
      await apiClient(`/api/planning/meals/${meal.id}/refresh-recipe`, { method: "POST", signal,
        body: JSON.stringify({ expected_revision: meal.revision, expected_recipe_revision: latest.revision }) });
      if (!signal.aborted) onSaved();
    });
  }

  return <EditorDrawer open={open} label={meal ? "Edit planned meal" : "Plan a meal"} onClose={() => { if (!busy.current) onClose(); }}>
    <div className="drawer-header panel-heading"><div><h2>{meal ? "Edit planned meal" : "Plan a meal"}</h2><p>Closing keeps this draft in your household.</p></div><button type="button" className="button button-secondary" disabled={pending} onClick={onClose}>Close meal editor</button></div>
    <form className="recipe-form" onSubmit={event => void save(event)}>
      <p className="recipe-error" role={error ? "alert" : undefined} ref={errorRef} tabIndex={-1}>{error}</p>
      <fieldset className="recipe-fields" disabled={pending}>
        {!meal ? <>
          {loading ? <p role="status">Loading available recipes…</p> : loadError ? <div role="alert"><p>{loadError}</p><button className="button button-secondary" type="button" onClick={() => setReload(value => value + 1)}>Retry available recipes</button></div> : !recipes.length ? <p>Create or restore a recipe in Recipes before planning a meal.</p> : null}
          <label>Recipe<select required value={recipeId} disabled={loading || Boolean(loadError)} onChange={event => { setRecipeId(event.target.value); const recipe = recipes.find(recipe => recipe.id === event.target.value); if (recipe) setServings(recipe.baseServings); }}><option value="">Choose recipe</option>{recipes.map(recipe => <option key={recipe.id} value={recipe.id}>{recipe.title}</option>)}</select></label>
        </> : <p><strong>{meal.recipeSnapshot.title}</strong> · saved recipe revision {meal.recipeSnapshot.recipeRevision}</p>}
        <label>Meal date<input required type="date" min="1900-01-01" max="9999-12-31" value={scheduledOn} onChange={event => setScheduledOn(event.target.value)} /></label>
        <label>Target servings<input required inputMode="decimal" maxLength={64} value={servings} onChange={event => setServings(event.target.value)} /></label>
        <p>Use 0.001–1000 servings and up to three decimal places. Dates are local calendar dates.</p>
        {selected ? <section aria-label="Meal ingredient preview"><h3>For these servings</h3><p>Base recipe: {selected.baseServings} servings. Preview amounts are rounded to three decimal places.</p><MealIngredients ingredients={selected.ingredients} base={selected.baseServings} target={servings} /></section> : null}
        {meal ? <section className="recipe-line" aria-label="Recipe snapshot update"><h3>Saved recipe snapshot</h3><p>Recipe edits do not change this meal. Review the current recipe before replacing its saved version.</p>
          {dirtySchedule ? <p>Save your date/serving changes before replacing the recipe snapshot.</p> : null}
          <button type="button" className="button button-secondary" disabled={Boolean(dirtySchedule)} onClick={() => void review()}>Review current recipe</button>
          {latest ? <div><h4>{latest.title} · revision {latest.revision}</h4><p>Base: {latest.baseServings} servings.</p><MealIngredients ingredients={latest.ingredients} base={latest.baseServings} target={servings} /><p className="recipe-preparation">{latest.instructions}</p>
            {latest.sourceUrl ? <a href={latest.sourceUrl} target="_blank" rel="noopener noreferrer">Current recipe source</a> : null}
            {latest.archived ? <p>Restore the recipe in Recipes before updating this snapshot.</p> : <button type="button" className="button button-secondary" disabled={Boolean(dirtySchedule) || latest.revision === meal.recipeSnapshot.recipeRevision} onClick={() => void refresh()}>Use reviewed recipe version</button>}</div> : null}
        </section> : <p>The current recipe is copied when you save. Later recipe changes leave this meal unchanged.</p>}
      </fieldset>
      <div className="drawer-actions"><button type="button" className="button button-secondary" disabled={pending} onClick={() => { if (window.confirm("Discard this meal draft?")) onDiscard(); }}>Discard meal draft</button><button type="submit" className="button button-primary" disabled={pending || loading || Boolean(loadError) || (!meal && !recipeId)}>{pending ? "Saving…" : "Save meal"}</button></div>
    </form>
  </EditorDrawer>;
}
