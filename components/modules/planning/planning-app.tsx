"use client";

import React, { useEffect, useRef, useState, type FormEvent } from "react";

import { requestJson } from "@/lib/client/api-client";
import type { ShoppingList, ShoppingListItem } from "@/lib/types";
import { WorkspaceTabs } from "@/components/ui/workspace-tabs";
import { RecipeBook } from "@/components/modules/planning/recipe-book";
import { WeeklyPlanner, type ProcurementExtensionProps } from "@/components/modules/planning/weekly-planner";

export type PlanningAppProps = {
  apiClient?: typeof requestJson;
  extension?: React.ReactNode;
  stockExtension?: (scheduledOn: string, onLinkChange: () => void) => React.ReactNode;
  procurementExtension?: (props: ProcurementExtensionProps) => React.ReactNode;
};

type ShoppingListFormState = {
  name: string;
  notes: string;
};

type ShoppingItemFormState = {
  name: string;
  amount: string;
  unit: string;
  details: string;
  notes: string;
};

const EMPTY_LIST_FORM: ShoppingListFormState = {
  name: "",
  notes: ""
};

const EMPTY_ITEM_FORM: ShoppingItemFormState = {
  name: "",
  amount: "",
  unit: "",
  details: "",
  notes: ""
};

function EmptyState({ title, detail }: { title: string; detail: string }) {
  return (
    <article className="empty-state">
      <strong>{title}</strong>
      <p>{detail}</p>
    </article>
  );
}

function formatTimestampLabel(value: string | null | undefined): string {
  if (!value) return "";

  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return "";

  return parsed.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric"
  });
}

function buildShoppingAmount(item: ShoppingListItem): string {
  return [item.amount, item.unit].filter(Boolean).join(" ");
}

function buildShoppingListDetail(list: ShoppingList): string {
  if (list.notes) return list.notes;
  if (!list.totalItems) return "No items added yet.";
  if (!list.pendingItems) return "Everything on this list is already picked.";
  return `${list.pendingItems} item${list.pendingItems === 1 ? "" : "s"} still to pick up.`;
}

function buildActiveShoppingListMeta(list: ShoppingList): string {
  const summary = `${list.pendingItems} pending, ${list.checkedItems} picked.`;
  return list.notes ? `${summary} ${list.notes}` : summary;
}

function buildShoppingItemDetail(item: ShoppingListItem): string {
  const details = [item.details, item.notes].filter(Boolean);
  if (details.length) return details.join(" · ");

  const amount = buildShoppingAmount(item);
  return amount ? `Planned amount: ${amount}.` : "Flexible item entry with no extra details yet.";
}

function chooseActiveShoppingListId(
  lists: ShoppingList[],
  preferredId: number | null
): number | null {
  if (!lists.length) return null;
  if (preferredId && lists.some((entry) => entry.id === preferredId)) return preferredId;
  return lists[0].id;
}

function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === "AbortError";
}

function errorMessage(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}

