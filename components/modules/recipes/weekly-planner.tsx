"use client";
import React, { useEffect, useRef, useState } from "react";
import { MealEditor, MealIngredients } from "./meal-editor";
import { requestJson } from "@/lib/client/api-client";
import { addCalendarDays, calendarWeek, localToday } from "@/lib/planning-dates";
import type { PlannedMeal } from "@/lib/types";
const weekdays = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
export type RecipesPlanningSlot = { from: string; to: string; revisionKey: string; disabled: boolean; onChanged: () => void };
export type RecipesExtensions = {
  stockExtension?: (from: string, onChanged: () => void) => React.ReactNode;
  planningExtension?: (props: RecipesPlanningSlot) => React.ReactNode;
};
export function WeeklyPlanner({ apiClient = requestJson, recipeRevision = 0, stockExtension, planningExtension }: {
  apiClient?: typeof requestJson;
  recipeRevision?: number;
} & RecipesExtensions) {
  const [date, setDate] = useState(localToday);
  const days = calendarWeek(date), from = days[0], to = days[days.length - 1];
  const [meals, setMeals] = useState<PlannedMeal[]>([]);
  const [loading, setLoading] = useState(true), [error, setError] = useState(""), [notice, setNotice] = useState("");
  const [reload, setReload] = useState(0), [pending, setPending] = useState(false);
  const [draft, setDraft] = useState<{ meal: PlannedMeal | null; date: string } | null>(null), [mealOpen, setMealOpen] = useState(false);
  const controller = useRef<AbortController | null>(null), busy = useRef(false);
  useEffect(() => { const current = new AbortController(); controller.current = current; return () => current.abort(); }, []);
  useEffect(() => {
    const current = new AbortController(); setLoading(true); setError(""); setMeals([]);
    void apiClient<{ meals: PlannedMeal[] }>(`/api/recipes/meals?from=${from}&to=${to}`, { signal: current.signal })
      .then(plan => { if (!current.signal.aborted) setMeals(plan.meals); })
      .catch(error => { if (!current.signal.aborted) setError((error as Error).message); })
      .finally(() => { if (!current.signal.aborted) setLoading(false); });
    return () => current.abort();
  }, [apiClient, from, to, reload, recipeRevision]);

  function changed(message: string) {
    setNotice(message); setReload(value => value + 1);
  }
  function shift(offset: number) { try { setDate(addCalendarDays(from, offset)); } catch { /* Calendar boundary: button is disabled. */ } }
  function canShift(offset: number) { try { addCalendarDays(from, offset); return true; } catch { return false; } }
  async function mutate(work: (signal: AbortSignal) => Promise<unknown>, message: string) {
    if (busy.current) return;
    busy.current = true; setPending(true); setNotice("");
    const signal = controller.current!.signal;
    try { await work(signal); if (!signal.aborted) changed(message); }
    catch (error) { if (!signal.aborted) setNotice(`${(error as Error).message} Refresh the week plan before trying again.`); }
    finally { busy.current = false; if (!signal.aborted) setPending(false); }
  }
  async function remove(meal: PlannedMeal) {
    if (!window.confirm(`Remove "${meal.recipeSnapshot.title}" on ${meal.scheduledOn}?`)) return;
    await mutate(signal => apiClient(`/api/recipes/meals/${meal.id}`, { method: "DELETE", signal, body: JSON.stringify({ expected_revision: meal.revision }) }), "Meal removed.");
  }
  const blocked = pending || loading || Boolean(draft);

  return <section className="inventory-panel weekly-planner" aria-label="Weekly meal plan">
    <div className="panel-heading"><div><p className="panel-kicker">Week plan</p><h2>Plan meals for your household</h2></div>
      <div className="item-actions"><button className="button button-primary" type="button" disabled={pending} onClick={() => { if (!draft) setDraft({ meal: null, date: from }); setMealOpen(true); }}>{draft ? "Resume meal draft" : "Plan a meal"}</button>
      </div>
    </div>
    <div className="recipe-filters"><button className="button button-secondary" type="button" disabled={pending || !canShift(-7)} onClick={() => shift(-7)}>Previous week</button>
      <label>Week containing<input type="date" min="1900-01-01" max="9999-12-31" value={date} onChange={event => { if (event.target.value && event.target.validity.valid) setDate(event.target.value); }} /></label>
      <button className="button button-secondary" type="button" disabled={pending || !canShift(7)} onClick={() => shift(7)}>Next week</button>
      <button className="button button-secondary" type="button" disabled={pending || loading} onClick={() => setReload(value => value + 1)}>Refresh week plan</button></div>
    <p className="meal-week-label">Monday–Sunday · <time dateTime={from}>{from}</time> to <time dateTime={to}>{to}</time></p>
    {notice ? <p role="status">{notice}</p> : null}
    {loading ? <p role="status">Loading meal plan…</p> : error ? <div role="alert"><p>{error}</p><button className="button button-secondary" type="button" onClick={() => setReload(value => value + 1)}>Retry week plan</button></div> : <>
      <div className="meal-week">{days.map((day, index) => <section className="meal-day" key={day} aria-label={`${weekdays[index]} ${day}`}><h3>{weekdays[index]}<time dateTime={day}>{day}</time></h3>
        {!meals.some(meal => meal.scheduledOn === day) ? <p>No meals planned.</p> : null}
        {meals.filter(meal => meal.scheduledOn === day).map(meal => <article className="meal-card" key={meal.id} aria-label={`${meal.recipeSnapshot.title} on ${day}`}>
          <h4>{meal.recipeSnapshot.title}</h4><p>{meal.targetServings} servings · recipe revision {meal.recipeSnapshot.recipeRevision}</p>
          <details><summary>Saved recipe and amounts</summary><MealIngredients ingredients={meal.recipeSnapshot.ingredients} base={meal.recipeSnapshot.baseServings} target={meal.targetServings} /><p className="recipe-preparation">{meal.recipeSnapshot.instructions}</p>{meal.recipeSnapshot.sourceUrl ? <a href={meal.recipeSnapshot.sourceUrl} target="_blank" rel="noopener noreferrer">Saved recipe source</a> : null}</details>
          <div className="item-actions"><button className="action-chip" type="button" disabled={blocked} onClick={() => { setDraft({ meal, date: day }); setMealOpen(true); }}>Edit meal</button><button className="action-chip" type="button" disabled={blocked} onClick={() => void remove(meal)}>Remove meal</button></div>
        </article>)}
      </section>)}</div>
    </>}
    {draft ? <MealEditor meal={draft.meal} date={draft.date} open={mealOpen} apiClient={apiClient} onClose={() => setMealOpen(false)} onDiscard={() => { setDraft(null); setMealOpen(false); }} onSaved={() => { setDraft(null); setMealOpen(false); changed("Meal saved."); }} /> : null}
    {planningExtension?.({ from, to, revisionKey: `${recipeRevision}:${reload}`, disabled: blocked, onChanged: () => changed("Meal shopping details updated. Physical stock is unchanged.") })}
    {stockExtension?.(from, () => changed("Ingredient stock link changed. Review shopping needs again."))}
  </section>;
}
