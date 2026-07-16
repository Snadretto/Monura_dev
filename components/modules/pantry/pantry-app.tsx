"use client";

import React, { useEffect, useRef, useState, type FormEvent } from "react";

import {
  buildItemAlertDetail,
  buildPantryStats,
  buildZoneSummaries,
  comparePriorityItems,
  demoItems,
  filterPantryItems,
  formatBestBefore,
  formatQuantity,
  getDefaultStats,
  getItemsForLocation,
  quantityStep,
  statusLabel,
  statusTone
} from "@/lib/client/pantry-helpers";
import { requestJson } from "@/lib/client/api-client";
import {
  isStandardPantryUnit,
  PANTRY_UNIT_OPTIONS,
  pantryQuantityInputStep
} from "@/lib/pantry-units";
import type {
  OverviewPayload,
  PantryItem,
  PantryStandardItem,
  Zone
} from "@/lib/types";

type Filters = {
  search: string;
  globalSearch: string;
  categorySearch: string;
  category: string;
  location: string;
  status: string;
};

type ItemFormState = {
  name: string;
  category: string;
  standard_item_id: string;
  storage_zone: string;
  quantity: string;
  unit: string;
  minimum_quantity: string;
  best_before: string;
  notes: string;
};

type ZoneFormState = {
  name: string;
  floor: string;
  room: string;
  details: string;
  acceptance_mode: Zone["acceptanceMode"];
};

type StandardItemFormState = {
  name: string;
  category: string;
  unit: string;
};

type PantryAppProps = {
  section: PantrySection;
  onSectionChange: (section: PantrySection) => void;
  openItemRequest: number | null;
  onOpenItemRequestHandled: (token: number) => void;
};

export type PantrySection = "inventory" | "zones";

const DEFAULT_FILTERS: Filters = {
  search: "",
  globalSearch: "",
  categorySearch: "",
  category: "all",
  location: "all",
  status: "all"
};

const DEFAULT_ITEM_FORM: ItemFormState = {
  name: "",
  category: "",
  standard_item_id: "",
  storage_zone: "",
  quantity: "1",
  unit: "pcs",
  minimum_quantity: "0",
  best_before: "",
  notes: ""
};

const DEFAULT_ZONE_FORM: ZoneFormState = {
  name: "",
  floor: "",
  room: "",
  details: "",
  acceptance_mode: "universal"
};

const DEFAULT_STANDARD_ITEM_FORM: StandardItemFormState = {
  name: "",
  category: "",
  unit: "pcs"
};

const ZONE_MODE_LABELS: Record<Zone["acceptanceMode"], string> = {
  standardized_only: "Standardized only",
  universal: "Universal",
  freeform_only: "Free-form only"
};

function EmptyState({ title, detail }: { title: string; detail: string }) {
  return (
    <article className="empty-state">
      <strong>{title}</strong>
      <p>{detail}</p>
    </article>
  );
}

function HighlightCards({
  alerts,
  fallbackTitle,
  fallbackDetail
}: {
  alerts: Array<{ tone: string; label?: string; title: string; detail: string }>;
  fallbackTitle: string;
  fallbackDetail: string;
}) {
  if (!alerts.length) {
    return (
      <article className="highlight-card">
        <small>steady state</small>
        <strong>{fallbackTitle}</strong>
        <p>{fallbackDetail}</p>
      </article>
    );
  }

  return alerts.slice(0, 3).map((alert) => (
    <article className="highlight-card" key={`${alert.title}-${alert.detail}`}>
      <small>{alert.label || alert.tone}</small>
      <strong>{alert.title}</strong>
      <p>{alert.detail}</p>
    </article>
  ));
}

function AlertCards({
  alerts,
  fallbackTitle,
  fallbackDetail
}: {
  alerts: Array<{ tone: string; label?: string; title: string; detail: string }>;
  fallbackTitle: string;
  fallbackDetail: string;
}) {
  if (!alerts.length) {
    return <EmptyState title={fallbackTitle} detail={fallbackDetail} />;
  }

  return alerts.map((alert) => (
    <article className="alert-card" data-tone={alert.tone} key={`${alert.title}-${alert.detail}`}>
      <small>{alert.label || alert.tone}</small>
      <strong>{alert.title}</strong>
      <p>{alert.detail}</p>
    </article>
  ));
}

function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === "AbortError";
}