export function PlanningApp({ extension, stockExtension, procurementExtension, apiClient = requestJson }: PlanningAppProps) {
  const [planningRevision, setPlanningRevision] = useState(0);
  const [view, setView] = useState<"shopping" | "recipes" | "week">("shopping");
  const [recipesOpened, setRecipesOpened] = useState(false);
  const [weekOpened, setWeekOpened] = useState(false);
  const [shoppingLists, setShoppingLists] = useState<ShoppingList[]>([]);
  const [activeShoppingListId, setActiveShoppingListId] = useState<number | null>(null);
  const [listForm, setListForm] = useState<ShoppingListFormState>(EMPTY_LIST_FORM);
  const [editingListId, setEditingListId] = useState<number | null>(null);
  const [itemForm, setItemForm] = useState<ShoppingItemFormState>(EMPTY_ITEM_FORM);
  const [editingItemId, setEditingItemId] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [mutationPending, setMutationPending] = useState(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  const lifecycleControllerRef = useRef<AbortController | null>(null);
  const toastTimeoutRef = useRef<number | null>(null);

  const activeShoppingList =
    shoppingLists.find((entry) => entry.id === activeShoppingListId) || null;

  function notify(message: string): void {
    setToastMessage(message);
    if (toastTimeoutRef.current !== null) {
      window.clearTimeout(toastTimeoutRef.current);
    }
    toastTimeoutRef.current = window.setTimeout(() => {
      setToastMessage(null);
      toastTimeoutRef.current = null;
    }, 2_800);
  }

  async function loadShoppingLists(
    preferredId: number | null,
    signal?: AbortSignal
  ): Promise<void> {
    const payload = await apiClient<{ lists: ShoppingList[] }>("/api/shopping-lists", {
      signal
    });
    if (signal?.aborted) return;

    setShoppingLists(payload.lists);
    setActiveShoppingListId(chooseActiveShoppingListId(payload.lists, preferredId));
  }

  function startLoad(preferredId: number | null = activeShoppingListId): void {
    lifecycleControllerRef.current?.abort();
    const controller = new AbortController();
    lifecycleControllerRef.current = controller;
    setLoading(true);
    setLoadError(null);

    void loadShoppingLists(preferredId, controller.signal)
      .catch((error: unknown) => {
        if (!controller.signal.aborted && lifecycleControllerRef.current === controller) {
          setLoadError(errorMessage(error, "Could not load shopping lists."));
        }
      })
      .finally(() => {
        if (!controller.signal.aborted && lifecycleControllerRef.current === controller) {
          setLoading(false);
        }
      });
  }

  useEffect(() => {
    startLoad(null);

    return () => {
      lifecycleControllerRef.current?.abort();
      lifecycleControllerRef.current = null;
      if (toastTimeoutRef.current !== null) {
        window.clearTimeout(toastTimeoutRef.current);
      }
    };
  }, []);

  function resetListForm(): void {
    setEditingListId(null);
    setListForm(EMPTY_LIST_FORM);
  }

  function resetItemForm(): void {
    setEditingItemId(null);
    setItemForm(EMPTY_ITEM_FORM);
  }

  function selectShoppingList(id: number): void {
    setActiveShoppingListId(id);
    resetListForm();
    resetItemForm();
  }

  function startEditingList(list: ShoppingList): void {
    setActiveShoppingListId(list.id);
    setEditingListId(list.id);
    setListForm({ name: list.name, notes: list.notes });
  }

  function startEditingItem(item: ShoppingListItem): void {
    setEditingItemId(item.id);
    setItemForm({
      name: item.name,
      amount: item.amount,
      unit: item.unit,
      details: item.details,
      notes: item.notes
    });
  }

  async function performMutation(
    operation: (signal?: AbortSignal) => Promise<number | null>,
    successMessage: string,
    afterSuccess?: () => void
  ): Promise<void> {
    if (mutationPending) return;

    setMutationPending(true);
    const signal = lifecycleControllerRef.current?.signal;
    try {
      const preferredId = await operation(signal);
      await loadShoppingLists(preferredId, signal);
      if (signal?.aborted) return;
      afterSuccess?.();
      notify(successMessage);
    } catch (error) {
      if (!isAbortError(error) && !signal?.aborted) {
        notify(errorMessage(error, "Request failed."));
      }
    } finally {
      if (!signal?.aborted) { setPlanningRevision(value => value + 1); setMutationPending(false); }
    }
  }

  async function saveShoppingList(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (!listForm.name.trim()) {
      notify("List name is required.");
      return;
    }

    const listId = editingListId;
    await performMutation(
      async (signal) => {
        const response = await apiClient<{ list: ShoppingList }>(
          listId ? `/api/shopping-lists/${listId}` : "/api/shopping-lists",
          {
            method: listId ? "PATCH" : "POST",
            body: JSON.stringify(listForm),
            signal
          }
        );
        return response.list.id;
      },
      listId ? "Shopping list updated." : "Shopping list created.",
      resetListForm
    );
  }

  async function deleteActiveShoppingList(): Promise<void> {
    if (!activeShoppingList) return;
    if (!window.confirm(`Delete the shopping list "${activeShoppingList.name}"?`)) return;

    const listId = activeShoppingList.id;
    await performMutation(
      async (signal) => {
        await apiClient<{ deleted: true }>(`/api/shopping-lists/${listId}`, {
          method: "DELETE",
          signal
        });
        return null;
      },
      "Shopping list deleted.",
      () => {
        resetListForm();
        resetItemForm();
      }
    );
  }

  async function saveShoppingItem(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (!activeShoppingList) {
      notify("Create a shopping list first.");
      return;
    }
    if (!itemForm.name.trim()) {
      notify("Item name is required.");
      return;
    }

    const listId = activeShoppingList.id;
    const itemId = editingItemId;
    await performMutation(
      async (signal) => {
        await apiClient<{ item: ShoppingListItem }>(
          itemId ? `/api/shopping-items/${itemId}` : `/api/shopping-lists/${listId}/items`,
          {
            method: itemId ? "PATCH" : "POST",
            body: JSON.stringify(itemId && activeShoppingList.items.find(item => item.id === itemId)?.source === "recipe_run"
              ? { name: itemForm.name, details: itemForm.details, notes: itemForm.notes } : itemForm),
            signal
          }
        );
        return listId;
      },
      itemId ? "Shopping item updated." : "Shopping item added.",
      resetItemForm
    );
  }

  async function toggleShoppingItem(item: ShoppingListItem): Promise<void> {
    const preferredId = activeShoppingList?.id || item.shoppingListId;
    await performMutation(
      async (signal) => {
        await apiClient<{ item: ShoppingListItem }>(`/api/shopping-items/${item.id}`, {
          method: "PATCH",
          body: JSON.stringify({ is_checked: !item.isChecked }),
          signal
        });
        return preferredId;
      },
      item.isChecked ? "Shopping item reopened." : "Shopping item marked as picked."
    );
  }

  async function deleteShoppingItem(item: ShoppingListItem): Promise<void> {
    if (!window.confirm("Delete this shopping item?")) return;

    const preferredId = activeShoppingList?.id || item.shoppingListId;
    await performMutation(
      async (signal) => {
        await apiClient<{ deleted: true }>(`/api/shopping-items/${item.id}`, {
          method: "DELETE",
          signal
        });
        return preferredId;
      },
      "Shopping item deleted.",
      () => {
        if (editingItemId === item.id) resetItemForm();
      }
    );
  }

  return (
    <section className="module-view" data-module="planning">
      <header className="module-header-card">
        <div>
          <p className="eyebrow">Planning module</p>
        </div>
      </header>

      <WorkspaceTabs id="planning" label="Planning sections" tabs={[{ id: "shopping", label: "Shopping lists" }, { id: "recipes", label: "Recipes" }, { id: "week", label: "Week plan" }]} value={view} onChange={next => { setView(next); if (next === "recipes") setRecipesOpened(true); if (next === "week") setWeekOpened(true); }} />
      <div role="tabpanel" id="planning-panel-week" aria-labelledby="planning-tab-week" hidden={view !== "week"}>
        {weekOpened ? <WeeklyPlanner apiClient={apiClient} shoppingLists={shoppingLists} stockExtension={stockExtension} procurementExtension={procurementExtension} externalRevision={planningRevision} externalPending={mutationPending} onPlanChanged={() => startLoad()} /> : null}
      </div>
      <div role="tabpanel" id="planning-panel-recipes" aria-labelledby="planning-tab-recipes" hidden={view !== "recipes"}>
        {recipesOpened ? <RecipeBook apiClient={apiClient} onChanged={() => setPlanningRevision(value => value + 1)} /> : null}
      </div>
      <div role="tabpanel" id="planning-panel-shopping" aria-labelledby="planning-tab-shopping" hidden={view !== "shopping"}>
      <section className="inventory-panel shopping-panel">
        <div className="panel-heading inventory-heading">
          <div>
            <p className="panel-kicker">Shopping lists</p>
            <h2>Plan the next trip</h2>
          </div>
          <span className="panel-badge">
            {shoppingLists.length} list{shoppingLists.length === 1 ? "" : "s"}
          </span>
        </div>

        {loading ? (
          <EmptyState title="Loading Planning..." detail="Fetching your shopping lists." />
        ) : loadError ? (
          <div className="planning-list">
            <EmptyState title="Could not load Planning." detail={loadError} />
            <div className="item-actions">
              <button className="button button-secondary" type="button" onClick={() => startLoad()}>
                Retry
              </button>
            </div>
          </div>
        ) : (
          <div className="shopping-layout">
            <aside className="shopping-sidebar">
              <form className="shopping-form" onSubmit={(event) => void saveShoppingList(event)}>
                <div className="form-grid shopping-form-grid">
                  <label>
                    <span>List name</span>
                    <input
                      type="text"
                      maxLength={80}
                      required
                      disabled={mutationPending}
                      value={listForm.name}
                      onChange={(event) =>
                        setListForm((current) => ({ ...current, name: event.target.value }))
                      }
                    />
                  </label>

                  <label className="notes-field">
                    <span>Notes</span>
                    <textarea
                      rows={3}
                      maxLength={240}
                      disabled={mutationPending}
                      placeholder="Optional trip notes, store, or occasion"
                      value={listForm.notes}
                      onChange={(event) =>
                        setListForm((current) => ({ ...current, notes: event.target.value }))
                      }
                    />
                  </label>
                </div>

                <div className="drawer-actions shopping-form-actions">
                  <button className="button button-primary" type="submit" disabled={mutationPending}>
                    {editingListId ? "Save list" : "Create list"}
                  </button>
                  {editingListId ? (
                    <button
                      className="button button-secondary"
                      type="button"
                      disabled={mutationPending}
                      onClick={resetListForm}
                    >
                      Cancel
                    </button>
                  ) : null}
                </div>
              </form>

              <div className="planning-list shopping-list-stack">
                {shoppingLists.length ? (
                  shoppingLists.map((shoppingList) => {
                    const isActive = activeShoppingList?.id === shoppingList.id;
                    const chipLabel = shoppingList.pendingItems
                      ? `${shoppingList.pendingItems} pending`
                      : shoppingList.totalItems
                        ? "Picked"
                        : "Empty";

                    return (
                      <button
                        className={`shopping-list-card${isActive ? " is-active" : ""}`}
                        key={shoppingList.id}
                        type="button"
                        disabled={mutationPending}
                        onClick={() => selectShoppingList(shoppingList.id)}
                      >
                        <div className="shopping-card-top">
                          <div>
                            <strong>{shoppingList.name}</strong>
                            <p>{buildShoppingListDetail(shoppingList)}</p>
                          </div>
                          <span className={`mini-chip ${shoppingList.pendingItems ? "calm" : "fresh"}`}>
                            {chipLabel}
                          </span>
                        </div>
                        <div className="planning-meta">
                          <span>
                            {shoppingList.totalItems} item{shoppingList.totalItems === 1 ? "" : "s"}
                          </span>
                          <span>{shoppingList.checkedItems} picked</span>
                          <span>{`Updated ${formatTimestampLabel(shoppingList.updatedAt) || "recently"}`}</span>
                        </div>
                      </button>
                    );
                  })
                ) : (
                  <EmptyState
                    title="No shopping lists yet."
                    detail="Create a list above to plan a store run, barbecue, or pantry refill."
                  />
                )}
              </div>
            </aside>

            <section className="shopping-detail">
              <div className="panel-heading shopping-detail-heading">
                <div>
                  <p className="panel-kicker">Active list</p>
                  <h2>{activeShoppingList ? activeShoppingList.name : "Create a list to start"}</h2>
                  <p className="hero-text shopping-detail-copy">
                    {activeShoppingList
                      ? buildActiveShoppingListMeta(activeShoppingList)
                      : "Shopping items stay flexible, so amount, unit, details, and notes are all optional."}
                  </p>
                </div>
                {activeShoppingList ? (
                  <div className="item-actions">
                    <button
                      className="action-chip"
                      type="button"
                      disabled={mutationPending}
                      onClick={() => startEditingList(activeShoppingList)}
                    >
                      Edit list
                    </button>
                    <button
                      className="action-chip"
                      type="button"
                      disabled={mutationPending}
                      onClick={() => void deleteActiveShoppingList()}
                    >
                      Delete list
                    </button>
                  </div>
                ) : null}
              </div>

              {activeShoppingList ? (
                <form className="shopping-form" onSubmit={(event) => void saveShoppingItem(event)}>
                  <div className="form-grid shopping-form-grid">
                    <label>
                      <span>Item</span>
                      <input
                        type="text"
                        maxLength={120}
                        required
                        disabled={mutationPending}
                        value={itemForm.name}
                        onChange={(event) =>
                          setItemForm((current) => ({ ...current, name: event.target.value }))
                        }
                      />
                    </label>

                    <label>
                      <span>Amount</span>
                      <input
                        type="text"
                        maxLength={40}
                        disabled={mutationPending || activeShoppingList?.items.find(item => item.id === editingItemId)?.source === "recipe_run"}
                        placeholder="500 or 2-3"
                        value={itemForm.amount}
                        onChange={(event) =>
                          setItemForm((current) => ({ ...current, amount: event.target.value }))
                        }
                      />
                    </label>

                    <label>
                      <span>Unit</span>
                      <input
                        type="text"
                        maxLength={30}
                        disabled={mutationPending || activeShoppingList?.items.find(item => item.id === editingItemId)?.source === "recipe_run"}
                        placeholder="g, pcs, kg"
                        value={itemForm.unit}
                        onChange={(event) =>
                          setItemForm((current) => ({ ...current, unit: event.target.value }))
                        }
                      />
                    </label>

                    <label>
                      <span>Details</span>
                      <input
                        type="text"
                        maxLength={120}
                        disabled={mutationPending}
                        placeholder="Optional cut, size, brand, or type"
                        value={itemForm.details}
                        onChange={(event) =>
                          setItemForm((current) => ({ ...current, details: event.target.value }))
                        }
                      />
                    </label>

                    <label className="notes-field">
                      <span>Notes</span>
                      <textarea
                        rows={3}
                        maxLength={400}
                        disabled={mutationPending}
                        placeholder="Optional notes for this item"
                        value={itemForm.notes}
                        onChange={(event) =>
                          setItemForm((current) => ({ ...current, notes: event.target.value }))
                        }
                      />
                    </label>
                  </div>

                  <div className="drawer-actions shopping-form-actions">
                    <button className="button button-primary" type="submit" disabled={mutationPending}>
                      {editingItemId ? "Save item" : "Add item"}
                    </button>
                    {editingItemId ? (
                      <button
                        className="button button-secondary"
                        type="button"
                        disabled={mutationPending}
                        onClick={resetItemForm}
                      >
                        Cancel
                      </button>
                    ) : null}
                  </div>
                </form>
              ) : null}

              <div className="planning-list shopping-entry-list">
                {activeShoppingList ? (
                  activeShoppingList.items.length ? (
                    activeShoppingList.items.map((shoppingItem) => {
                      const meta = [
                        buildShoppingAmount(shoppingItem),
                        `Updated ${formatTimestampLabel(shoppingItem.updatedAt) || "recently"}`
                      ].filter(Boolean);

                      return (
                        <article
                          className={`planning-card shopping-entry-card${
                            shoppingItem.isChecked ? " is-checked" : ""
                          }`}
                          data-tone={shoppingItem.isChecked ? "fresh" : "calm"}
                          key={shoppingItem.id}
                        >
                          <div className="planning-card-header">
                            <strong>{shoppingItem.name}</strong>
                            <span className={`mini-chip ${shoppingItem.isChecked ? "fresh" : "calm"}`}>
                              {shoppingItem.isChecked ? "Picked" : "Pending"}
                            </span>
                          </div>
                          <p>{buildShoppingItemDetail(shoppingItem)}</p>
                          {shoppingItem.source === "recipe_run" ? <><p>From meal planning · {shoppingItem.structuredQuantity} {shoppingItem.unit}. Recalculate amounts through the shopping preview.</p>{shoppingItem.isChecked ? <p>Picked does not mean stocked. Record it separately in Pantry and review purchase handling before recalculating.</p> : null}<details><summary>Meal origins</summary><ul>{shoppingItem.provenance?.map(source => <li key={`${source.mealId}:${source.recipeLineId}`}>{source.scheduledOn} · {source.recipeTitle} · {source.demand?.display ?? source.note}</li>)}</ul></details></> : null}
                          <div className="planning-meta">
                            {meta.map((entry) => (
                              <span key={entry}>{entry}</span>
                            ))}
                          </div>
                          <div className="item-actions">
                            <button
                              className="action-chip"
                              type="button"
                              disabled={mutationPending}
                              onClick={() => startEditingItem(shoppingItem)}
                            >
                              Edit
                            </button>
                            <button
                              className="action-chip"
                              type="button"
                              disabled={mutationPending}
                              onClick={() => void toggleShoppingItem(shoppingItem)}
                            >
                              {shoppingItem.isChecked ? "Need again" : "Mark picked"}
                            </button>
                            <button
                              className="action-chip"
                              type="button"
                              disabled={mutationPending || (shoppingItem.source === "recipe_run" && shoppingItem.runStatus === "active")}
                              onClick={() => void deleteShoppingItem(shoppingItem)}
                            >
                              Delete
                            </button>
                          </div>
                        </article>
                      );
                    })
                  ) : (
                    <EmptyState
                      title="No items on this list yet."
                      detail="Add an ingredient name and fill in amount, unit, or notes only when they help."
                    />
                  )
                ) : (
                  <EmptyState
                    title="No list selected."
                    detail="Choose a shopping list or create one to start adding items."
                  />
                )}
              </div>
            </section>
          </div>
        )}
      </section>

      {extension ? extension : null}
      </div>

      {toastMessage ? (
        <div className="toast" role="status" aria-live="polite">
          {toastMessage}
        </div>
      ) : null}
    </section>
  );
}

export default PlanningApp;
