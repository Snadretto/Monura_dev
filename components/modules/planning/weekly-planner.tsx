"use client";
import React, { useEffect, useRef, useState } from "react";
import { MealEditor, MealIngredients } from "./meal-editor";
import { ProcurementRunEditor } from "./procurement-run-editor";
import { requestJson } from "@/lib/client/api-client";
import { addCalendarDays, calendarWeek, localToday } from "@/lib/planning-dates";
import type { PlannedMeal, ProcurementRun, ShoppingList } from "@/lib/types";
export type ProcurementExtensionProps = { run: ProcurementRun | null; revisionKey: string; disabled: boolean; onChanged: () => void };

const weekdays = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
export function WeeklyPlanner({ apiClient = requestJson, shoppingLists, stockExtension, procurementExtension, externalRevision = 0, externalPending = false, onPlanChanged }: { apiClient?: typeof requestJson; shoppingLists: ShoppingList[]; stockExtension?: (scheduledOn: string, onLinkChange: () => void) => React.ReactNode; procurementExtension?: (props: ProcurementExtensionProps) => React.ReactNode; externalRevision?: number; externalPending?: boolean; onPlanChanged?: () => void }) {
  const [date, setDate] = useState(localToday);
  const days = calendarWeek(date), from = days[0], to = days[days.length - 1];
  const [meals, setMeals] = useState<PlannedMeal[]>([]), [runs, setRuns] = useState<ProcurementRun[]>([]);
  const [loading, setLoading] = useState(true), [error, setError] = useState(""), [notice, setNotice] = useState("");
  const [reload, setReload] = useState(0), [pending, setPending] = useState(false);
  const [draft, setDraft] = useState<{ meal: PlannedMeal | null; date: string } | null>(null), [mealOpen, setMealOpen] = useState(false);
  const [runDraft, setRunDraft] = useState<{ run: ProcurementRun | null; from: string; to: string } | null>(null), [runOpen, setRunOpen] = useState(false);
  const controller = useRef<AbortController | null>(null), busy = useRef(false);
  const activeRun = runs.find(run => run.status === "active");
  useEffect(() => { const current = new AbortController(); controller.current = current; return () => current.abort(); }, []);
  useEffect(() => {
    const current = new AbortController(); setLoading(true); setError(""); setMeals([]); setRuns([]);
    void Promise.all([
      apiClient<{ meals: PlannedMeal[] }>(`/api/planning/meals?from=${from}&to=${to}`, { signal: current.signal }),
      apiClient<{ runs: ProcurementRun[]; activeRunId: string | null }>("/api/planning/procurement-runs", { signal: current.signal })
    ]).then(([plan, procurement]) => { if (!current.signal.aborted) { setMeals(plan.meals); setRuns(procurement.runs); } })
      .catch(error => { if (!current.signal.aborted) setError((error as Error).message); })
      .finally(() => { if (!current.signal.aborted) setLoading(false); });
    return () => current.abort();
  }, [apiClient, from, to, reload, externalRevision]);

  function changed(message: string) {
    setNotice(message); setReload(value => value + 1);
    onPlanChanged?.();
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
    await mutate(signal => apiClient(`/api/planning/meals/${meal.id}`, { method: "DELETE", signal, body: JSON.stringify({ expected_revision: meal.revision }) }), "Meal removed. Affected procurement previews are out of date.");
  }
  async function finish(run: ProcurementRun, action: "close" | "cancel") {
    const confirmation = action === "close" ? "Confirm that physical stock changes have been recorded separately in Pantry, or that you are proceeding without stock reconciliation. Close this run?" : "Cancel this procurement run? This does not change Pantry stock or manual shopping items.";
    if (!window.confirm(confirmation)) return;
    await mutate(signal => apiClient(`/api/planning/procurement-runs/${run.id}/${action}`, { method: "POST", signal,
      body: JSON.stringify({ expected_revision: run.revision, ...(action === "close" ? { inventory_reconciled: true } : { remove_open_generated: true }) }) }), `Procurement run ${action === "close" ? "closed" : "cancelled"}.`);
  }
  const hasDraft = Boolean(draft || runDraft), blocked = pending || loading || hasDraft || externalPending;

  return <section className="inventory-panel weekly-planner" aria-label="Weekly meal plan">
    <div className="panel-heading"><div><p className="panel-kicker">Week plan</p><h2>Plan meals for your household</h2></div>
      <div className="item-actions"><button className="button button-primary" type="button" disabled={pending || Boolean(runDraft)} onClick={() => { if (!draft) setDraft({ meal: null, date: from }); setMealOpen(true); }}>{draft ? "Resume meal draft" : "Plan a meal"}</button>
      {runDraft ? <button className="button button-secondary" type="button" disabled={pending || Boolean(draft)} onClick={() => setRunOpen(true)}>Resume run draft</button> : null}</div>
    </div>
    <div className="recipe-filters"><button className="button button-secondary" type="button" disabled={pending || !canShift(-7)} onClick={() => shift(-7)}>Previous week</button>
      <label>Week containing<input type="date" min="1900-01-01" max="9999-12-31" value={date} onChange={event => { if (event.target.value && event.target.validity.valid) setDate(event.target.value); }} /></label>
      <button className="button button-secondary" type="button" disabled={pending || !canShift(7)} onClick={() => shift(7)}>Next week</button>
      <button className="button button-secondary" type="button" disabled={pending || loading} onClick={() => setReload(value => value + 1)}>Refresh week plan</button></div>
    <p className="meal-week-label">Monday–Sunday · <time dateTime={from}>{from}</time> to <time dateTime={to}>{to}</time></p>
    {notice ? <p role="status">{notice}</p> : null}
    {loading ? <p role="status">Loading meal plan…</p> : error ? <div role="alert"><p>{error}</p><button className="button button-secondary" type="button" onClick={() => setReload(value => value + 1)}>Retry week plan</button></div> : <>
      <section className="procurement-summary" aria-label="Procurement run"><h3>Household procurement run</h3>
        {activeRun ? <><p><strong>Active run</strong> · <time dateTime={activeRun.startOn}>{activeRun.startOn}</time> to <time dateTime={activeRun.endOn}>{activeRun.endOn}</time> · revision {activeRun.revision}</p>
          <p>Target list: {shoppingLists.find(list => list.id === activeRun.shoppingListId)?.name || "Shopping list"}. This same run remains active across week changes.</p>
          <div className="item-actions"><button className="button button-secondary" type="button" disabled={blocked} onClick={() => { setRunDraft({ run: activeRun, from, to }); setRunOpen(true); }}>Edit run range</button>
          <button className="button button-secondary" type="button" disabled={blocked} onClick={() => void finish(activeRun, "close")}>Close run</button><button className="button button-secondary" type="button" disabled={blocked} onClick={() => void finish(activeRun, "cancel")}>Cancel run</button></div></> : <><p>No active procurement run. Start one to group meals across one or more weeks.</p><button className="button button-secondary" type="button" disabled={blocked} onClick={() => { setRunDraft({ run: null, from, to }); setRunOpen(true); }}>Start procurement run</button></>}
        <p>This run groups meals across its date range. It does not reserve stock or create shopping items; manage shopping quantities and physical stock separately.</p>
      </section>
      <div className="meal-week">{days.map((day, index) => <section className="meal-day" key={day} aria-label={`${weekdays[index]} ${day}`}><h3>{weekdays[index]}<time dateTime={day}>{day}</time></h3>
        {!meals.some(meal => meal.scheduledOn === day) ? <p>No meals planned.</p> : null}
        {meals.filter(meal => meal.scheduledOn === day).map(meal => <article className="meal-card" key={meal.id} aria-label={`${meal.recipeSnapshot.title} on ${day}`}>
          <h4>{meal.recipeSnapshot.title}</h4><p>{meal.targetServings} servings · recipe revision {meal.recipeSnapshot.recipeRevision}</p>
          {activeRun && (day < activeRun.startOn || day > activeRun.endOn) ? <p>Outside the active run.</p> : null}
          <details><summary>Saved recipe and amounts</summary><MealIngredients ingredients={meal.recipeSnapshot.ingredients} base={meal.recipeSnapshot.baseServings} target={meal.targetServings} /><p className="recipe-preparation">{meal.recipeSnapshot.instructions}</p>{meal.recipeSnapshot.sourceUrl ? <a href={meal.recipeSnapshot.sourceUrl} target="_blank" rel="noopener noreferrer">Saved recipe source</a> : null}</details>
          <div className="item-actions"><button className="action-chip" type="button" disabled={blocked} onClick={() => { setDraft({ meal, date: day }); setMealOpen(true); }}>Edit meal</button><button className="action-chip" type="button" disabled={blocked} onClick={() => void remove(meal)}>Remove meal</button></div>
        </article>)}
      </section>)}</div>
    </>}
    {draft ? <MealEditor meal={draft.meal} date={draft.date} open={mealOpen} apiClient={apiClient} onClose={() => setMealOpen(false)} onDiscard={() => { setDraft(null); setMealOpen(false); }} onSaved={() => { setDraft(null); setMealOpen(false); changed("Meal saved. Affected procurement previews are out of date."); }} /> : null}
    {runDraft ? <ProcurementRunEditor run={runDraft.run} from={runDraft.from} to={runDraft.to} lists={shoppingLists} open={runOpen} apiClient={apiClient} onClose={() => setRunOpen(false)} onDiscard={() => { setRunDraft(null); setRunOpen(false); }} onSaved={() => { setRunDraft(null); setRunOpen(false); changed("Procurement run saved. Previous previews are out of date."); }} /> : null}
    {procurementExtension?.({ run: activeRun ?? null, revisionKey: `${externalRevision}:${reload}`, disabled: blocked, onChanged: () => changed("Shopping list updated. Physical stock must still be recorded separately in Pantry.") })}
    {stockExtension?.(from, () => changed("Ingredient stock link changed. Previous procurement previews are out of date."))}
  </section>;
}