export function PantryApp({
  section: pantrySection,
  onSectionChange,
  openItemRequest,
  onOpenItemRequestHandled
}: PantryAppProps) {
  const [zones, setZones] = useState<Zone[]>([]);
  const [standardItems, setStandardItems] = useState<PantryStandardItem[]>([]);
  const [allItems, setAllItems] = useState<PantryItem[]>([]);
  const [overview, setOverview] = useState<OverviewPayload | null>(null);
  const [filters, setFilters] = useState<Filters>(DEFAULT_FILTERS);
  const [editingItem, setEditingItem] = useState<PantryItem | null>(null);
  const [editingZone, setEditingZone] = useState<Zone | null>(null);
  const [editingStandardItem, setEditingStandardItem] = useState<PantryStandardItem | null>(null);
  const [itemEntryType, setItemEntryType] = useState<"standardized" | "freeform">("freeform");
  const [itemForm, setItemForm] = useState<ItemFormState>(DEFAULT_ITEM_FORM);
  const [zoneForm, setZoneForm] = useState<ZoneFormState>(DEFAULT_ZONE_FORM);
  const [standardItemForm, setStandardItemForm] = useState<StandardItemFormState>(
    DEFAULT_STANDARD_ITEM_FORM
  );
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [dataError, setDataError] = useState<string | null>(null);

  const toastTimeoutRef = useRef<number | null>(null);
  const handledOpenItemRequestRef = useRef<number | null>(null);
  const lifecycleControllerRef = useRef<AbortController | null>(null);

  const items = filterPantryItems(allItems, filters);
  const selectedZone =
    filters.location && filters.location !== "all"
      ? zones.find((zone) => zone.name.toLowerCase() === filters.location.toLowerCase()) || null
      : null;
  const selectedZoneItems = selectedZone ? getItemsForLocation(allItems, selectedZone.name) : allItems;
  const pantryStats = selectedZone ? buildPantryStats(selectedZoneItems) : overview?.stats || getDefaultStats();
  const pantryAlerts = selectedZoneItems
    .filter((item) => item.expiryState === "expired" || item.expiryState === "expiring" || item.isLowStock)
    .sort(comparePriorityItems)
    .map((item) => ({
      tone: statusTone(item),
      label: statusLabel(item),
      title: item.name,
      detail: buildItemAlertDetail(item)
    }));
  const pantryCategories = (
    selectedZone ? [...new Set(selectedZoneItems.map((item) => item.category))] : overview?.categories || []
  ).sort((left, right) => left.localeCompare(right));
  const controlsEnabled = Boolean(zones.length);
  const isAllZones = !selectedZone;
  const hasGlobalSearch = Boolean(filters.globalSearch.trim());
  const zoneSummaries = buildZoneSummaries(zones, allItems);
  const editorZone = zones.find((zone) => zone.name === itemForm.storage_zone) || null;

  function showToast(message: string) {
    setToastMessage(message);
    if (toastTimeoutRef.current) {
      window.clearTimeout(toastTimeoutRef.current);
    }
    toastTimeoutRef.current = window.setTimeout(() => {
      setToastMessage(null);
    }, 2600);
  }

  function openPantrySection(section: PantrySection): void {
    onSectionChange(section);
  }

  async function fetchJson<T>(url: string, options: RequestInit = {}): Promise<T> {
    return requestJson<T>(url, options);
  }

  function canCommit(signal: AbortSignal): boolean {
    return (
      !signal.aborted && lifecycleControllerRef.current?.signal === signal
    );
  }

  function currentLifecycleSignal(): AbortSignal | null {
    const signal = lifecycleControllerRef.current?.signal;
    return signal && !signal.aborted ? signal : null;
  }

  function showRequestError(signal: AbortSignal, error: unknown): void {
    if (canCommit(signal) && !isAbortError(error)) {
      showToast(error instanceof Error ? error.message : "Request failed.");
    }
  }

  async function refreshOverview(signal: AbortSignal) {
    const payload = await fetchJson<OverviewPayload>("/api/overview", { signal });
    if (canCommit(signal)) setOverview(payload);
  }

  async function refreshZones(signal: AbortSignal) {
    const payload = await fetchJson<{ zones: Zone[] }>("/api/zones", { signal });
    if (canCommit(signal)) setZones(payload.zones);
  }

  async function refreshStandardItems(signal: AbortSignal) {
    const payload = await fetchJson<{ items: PantryStandardItem[] }>(
      "/api/pantry-standard-items",
      { signal }
    );
    if (canCommit(signal)) setStandardItems(payload.items);
  }

  async function refreshAllItems(signal: AbortSignal) {
    const payload = await fetchJson<{ items: PantryItem[] }>("/api/items", { signal });
    if (canCommit(signal)) setAllItems(payload.items);
  }

  async function refreshPantry(signal: AbortSignal) {
    await Promise.all([
      refreshOverview(signal),
      refreshZones(signal),
      refreshStandardItems(signal),
      refreshAllItems(signal)
    ]);
  }

  function resetPantrySearches() {
    setFilters((current) => ({
      ...current,
      search: "",
      globalSearch: "",
      categorySearch: ""
    }));
  }

  function openEditor(item: PantryItem | null = null) {
    if (!item && !zones.length) {
      openPantrySection("zones");
      showToast("Create a zone before adding pantry items.");
      return;
    }

    setEditingItem(item);

    if (item) {
      setItemEntryType(item.standardItemId ? "standardized" : "freeform");
      setItemForm({
        name: item.name,
        category: item.category,
        standard_item_id: item.standardItemId ? String(item.standardItemId) : "",
        storage_zone: item.storageZone,
        quantity: String(item.quantity),
        unit: item.unit,
        minimum_quantity: String(item.minimumQuantity),
        best_before: item.bestBefore || "",
        notes: item.notes || ""
      });
    } else {
      const initialZone = filters.location !== "all"
        ? zones.find((zone) => zone.name === filters.location)
        : null;
      setItemEntryType(initialZone?.acceptanceMode === "standardized_only" ? "standardized" : "freeform");
      setItemForm({
        ...DEFAULT_ITEM_FORM,
        storage_zone: filters.location !== "all" ? filters.location : ""
      });
    }

    setDrawerOpen(true);
  }

  function closeEditor() {
    setEditingItem(null);
    setDrawerOpen(false);
  }

  function resetZoneForm() {
    setEditingZone(null);
    setZoneForm(DEFAULT_ZONE_FORM);
  }

  function startZoneEdit(zone: Zone) {
    setEditingZone(zone);
    setZoneForm({
      name: zone.name,
      floor: zone.floor || "",
      room: zone.room || "",
      details: zone.details || "",
      acceptance_mode: zone.acceptanceMode
    });
  }

  function resetStandardItemForm() {
    setEditingStandardItem(null);
    setStandardItemForm(DEFAULT_STANDARD_ITEM_FORM);
  }

  function startStandardItemEdit(item: PantryStandardItem) {
    setEditingStandardItem(item);
    setStandardItemForm({ name: item.name, category: item.category, unit: item.unit });
  }

  async function saveItem(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!itemForm.storage_zone.trim()) {
      showToast("Select a storage zone.");
      return;
    }
    if (itemEntryType === "standardized" && !itemForm.standard_item_id) {
      showToast("Select a standardized item.");
      return;
    }
    if (itemEntryType === "freeform" && !itemForm.name.trim()) {
      showToast("Name is required.");
      return;
    }

    const signal = currentLifecycleSignal();
    if (!signal) return;

    try {
      const payload = {
        ...itemForm,
        standard_item_id:
          itemEntryType === "standardized" ? Number(itemForm.standard_item_id) : null
      };
      if (editingItem) {
        await fetchJson(`/api/items/${editingItem.id}`, {
          method: "PATCH",
          body: JSON.stringify(payload),
          signal
        });
      } else {
        await fetchJson("/api/items", {
          method: "POST",
          body: JSON.stringify(payload),
          signal
        });
      }
      if (!canCommit(signal)) return;
      closeEditor();
      await refreshPantry(signal);
      if (!canCommit(signal)) return;
      showToast(editingItem ? "Item updated." : "Item added.");
    } catch (error) {
      showRequestError(signal, error);
    }
  }

  async function saveZone(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!zoneForm.name.trim()) {
      showToast("Zone name is required.");
      return;
    }

    const signal = currentLifecycleSignal();
    if (!signal) return;

    try {
      if (editingZone) {
        await fetchJson(`/api/zones/${editingZone.id}`, {
          method: "PATCH",
          body: JSON.stringify(zoneForm),
          signal
        });
      } else {
        await fetchJson("/api/zones", {
          method: "POST",
          body: JSON.stringify(zoneForm),
          signal
        });
      }
      if (!canCommit(signal)) return;
      resetZoneForm();
      await refreshPantry(signal);
      if (!canCommit(signal)) return;
      showToast(editingZone ? "Zone updated." : "Zone added.");
    } catch (error) {
      showRequestError(signal, error);
    }
  }

  async function saveStandardItem(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!standardItemForm.name.trim()) {
      showToast("Standardized item name is required.");
      return;
    }

    const signal = currentLifecycleSignal();
    if (!signal) return;

    try {
      if (editingStandardItem) {
        await fetchJson(`/api/pantry-standard-items/${editingStandardItem.id}`, {
          method: "PATCH",
          body: JSON.stringify(standardItemForm),
          signal
        });
      } else {
        await fetchJson("/api/pantry-standard-items", {
          method: "POST",
          body: JSON.stringify(standardItemForm),
          signal
        });
      }
      if (!canCommit(signal)) return;
      resetStandardItemForm();
      await refreshPantry(signal);
      if (!canCommit(signal)) return;
      showToast(editingStandardItem ? "Standardized item updated." : "Standardized item added.");
    } catch (error) {
      showRequestError(signal, error);
    }
  }

  async function adjustItem(id: number, delta: number) {
    const signal = currentLifecycleSignal();
    if (!signal) return;

    try {
      await fetchJson(`/api/items/${id}/adjust`, {
        method: "POST",
        body: JSON.stringify({ delta }),
        signal
      });
      if (!canCommit(signal)) return;
      await refreshPantry(signal);
      if (!canCommit(signal)) return;
      showToast(delta > 0 ? "Item restocked." : "Quantity updated.");
    } catch (error) {
      showRequestError(signal, error);
    }
  }

  async function deleteItemById(id: number) {
    if (!window.confirm("Delete this storage item?")) {
      return;
    }

    const signal = currentLifecycleSignal();
    if (!signal) return;

    try {
      await fetchJson(`/api/items/${id}`, { method: "DELETE", signal });
      if (!canCommit(signal)) return;
      await refreshPantry(signal);
      if (!canCommit(signal)) return;
      showToast("Item deleted.");
    } catch (error) {
      showRequestError(signal, error);
    }
  }

  async function deleteZoneById(id: number) {
    if (!window.confirm("Delete this zone?")) {
      return;
    }

    const signal = currentLifecycleSignal();
    if (!signal) return;

    try {
      await fetchJson(`/api/zones/${id}`, { method: "DELETE", signal });
      if (!canCommit(signal)) return;
      if (editingZone?.id === id) {
        resetZoneForm();
      }
      await refreshPantry(signal);
      if (!canCommit(signal)) return;
      showToast("Zone deleted.");
    } catch (error) {
      showRequestError(signal, error);
    }
  }

  async function deleteStandardItemById(id: number) {
    if (!window.confirm("Delete this standardized item?")) {
      return;
    }

    const signal = currentLifecycleSignal();
    if (!signal) return;

    try {
      await fetchJson(`/api/pantry-standard-items/${id}`, { method: "DELETE", signal });
      if (!canCommit(signal)) return;
      if (editingStandardItem?.id === id) {
        resetStandardItemForm();
      }
      await refreshPantry(signal);
      if (!canCommit(signal)) return;
      showToast("Standardized item deleted.");
    } catch (error) {
      showRequestError(signal, error);
    }
  }

  async function ensureDemoZones(signal: AbortSignal) {
    const existingZoneNames = new Set(zones.map((zone) => zone.name.toLowerCase()));
    const missingZoneNames = [...new Set(demoItems.map((item) => item.storage_zone))].filter(
      (zoneName) => !existingZoneNames.has(zoneName.toLowerCase())
    );

    await Promise.all(
      missingZoneNames.map((zoneName) =>
        fetchJson("/api/zones", {
          method: "POST",
          body: JSON.stringify({ name: zoneName }),
          signal
        })
      )
    );
  }

  async function loadDemoItems() {
    const signal = currentLifecycleSignal();
    if (!signal) return;

    try {
      await ensureDemoZones(signal);
      if (!canCommit(signal)) return;
      await Promise.all(
        demoItems.map((item) =>
          fetchJson("/api/items", {
            method: "POST",
            body: JSON.stringify(item),
            signal
          })
        )
      );
      if (!canCommit(signal)) return;
      await refreshPantry(signal);
      if (!canCommit(signal)) return;
      showToast("Sample pantry loaded.");
    } catch (error) {
      showRequestError(signal, error);
    }
  }

  function startLoad(): void {
    lifecycleControllerRef.current?.abort();
    const controller = new AbortController();
    lifecycleControllerRef.current = controller;
    setLoading(true);
    setDataError(null);

    void refreshPantry(controller.signal)
      .catch((error: unknown) => {
        if (!controller.signal.aborted && lifecycleControllerRef.current === controller) {
          setDataError(error instanceof Error ? error.message : "Could not load Pantry.");
        }
      })
      .finally(() => {
        if (!controller.signal.aborted && lifecycleControllerRef.current === controller) {
          setLoading(false);
        }
      });
  }

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") {
        return;
      }
      if (drawerOpen) {
        closeEditor();
      }
    };

    document.addEventListener("keydown", handleKeyDown);

    return () => {
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [drawerOpen]);

  useEffect(() => {
    startLoad();

    return () => {
      lifecycleControllerRef.current?.abort();
      lifecycleControllerRef.current = null;
      if (toastTimeoutRef.current) {
        window.clearTimeout(toastTimeoutRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (
      loading ||
      openItemRequest === null ||
      openItemRequest === handledOpenItemRequestRef.current
    ) {
      return;
    }
    handledOpenItemRequestRef.current = openItemRequest;
    onOpenItemRequestHandled(openItemRequest);
    openEditor();
  }, [loading, onOpenItemRequestHandled, openItemRequest]);

  useEffect(() => {
    if (filters.category === "all" && filters.categorySearch) {
      setFilters((current) => ({
        ...current,
        categorySearch: ""
      }));
    }
  }, [filters.category, filters.categorySearch]);

  useEffect(() => {
    if (filters.location !== "all" && !zones.some((zone) => zone.name === filters.location)) {
      setFilters((current) => ({
        ...current,
        location: "all"
      }));
    }
  }, [filters.location, zones]);

  useEffect(() => {
    if (filters.category !== "all" && !pantryCategories.includes(filters.category)) {
      setFilters((current) => ({
        ...current,
        category: "all",
        categorySearch: ""
      }));
    }
  }, [filters.category, pantryCategories]);

  const focusTitle =
    pantryStats.urgentItems === 0
      ? isAllZones
        ? "Everything is under control."
        : `${selectedZone?.name} is under control.`
      : pantryStats.urgentItems === 1
        ? isAllZones
          ? "One ingredient needs a decision."
          : `One item in ${selectedZone?.name} needs a decision.`
        : isAllZones
          ? `${pantryStats.urgentItems} items need attention next.`
          : `${pantryStats.urgentItems} items in ${selectedZone?.name} need attention.`;

  const pantryZoneNote = !zones.length
    ? "Create a zone first, then choose it here to browse that storage area."
    : hasGlobalSearch
      ? `Searching across all zones for "${filters.globalSearch.trim()}".`
      : isAllZones
        ? "Showing inventory across all zones."
        : `${selectedZone?.name} is selected. Switch back to All zones any time.`;

  const errorState = dataError ? (
    <div className="planning-list">
      <EmptyState title="Could not load Pantry." detail={dataError} />
      <div className="item-actions">
        <button className="button button-secondary" type="button" onClick={startLoad}>
          Retry Pantry
        </button>
      </div>
    </div>
  ) : loading ? (
    <EmptyState title="Loading Pantry..." detail="Fetching Pantry inventory and zones." />
  ) : null;

  return (
    <>
      <section className="module-view" data-module="pantry">
          <nav className="status-tabs pantry-section-tabs" aria-label="Pantry sections">
            <button
              className={`status-tab${pantrySection === "inventory" ? " is-active" : ""}`}
              type="button"
              aria-pressed={pantrySection === "inventory"}
              onClick={() => openPantrySection("inventory")}
            >
              Inventory &amp; alerts
            </button>
            <button
              className={`status-tab${pantrySection === "zones" ? " is-active" : ""}`}
              type="button"
              aria-pressed={pantrySection === "zones"}
              onClick={() => openPantrySection("zones")}
            >
              Zones ({zoneSummaries.length})
            </button>
          </nav>

          <div className={pantrySection === "inventory" ? "" : "hidden"} data-pantry-section="inventory">
          <header className="hero">
            <div className="hero-copy">
              <p className="eyebrow">Pantry module</p>
              <div className="hero-actions">
                <button
                  className="button button-primary"
                  type="button"
                  onClick={() => openEditor()}
                  title={!zones.length ? "Create a pantry zone first." : "Add item"}
                >
                  Add item
                </button>
                <button className="button button-secondary" type="button" onClick={() => void loadDemoItems()}>
                  Load sample stock
                </button>
                <button className="button button-secondary" type="button" onClick={() => openPantrySection("zones")}>
                  Manage zones
                </button>
              </div>
            </div>

            <section className="hero-board">
              <div className="panel-heading">
                <div>
                  <p className="panel-kicker">Shelf focus</p>
                  <h2>{focusTitle}</h2>
                </div>
                <span className="panel-badge">{pantryStats.urgentItems} urgent</span>
              </div>
              <div className="highlight-list">
                {errorState ? (
                  errorState
                ) : !zones.length ? (
                  <HighlightCards
                    alerts={[]}
                    fallbackTitle="No zones configured yet."
                    fallbackDetail="Create a zone first so pantry items can be stored somewhere."
                  />
                ) : isAllZones ? (
                  <HighlightCards
                    alerts={overview?.alerts || []}
                    fallbackTitle="No urgent shelf pressure."
                    fallbackDetail="Your current inventory has no expiry or reserve alarms."
                  />
                ) : (
                  <HighlightCards
                    alerts={pantryAlerts}
                    fallbackTitle={`No urgent pressure in ${selectedZone?.name}.`}
                    fallbackDetail="This zone has no expiry or reserve alarms right now."
                  />
                )}
              </div>
            </section>
          </header>

          <section className="stats-grid">
            <button className={`stat-card stat-card-button${filters.status === "all" ? " is-active" : ""}`} type="button" disabled={!controlsEnabled} onClick={() => {
              resetPantrySearches();
              setFilters((current) => ({ ...current, category: "all", status: "all" }));
            }}>
              <p>Total items</p>
              <strong>{pantryStats.totalItems}</strong>
              <span>{isAllZones ? `${pantryStats.storageZonesUsed} zones active` : `Viewing ${selectedZone?.name}`}</span>
            </button>
            <button className={`stat-card stat-card-button stat-card-warning${filters.status === "expiring" ? " is-active" : ""}`} type="button" disabled={!controlsEnabled} onClick={() => {
              resetPantrySearches();
              setFilters((current) => ({ ...current, category: "all", status: "expiring" }));
            }}>
              <p>Expiring soon</p>
              <strong>{pantryStats.expiringSoon}</strong>
              <span>Use within 7 days</span>
            </button>
            <button className={`stat-card stat-card-button stat-card-danger${filters.status === "expired" ? " is-active" : ""}`} type="button" disabled={!controlsEnabled} onClick={() => {
              resetPantrySearches();
              setFilters((current) => ({ ...current, category: "all", status: "expired" }));
            }}>
              <p>Expired</p>
              <strong>{pantryStats.expiredItems}</strong>
              <span>Needs immediate action</span>
            </button>
            <button className={`stat-card stat-card-button stat-card-calm${filters.status === "low" ? " is-active" : ""}`} type="button" disabled={!controlsEnabled} onClick={() => {
              resetPantrySearches();
              setFilters((current) => ({ ...current, category: "all", status: "low" }));
            }}>
              <p>Low stock</p>
              <strong>{pantryStats.lowStockItems}</strong>
              <span>At or below reserve target</span>
            </button>
          </section>

          <section className="control-strip">
            <label className="select-field">
              <span>Zone</span>
              <select
                value={filters.location}
                onChange={(event) => setFilters((current) => ({ ...current, location: event.target.value }))}
              >
                <option value="all">All zones</option>
                {zones.map((zone) => (
                  <option key={zone.id} value={zone.name}>
                    {zone.name}
                  </option>
                ))}
              </select>
            </label>

            <label className="search-field">
              <span>Search in current view</span>
              <input
                type="search"
                placeholder="Search in the selected zone or current filter..."
                value={filters.search}
                disabled={!controlsEnabled}
                onChange={(event) => setFilters((current) => ({ ...current, search: event.target.value.trim() }))}
              />
            </label>

            <label className="search-field">
              <span>Search all zones</span>
              <input
                type="search"
                placeholder="Search everywhere, across every zone..."
                value={filters.globalSearch}
                disabled={!controlsEnabled}
                onChange={(event) =>
                  setFilters((current) => ({ ...current, globalSearch: event.target.value.trim() }))
                }
              />
            </label>

            <label className="select-field">
              <span>Category</span>
              <select
                value={filters.category}
                disabled={!controlsEnabled}
                onChange={(event) =>
                  setFilters((current) => ({
                    ...current,
                    category: event.target.value,
                    categorySearch: event.target.value === "all" ? "" : current.categorySearch
                  }))
                }
              >
                <option value="all">All categories</option>
                {pantryCategories.map((category) => (
                  <option key={category} value={category}>
                    {category}
                  </option>
                ))}
              </select>
            </label>

            <label className="search-field">
              <span>Search in selected category</span>
              <input
                type="search"
                placeholder={
                  filters.category === "all"
                    ? "Choose a category first, then search inside it..."
                    : `Search inside ${filters.category}...`
                }
                value={filters.categorySearch}
                disabled={!controlsEnabled || filters.category === "all"}
                onChange={(event) =>
                  setFilters((current) => ({ ...current, categorySearch: event.target.value.trim() }))
                }
              />
            </label>
          </section>

          <p className="control-note">{pantryZoneNote}</p>

          <nav className="status-tabs" aria-label="Inventory status filter">
            {[
              { label: "All", value: "all" },
              { label: "Low stock", value: "low" },
              { label: "Expiring soon", value: "expiring" },
              { label: "Expired", value: "expired" },
              { label: "Fresh", value: "fresh" }
            ].map((status) => (
              <button
                className={`status-tab${filters.status === status.value ? " is-active" : ""}`}
                key={status.value}
                type="button"
                disabled={!controlsEnabled}
                onClick={() => setFilters((current) => ({ ...current, status: status.value }))}
              >
                {status.label}
              </button>
            ))}
          </nav>

          <section className="workspace-grid">
            <aside className="alert-panel">
              <div className="panel-heading">
                <div>
                  <p className="panel-kicker">Alert rail</p>
                  <h2>{selectedZone ? `${selectedZone.name} priority items` : "Priority items"}</h2>
                </div>
                <span className="panel-badge">
                  {pantryAlerts.length} item{pantryAlerts.length === 1 ? "" : "s"}
                </span>
              </div>
              <div className="alert-list">
                {errorState ? (
                  errorState
                ) : !zones.length ? (
                  <AlertCards
                    alerts={[]}
                    fallbackTitle="No pantry zone available yet."
                    fallbackDetail="Create a zone before adding and reviewing pantry items."
                  />
                ) : (
                  <AlertCards
                    alerts={pantryAlerts.slice(0, 10)}
                    fallbackTitle={selectedZone ? `Nothing critical in ${selectedZone.name}.` : "No active alerts."}
                    fallbackDetail={selectedZone
                      ? "This zone has no active alerts at the moment."
                      : "Nothing is expired, expiring, or below its reserve target right now."}
                  />
                )}
              </div>
            </aside>

            <section className="inventory-panel">
              <div className="panel-heading inventory-heading">
                <div>
                  <p className="panel-kicker">Inventory</p>
                  <h2>
                    {hasGlobalSearch
                      ? "All-zone search results"
                      : selectedZone
                        ? `${selectedZone.name} stock`
                        : "Current stock"}
                  </h2>
                </div>
                <span className="panel-badge">
                  {items.length} item{items.length === 1 ? "" : "s"}
                </span>
              </div>
              <div className="inventory-list">
                {errorState ? (
                  errorState
                ) : !items.length ? (
                  <EmptyState
                    title="No items match this view."
                    detail="Adjust the search, zone, category, or status filters, or add a new ingredient to start tracking."
                  />
                ) : (
                  items.map((item) => {
                    const tone = statusTone(item);
                    const reserveBase = Math.max(item.quantity, item.minimumQuantity * 2, 1);
                    const reserveWidth = Math.max(12, Math.min(100, (item.quantity / reserveBase) * 100));
                    const step = quantityStep(item.unit);

                    return (
                      <article className="item-card" data-tone={tone} key={item.id}>
                        <div className="item-top">
                          <div>
                            <p className="item-category">{item.category}</p>
                            <h3>{item.name}</h3>
                          </div>
                          <span className={`status-pill ${tone === "calm" ? "low" : tone}`}>
                            {statusLabel(item)}
                          </span>
                        </div>

                        <div className="item-meta">
                          <span>{formatQuantity(item.quantity, item.unit)}</span>
                          <span>{item.storageZone}</span>
                          <span>{formatBestBefore(item)}</span>
                        </div>

                        <div>
                          <div className="reserve-chip">
                            Reserve target: {formatQuantity(item.minimumQuantity, item.unit)}
                          </div>
                          <div className="stock-bar" aria-hidden="true">
                            <span style={{ width: `${reserveWidth}%` }}></span>
                          </div>
                        </div>

                        <p>{item.notes || "No notes recorded."}</p>

                        <div className="item-actions">
                          <button className="action-chip" type="button" onClick={() => void adjustItem(item.id, -step)}>
                            Use {step}
                          </button>
                          <button className="action-chip" type="button" onClick={() => void adjustItem(item.id, step)}>
                            Restock {step}
                          </button>
                          <button className="action-chip" type="button" onClick={() => openEditor(item)}>
                            Edit
                          </button>
                          <button className="action-chip" type="button" onClick={() => void deleteItemById(item.id)}>
                            Delete
                          </button>
                        </div>
                      </article>
                    );
                  })
                )}
              </div>
            </section>
          </section>
          </div>

          <div className={pantrySection === "zones" ? "" : "hidden"} data-pantry-section="zones">
          <header className="module-header-card">
            <div>
              <p className="eyebrow">Pantry workspace</p>
              <h1>Storage zones</h1>
              <p className="hero-text">Create and maintain the locations used by pantry inventory.</p>
            </div>
          </header>

          <section className="inventory-panel standard-items-panel">
            <div className="panel-heading inventory-heading">
              <div>
                <p className="panel-kicker">Standardized Pantry items</p>
                <h2>Reusable item catalog</h2>
              </div>
              <span className="panel-badge">
                {standardItems.length} definition{standardItems.length === 1 ? "" : "s"}
              </span>
            </div>
            <p className="zone-editor-copy">
              Catalog definitions keep names, categories, and units consistent when the same item is stored in multiple zones.
            </p>
            <div className="standard-item-layout">
              <form className="zone-form standard-item-form" onSubmit={(event) => void saveStandardItem(event)}>
                <div className="form-grid">
                  <label>
                    <span>Item name</span>
                    <input
                      type="text"
                      maxLength={120}
                      required
                      value={standardItemForm.name}
                      onChange={(event) =>
                        setStandardItemForm((current) => ({ ...current, name: event.target.value }))
                      }
                    />
                  </label>
                  <label>
                    <span>Category</span>
                    <input
                      type="text"
                      list="category-options"
                      value={standardItemForm.category}
                      onChange={(event) =>
                        setStandardItemForm((current) => ({ ...current, category: event.target.value }))
                      }
                    />
                  </label>
                  <label>
                    <span>Default unit</span>
                    <select
                      value={standardItemForm.unit}
                      onChange={(event) =>
                        setStandardItemForm((current) => ({ ...current, unit: event.target.value }))
                      }
                    >
                      {PANTRY_UNIT_OPTIONS.map((option) => (
                        <option key={option.value} value={option.value}>{option.label}</option>
                      ))}
                    </select>
                  </label>
                </div>
                <div className="drawer-actions">
                  {editingStandardItem ? (
                    <button className="button button-secondary" type="button" onClick={resetStandardItemForm}>
                      Cancel
                    </button>
                  ) : null}
                  <button className="button button-primary" type="submit">
                    {editingStandardItem ? "Save definition" : "Add definition"}
                  </button>
                </div>
              </form>
              <div className="standard-item-list">
                {!standardItems.length ? (
                  <EmptyState
                    title="No standardized items yet."
                    detail="Add a reusable food definition before using a standardized-only zone."
                  />
                ) : (
                  standardItems.map((item) => {
                    const usageCount = allItems.filter((entry) => entry.standardItemId === item.id).length;
                    return (
                      <article className="standard-item-card" key={item.id}>
                        <div>
                          <strong>{item.name}</strong>
                          <span>{item.category} · {item.unit} · {usageCount} assignment{usageCount === 1 ? "" : "s"}</span>
                        </div>
                        <div className="item-actions">
                          <button className="action-chip" type="button" onClick={() => startStandardItemEdit(item)}>
                            Edit
                          </button>
                          <button
                            className="action-chip"
                            type="button"
                            disabled={usageCount > 0}
                            onClick={() => void deleteStandardItemById(item.id)}
                          >
                            {usageCount ? "In use" : "Delete"}
                          </button>
                        </div>
                      </article>
                    );
                  })
                )}
              </div>
            </div>
          </section>

          <div className="zone-manager-layout">
            <section className="alert-panel zone-editor-panel">
              <div className="panel-heading">
                <div>
                  <p className="panel-kicker">{editingZone ? "Update zone" : "Add zone"}</p>
                  <h2>{editingZone ? `Edit ${editingZone.name}` : "Create a storage zone"}</h2>
                </div>
                <span className="panel-badge">
                  {zoneSummaries.length} zone{zoneSummaries.length === 1 ? "" : "s"}
                </span>
              </div>
              <p className="zone-editor-copy">
                Define the location and whether it accepts standardized catalog items, free-form items, or both.
              </p>

              <form className="zone-form" onSubmit={(event) => void saveZone(event)}>
                <div className="form-grid">
                  <label>
                    <span>Zone name</span>
                    <input
                      type="text"
                      maxLength={60}
                      required
                      value={zoneForm.name}
                      onChange={(event) => setZoneForm((current) => ({ ...current, name: event.target.value }))}
                    />
                  </label>

                  <label>
                    <span>Accepted item type</span>
                    <select
                      value={zoneForm.acceptance_mode}
                      onChange={(event) =>
                        setZoneForm((current) => ({
                          ...current,
                          acceptance_mode: event.target.value as Zone["acceptanceMode"]
                        }))
                      }
                    >
                      <option value="standardized_only">Standardized only</option>
                      <option value="universal">Universal (both types)</option>
                      <option value="freeform_only">Free-form only</option>
                    </select>
                  </label>

                  <label>
                    <span>Floor</span>
                    <input
                      type="text"
                      maxLength={40}
                      value={zoneForm.floor}
                      onChange={(event) => setZoneForm((current) => ({ ...current, floor: event.target.value }))}
                    />
                  </label>

                  <label>
                    <span>Room</span>
                    <input
                      type="text"
                      maxLength={60}
                      value={zoneForm.room}
                      onChange={(event) => setZoneForm((current) => ({ ...current, room: event.target.value }))}
                    />
                  </label>

                  <label className="notes-field">
                    <span>Position details</span>
                    <textarea
                      rows={4}
                      maxLength={160}
                      value={zoneForm.details}
                      onChange={(event) =>
                        setZoneForm((current) => ({ ...current, details: event.target.value }))
                      }
                    ></textarea>
                  </label>
                </div>

                <div className="drawer-actions">
                  <button
                    className={`button button-secondary${editingZone ? "" : " hidden"}`}
                    type="button"
                    onClick={resetZoneForm}
                  >
                    Cancel
                  </button>
                  <button className="button button-primary" type="submit">
                    {editingZone ? "Save changes" : "Save zone"}
                  </button>
                </div>
              </form>
            </section>

            <section className="inventory-panel zones-panel">
              <div className="panel-heading inventory-heading">
                <div>
                  <p className="panel-kicker">Managed zones</p>
                  <h2>Location registry</h2>
                </div>
              </div>
              <section className="zones-grid">
                {errorState ? (
                  errorState
                ) : !zoneSummaries.length ? (
                  <EmptyState
                    title="No storage zones yet."
                    detail="Create your first zone here before assigning pantry items to it."
                  />
                ) : (
                  zoneSummaries.map((zone) => {
                    const metadata = [
                      zone.floor ? `Floor: ${zone.floor}` : "",
                      zone.room ? `Room: ${zone.room}` : "",
                      zone.details || ""
                    ].filter(Boolean);

                    return (
                      <article className="zone-card" data-tone={zone.tone} key={zone.name}>
                        <div className="zone-card-header">
                          <div>
                            <span className="zone-count">{zone.room || "Zone"}</span>
                            <h2>{zone.name}</h2>
                          </div>
                          <span className={`zone-chip ${zone.tone}`}>
                            {zone.total} item{zone.total === 1 ? "" : "s"}
                          </span>
                        </div>

                        <div className="zone-metadata-list">
                          <span>{ZONE_MODE_LABELS[zone.acceptanceMode]}</span>
                          {metadata.length ? metadata.map((entry) => <span key={entry}>{entry}</span>) : <span>No location metadata yet.</span>}
                        </div>

                        <div className="zone-inline-list">
                          <span>
                            {zone.categories} categor{zone.categories === 1 ? "y" : "ies"}
                          </span>
                          <span>{zone.expired} expired</span>
                          <span>{zone.expiring} expiring</span>
                          <span>{zone.low} low stock</span>
                        </div>

                        <div className="zone-item-list">
                          {zone.items.length ? (
                            zone.items.slice(0, 4).map((item) => (
                              <div className="zone-item-row" key={item.id}>
                                <div>
                                  <strong>{item.name}</strong>
                                  <span>{item.category}</span>
                                </div>
                                <span>{formatQuantity(item.quantity, item.unit)}</span>
                              </div>
                            ))
                          ) : (
                            <p className="zone-card-empty">No pantry items are assigned to this zone yet.</p>
                          )}
                        </div>

                        {zone.id ? (
                          <div className="item-actions zone-actions">
                            <button
                              className="action-chip"
                              type="button"
                              onClick={() => {
                                const fullZone = zones.find((entry) => entry.id === zone.id);
                                if (fullZone) {
                                  startZoneEdit(fullZone);
                                }
                              }}
                            >
                              Edit
                            </button>
                            <button
                              className="action-chip"
                              type="button"
                              disabled={zone.total > 0}
                              onClick={() => void deleteZoneById(zone.id as number)}
                            >
                              {zone.total ? "In use" : "Delete"}
                            </button>
                          </div>
                        ) : null}
                      </article>
                    );
                  })
                )}
              </section>
            </section>
          </div>

          </div>
        </section>

      <div
        className={`drawer-backdrop${drawerOpen ? "" : " hidden"}`}
        onClick={() => closeEditor()}
      ></div>

      <aside className={`editor-drawer${drawerOpen ? "" : " hidden"}`} aria-hidden={!drawerOpen}>
        <div className="drawer-header">
          <div>
            <p className="panel-kicker">{editingItem ? "Update pantry record" : "New pantry record"}</p>
            <h2>
              {editingItem
                ? `Edit ${editingItem.name}`
                : filters.location !== "all"
                  ? `Add a storage item to ${filters.location}`
                  : "Add a storage item"}
            </h2>
          </div>
          <button className="icon-button" type="button" aria-label="Close editor" onClick={() => closeEditor()}>
            ✕
          </button>
        </div>

        <form
          className="item-form"
          autoComplete="off"
          data-form-type="other"
          onSubmit={(event) => void saveItem(event)}
        >
          <div className="form-grid">
            <label>
              <span>Storage zone</span>
              <select
                data-form-type="other"
                required
                value={itemForm.storage_zone}
                onChange={(event) => {
                  const storageZone = event.target.value;
                  const nextZone = zones.find((zone) => zone.name === storageZone);
                  const nextType = nextZone?.acceptanceMode === "standardized_only"
                    ? "standardized"
                    : nextZone?.acceptanceMode === "freeform_only"
                      ? "freeform"
                      : itemEntryType;
                  setItemEntryType(nextType);
                  setItemForm((current) => ({
                    ...current,
                    storage_zone: storageZone,
                    standard_item_id: nextType === "freeform" ? "" : current.standard_item_id
                  }));
                }}
              >
                <option value="">Select zone</option>
                {zones.map((zone) => (
                  <option key={zone.id} value={zone.name}>
                    {zone.name}
                  </option>
                ))}
              </select>
            </label>

            <label>
              <span>Entry type</span>
              <select
                value={itemEntryType}
                disabled={Boolean(editorZone && editorZone.acceptanceMode !== "universal")}
                onChange={(event) => {
                  const nextType = event.target.value as "standardized" | "freeform";
                  setItemEntryType(nextType);
                  setItemForm((current) => ({
                    ...current,
                    standard_item_id: nextType === "freeform" ? "" : current.standard_item_id
                  }));
                }}
              >
                <option value="standardized">Standardized catalog item</option>
                <option value="freeform">Free-form item</option>
              </select>
            </label>

            {itemEntryType === "standardized" ? (
              <label className="notes-field">
                <span>Standardized item</span>
                <select
                  required
                  value={itemForm.standard_item_id}
                  onChange={(event) => {
                    const standardItemId = event.target.value;
                    const standardItem = standardItems.find((item) => item.id === Number(standardItemId));
                    setItemForm((current) => ({
                      ...current,
                      standard_item_id: standardItemId,
                      name: standardItem?.name || "",
                      category: standardItem?.category || "",
                      unit: standardItem?.unit || "pcs"
                    }));
                  }}
                >
                  <option value="">Select catalog item</option>
                  {standardItems.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name} · {item.category} · {item.unit}
                    </option>
                  ))}
                </select>
              </label>
            ) : (
              <>
                <label>
                  <span>Name</span>
                  <input
                    type="text"
                    data-form-type="other"
                    maxLength={120}
                    required
                    value={itemForm.name}
                    onChange={(event) => setItemForm((current) => ({ ...current, name: event.target.value }))}
                  />
                </label>

                <label>
                  <span>Category</span>
                  <input
                    type="text"
                    data-form-type="other"
                    list="category-options"
                    value={itemForm.category}
                    onChange={(event) => setItemForm((current) => ({ ...current, category: event.target.value }))}
                  />
                </label>
              </>
            )}

            <label>
              <span>Quantity</span>
              <input
                type="number"
                data-form-type="other"
                min="0"
                step={pantryQuantityInputStep(itemForm.unit)}
                required
                value={itemForm.quantity}
                onChange={(event) => setItemForm((current) => ({ ...current, quantity: event.target.value }))}
              />
            </label>

            <label>
              <span>Unit</span>
              <select
                data-form-type="other"
                required
                disabled={itemEntryType === "standardized"}
                value={itemForm.unit}
                onChange={(event) => setItemForm((current) => ({ ...current, unit: event.target.value }))}
              >
                {!isStandardPantryUnit(itemForm.unit) && itemForm.unit ? (
                  <option value={itemForm.unit}>{itemForm.unit} (legacy unit)</option>
                ) : null}
                {PANTRY_UNIT_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </label>

            <label>
              <span>Reserve target</span>
              <input
                type="number"
                data-form-type="other"
                min="0"
                step={pantryQuantityInputStep(itemForm.unit)}
                value={itemForm.minimum_quantity}
                onChange={(event) =>
                  setItemForm((current) => ({ ...current, minimum_quantity: event.target.value }))
                }
              />
            </label>

            <label>
              <span>Best before</span>
              <input
                type="date"
                data-form-type="other"
                value={itemForm.best_before}
                onChange={(event) =>
                  setItemForm((current) => ({ ...current, best_before: event.target.value }))
                }
              />
            </label>

            <label className="notes-field">
              <span>Notes</span>
              <textarea
                data-form-type="other"
                rows={4}
                maxLength={400}
                value={itemForm.notes}
                onChange={(event) => setItemForm((current) => ({ ...current, notes: event.target.value }))}
              ></textarea>
            </label>
          </div>

          <div className="drawer-actions">
            <button className="button button-secondary" type="button" onClick={() => closeEditor()}>
              Cancel
            </button>
            <button className="button button-primary" type="submit">
              {editingItem ? "Save changes" : "Save item"}
            </button>
          </div>
        </form>
      </aside>

      <datalist id="category-options">
        {(overview?.categories || []).map((category) => (
          <option key={category} value={category}></option>
        ))}
      </datalist>

      <div className={`toast${toastMessage ? "" : " hidden"}`}>{toastMessage}</div>
    </>
  );
}
