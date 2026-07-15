"use client";

import React, { useEffect, useRef, useState, type FormEvent } from "react";

import { BudgetApp } from "@/components/budget-app";

import {
  buildExpiryDetail,
  buildItemAlertDetail,
  buildPantryStats,
  buildRestockDetail,
  buildZoneSummaries,
  comparePriorityItems,
  demoItems,
  filterPantryItems,
  formatBestBefore,
  formatQuantity,
  getDefaultStats,
  getItemsForLocation,
  getModuleSummaries,
  normalizeModuleId,
  quantityStep,
  statusLabel,
  statusTone,
  type ShellModuleId
} from "@/lib/client/helpers";
import type { EffectiveModuleManifest } from "@/lib/modules";
import {
  isStandardPantryUnit,
  PANTRY_UNIT_OPTIONS,
  pantryQuantityInputStep
} from "@/lib/pantry-units";
import type {
  OverviewPayload,
  PantryItem,
  PantryStandardItem,
  SessionPayload,
  ShoppingList,
  ShoppingListItem,
  UserProfile,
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

type ShoppingListFormState = {
  name: string;
  notes: string;
};

type ShoppingEntryFormState = {
  name: string;
  amount: string;
  unit: string;
  details: string;
  notes: string;
};

type MonuraAppProps = {
  initialUser: UserProfile;
  initialManifest: EffectiveModuleManifest;
};

type PantrySection = "inventory" | "zones";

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

const DEFAULT_SHOPPING_LIST_FORM: ShoppingListFormState = {
  name: "",
  notes: ""
};

const DEFAULT_SHOPPING_ENTRY_FORM: ShoppingEntryFormState = {
  name: "",
  amount: "",
  unit: "",
  details: "",
  notes: ""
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

function formatTimestampLabel(value: string | null | undefined): string {
  if (!value) {
    return "";
  }

  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    return "";
  }

  return parsed.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric"
  });
}

function buildShoppingAmount(item: ShoppingListItem): string {
  return [item.amount, item.unit].filter(Boolean).join(" ");
}

function buildShoppingListDetail(list: ShoppingList): string {
  if (list.notes) {
    return list.notes;
  }
  if (!list.totalItems) {
    return "No items added yet.";
  }
  if (!list.pendingItems) {
    return "Everything on this list is already picked.";
  }
  return `${list.pendingItems} item${list.pendingItems === 1 ? "" : "s"} still to pick up.`;
}

function buildActiveShoppingListMeta(list: ShoppingList): string {
  const summary = `${list.pendingItems} pending, ${list.checkedItems} picked.`;
  return list.notes ? `${summary} ${list.notes}` : summary;
}

function buildShoppingItemDetail(item: ShoppingListItem): string {
  const details = [item.details, item.notes].filter(Boolean);
  if (details.length) {
    return details.join(" · ");
  }

  const amount = buildShoppingAmount(item);
  if (amount) {
    return `Planned amount: ${amount}.`;
  }

  return "Flexible item entry with no extra details yet.";
}

function chooseActiveShoppingListId(
  lists: ShoppingList[],
  preferredId: number | null
): number | null {
  if (!lists.length) {
    return null;
  }

  if (preferredId && lists.some((entry) => entry.id === preferredId)) {
    return preferredId;
  }

  return lists[0].id;
}

function readStoredTheme(): "light" | "dark" | null {
  try {
    const value = window.localStorage.getItem("monura-theme");
    return value === "light" || value === "dark" ? value : null;
  } catch {
    return null;
  }
}

function getPreferredTheme(): "light" | "dark" {
  const storedTheme = readStoredTheme();
  if (storedTheme) {
    return storedTheme;
  }
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

function storeTheme(theme: "light" | "dark"): void {
  try {
    window.localStorage.setItem("monura-theme", theme);
  } catch {
    return;
  }
}

export function MonuraApp({ initialUser, initialManifest }: MonuraAppProps) {
  const pantryEnabled = initialManifest.enabledModuleIds.includes("pantry");
  const planningEnabled = initialManifest.enabledModuleIds.includes("planning");
  const budgetEnabled = initialManifest.enabledModuleIds.includes("budget");
  const pantryPlanningExtensionEnabled = initialManifest.extensions.some(
    (extension) => extension.id === "pantry-planning"
  );
  const [theme, setTheme] = useState<"light" | "dark">("light");
  const [session, setSession] = useState<SessionPayload>({
    authenticated: true,
    user: initialUser,
    logoutUrl: "/auth/logout"
  });
  const [zones, setZones] = useState<Zone[]>([]);
  const [standardItems, setStandardItems] = useState<PantryStandardItem[]>([]);
  const [allItems, setAllItems] = useState<PantryItem[]>([]);
  const [shoppingLists, setShoppingLists] = useState<ShoppingList[]>([]);
  const [overview, setOverview] = useState<OverviewPayload | null>(null);
  const [activeModule, setActiveModuleState] = useState<ShellModuleId>("home");
  const [pantrySection, setPantrySection] = useState<PantrySection>("inventory");
  const [launcherOpen, setLauncherOpen] = useState(false);
  const [activeShoppingListId, setActiveShoppingListId] = useState<number | null>(null);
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
  const [shoppingListForm, setShoppingListForm] =
    useState<ShoppingListFormState>(DEFAULT_SHOPPING_LIST_FORM);
  const [shoppingEntryForm, setShoppingEntryForm] =
    useState<ShoppingEntryFormState>(DEFAULT_SHOPPING_ENTRY_FORM);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [dataError, setDataError] = useState<string | null>(null);

  const launcherButtonRef = useRef<HTMLButtonElement | null>(null);
  const launcherPanelRef = useRef<HTMLElement | null>(null);
  const toastTimeoutRef = useRef<number | null>(null);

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
  const activeShoppingList = shoppingLists.find((entry) => entry.id === activeShoppingListId) || null;
  const restockItems = allItems
    .filter((item) => item.isLowStock || item.quantity === 0)
    .sort(comparePriorityItems);
  const expiryItems = allItems
    .filter((item) => item.expiryState === "expired" || item.expiryState === "expiring")
    .sort(comparePriorityItems);
  const zoneSummaries = buildZoneSummaries(zones, allItems);
  const editorZone = zones.find((zone) => zone.name === itemForm.storage_zone) || null;
  const modules = getModuleSummaries(
    overview?.stats || getDefaultStats(),
    initialManifest.modules,
    pantryPlanningExtensionEnabled
  );

  function showToast(message: string) {
    setToastMessage(message);
    if (toastTimeoutRef.current) {
      window.clearTimeout(toastTimeoutRef.current);
    }
    toastTimeoutRef.current = window.setTimeout(() => {
      setToastMessage(null);
    }, 2600);
  }

  function setActiveModule(moduleId: string, options: { updateHash?: boolean } = {}) {
    const requestedModuleId = String(moduleId || "").trim().toLowerCase();
    const normalizedModuleId = normalizeModuleId(moduleId, initialManifest.enabledModuleIds);
    setActiveModuleState(normalizedModuleId);
    if (normalizedModuleId === "pantry") {
      setPantrySection(requestedModuleId === "zones" ? "zones" : "inventory");
    }
    setLauncherOpen(false);

    if (options.updateHash !== false) {
      window.history.replaceState(
        null,
        "",
        `${window.location.pathname}${window.location.search}#${normalizedModuleId}`
      );
    }
  }

  function openPantrySection(section: PantrySection): void {
    setActiveModuleState("pantry");
    setPantrySection(section);
    setLauncherOpen(false);
    window.history.replaceState(
      null,
      "",
      `${window.location.pathname}${window.location.search}#pantry`
    );
  }

  async function fetchJson<T>(url: string, options: RequestInit = {}): Promise<T> {
    const response = await fetch(url, {
      headers: {
        "Content-Type": "application/json",
        ...(options.headers || {})
      },
      cache: "no-store",
      ...options
    });

    const contentType = response.headers.get("content-type") || "";
    const payload = contentType.includes("application/json") ? await response.json() : null;

    if (response.status === 401) {
      const nextPath = `${window.location.pathname}${window.location.hash}`;
      window.location.href = `/login?next=${encodeURIComponent(nextPath || "/")}`;
      throw new Error(payload?.error || "Authentication required.");
    }

    if (!response.ok) {
      throw new Error(payload?.error || "Request failed.");
    }

    return payload as T;
  }

  async function refreshOverview() {
    setOverview(await fetchJson<OverviewPayload>("/api/overview"));
  }

  async function refreshSession() {
    setSession(await fetchJson<SessionPayload>("/api/session"));
  }

  async function refreshZones() {
    const payload = await fetchJson<{ zones: Zone[] }>("/api/zones");
    setZones(payload.zones);
    return payload.zones;
  }

  async function refreshStandardItems() {
    const payload = await fetchJson<{ items: PantryStandardItem[] }>(
      "/api/pantry-standard-items"
    );
    setStandardItems(payload.items);
    return payload.items;
  }

  async function refreshAllItems() {
    const payload = await fetchJson<{ items: PantryItem[] }>("/api/items");
    setAllItems(payload.items);
    return payload.items;
  }

  async function refreshShoppingLists(preferredId: number | null = activeShoppingListId) {
    const payload = await fetchJson<{ lists: ShoppingList[] }>("/api/shopping-lists");
    setShoppingLists(payload.lists);
    setActiveShoppingListId(chooseActiveShoppingListId(payload.lists, preferredId));
    return payload.lists;
  }

  async function refreshPage(preferredShoppingListId: number | null = activeShoppingListId) {
    const refreshes: Array<Promise<unknown>> = [];

    if (pantryEnabled) {
      refreshes.push(refreshOverview(), refreshZones(), refreshStandardItems(), refreshAllItems());
    }
    if (planningEnabled) {
      refreshes.push(refreshShoppingLists(preferredShoppingListId));
    }

    await Promise.all(refreshes);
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

    try {
      const payload = {
        ...itemForm,
        standard_item_id:
          itemEntryType === "standardized" ? Number(itemForm.standard_item_id) : null
      };
      if (editingItem) {
        await fetchJson(`/api/items/${editingItem.id}`, {
          method: "PATCH",
          body: JSON.stringify(payload)
        });
      } else {
        await fetchJson("/api/items", {
          method: "POST",
          body: JSON.stringify(payload)
        });
      }
      closeEditor();
      await refreshPage(activeShoppingListId);
      showToast(editingItem ? "Item updated." : "Item added.");
    } catch (error) {
      showToast(error instanceof Error ? error.message : "Request failed.");
    }
  }

  async function saveZone(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!zoneForm.name.trim()) {
      showToast("Zone name is required.");
      return;
    }

    try {
      if (editingZone) {
        await fetchJson(`/api/zones/${editingZone.id}`, {
          method: "PATCH",
          body: JSON.stringify(zoneForm)
        });
      } else {
        await fetchJson("/api/zones", {
          method: "POST",
          body: JSON.stringify(zoneForm)
        });
      }
      resetZoneForm();
      await refreshPage(activeShoppingListId);
      showToast(editingZone ? "Zone updated." : "Zone added.");
    } catch (error) {
      showToast(error instanceof Error ? error.message : "Request failed.");
    }
  }

  async function saveStandardItem(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!standardItemForm.name.trim()) {
      showToast("Standardized item name is required.");
      return;
    }
    try {
      if (editingStandardItem) {
        await fetchJson(`/api/pantry-standard-items/${editingStandardItem.id}`, {
          method: "PATCH",
          body: JSON.stringify(standardItemForm)
        });
      } else {
        await fetchJson("/api/pantry-standard-items", {
          method: "POST",
          body: JSON.stringify(standardItemForm)
        });
      }
      resetStandardItemForm();
      await refreshPage(activeShoppingListId);
      showToast(editingStandardItem ? "Standardized item updated." : "Standardized item added.");
    } catch (error) {
      showToast(error instanceof Error ? error.message : "Request failed.");
    }
  }

  async function saveShoppingList(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!shoppingListForm.name.trim()) {
      showToast("List name is required.");
      return;
    }

    try {
      const response = await fetchJson<{ list: ShoppingList }>("/api/shopping-lists", {
        method: "POST",
        body: JSON.stringify(shoppingListForm)
      });
      setShoppingListForm(DEFAULT_SHOPPING_LIST_FORM);
      await refreshShoppingLists(response.list.id);
      showToast("Shopping list created.");
    } catch (error) {
      showToast(error instanceof Error ? error.message : "Request failed.");
    }
  }

  async function saveShoppingEntry(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!activeShoppingList) {
      showToast("Create a shopping list first.");
      return;
    }
    if (!shoppingEntryForm.name.trim()) {
      showToast("Item name is required.");
      return;
    }

    try {
      await fetchJson(`/api/shopping-lists/${activeShoppingList.id}/items`, {
        method: "POST",
        body: JSON.stringify(shoppingEntryForm)
      });
      setShoppingEntryForm(DEFAULT_SHOPPING_ENTRY_FORM);
      await refreshShoppingLists(activeShoppingList.id);
      showToast("Shopping item added.");
    } catch (error) {
      showToast(error instanceof Error ? error.message : "Request failed.");
    }
  }

  async function adjustItem(id: number, delta: number) {
    try {
      await fetchJson(`/api/items/${id}/adjust`, {
        method: "POST",
        body: JSON.stringify({ delta })
      });
      await refreshPage(activeShoppingListId);
      showToast(delta > 0 ? "Item restocked." : "Quantity updated.");
    } catch (error) {
      showToast(error instanceof Error ? error.message : "Request failed.");
    }
  }

  async function deleteItemById(id: number) {
    if (!window.confirm("Delete this storage item?")) {
      return;
    }

    try {
      await fetchJson(`/api/items/${id}`, { method: "DELETE" });
      await refreshPage(activeShoppingListId);
      showToast("Item deleted.");
    } catch (error) {
      showToast(error instanceof Error ? error.message : "Request failed.");
    }
  }

  async function deleteZoneById(id: number) {
    if (!window.confirm("Delete this zone?")) {
      return;
    }

    try {
      await fetchJson(`/api/zones/${id}`, { method: "DELETE" });
      if (editingZone?.id === id) {
        resetZoneForm();
      }
      await refreshPage(activeShoppingListId);
      showToast("Zone deleted.");
    } catch (error) {
      showToast(error instanceof Error ? error.message : "Request failed.");
    }
  }

  async function deleteStandardItemById(id: number) {
    if (!window.confirm("Delete this standardized item?")) {
      return;
    }
    try {
      await fetchJson(`/api/pantry-standard-items/${id}`, { method: "DELETE" });
      if (editingStandardItem?.id === id) {
        resetStandardItemForm();
      }
      await refreshPage(activeShoppingListId);
      showToast("Standardized item deleted.");
    } catch (error) {
      showToast(error instanceof Error ? error.message : "Request failed.");
    }
  }

  async function deleteActiveShoppingList() {
    if (!activeShoppingList) {
      return;
    }

    if (!window.confirm(`Delete the shopping list "${activeShoppingList.name}"?`)) {
      return;
    }

    try {
      await fetchJson(`/api/shopping-lists/${activeShoppingList.id}`, {
        method: "DELETE"
      });
      await refreshShoppingLists(null);
      showToast("Shopping list deleted.");
    } catch (error) {
      showToast(error instanceof Error ? error.message : "Request failed.");
    }
  }

  async function toggleShoppingItem(id: number, isChecked: boolean) {
    try {
      await fetchJson(`/api/shopping-items/${id}`, {
        method: "PATCH",
        body: JSON.stringify({ is_checked: !isChecked })
      });
      await refreshShoppingLists(activeShoppingListId);
      showToast(isChecked ? "Shopping item reopened." : "Shopping item marked as picked.");
    } catch (error) {
      showToast(error instanceof Error ? error.message : "Request failed.");
    }
  }

  async function deleteShoppingItem(id: number) {
    if (!window.confirm("Delete this shopping item?")) {
      return;
    }

    try {
      await fetchJson(`/api/shopping-items/${id}`, { method: "DELETE" });
      await refreshShoppingLists(activeShoppingListId);
      showToast("Shopping item deleted.");
    } catch (error) {
      showToast(error instanceof Error ? error.message : "Request failed.");
    }
  }

  async function ensureDemoZones() {
    const existingZoneNames = new Set(zones.map((zone) => zone.name.toLowerCase()));
    const missingZoneNames = [...new Set(demoItems.map((item) => item.storage_zone))].filter(
      (zoneName) => !existingZoneNames.has(zoneName.toLowerCase())
    );

    await Promise.all(
      missingZoneNames.map((zoneName) =>
        fetchJson("/api/zones", {
          method: "POST",
          body: JSON.stringify({ name: zoneName })
        })
      )
    );
  }

  async function loadDemoItems() {
    try {
      await ensureDemoZones();
      await Promise.all(
        demoItems.map((item) =>
          fetchJson("/api/items", {
            method: "POST",
            body: JSON.stringify(item)
          })
        )
      );
      await refreshPage(activeShoppingListId);
      showToast("Sample pantry loaded.");
    } catch (error) {
      showToast(error instanceof Error ? error.message : "Request failed.");
    }
  }

  useEffect(() => {
    setTheme(getPreferredTheme());
    const requestedHashModule = window.location.hash.slice(1) || "home";
    const hashModule = normalizeModuleId(
      requestedHashModule,
      initialManifest.enabledModuleIds
    );
    setActiveModuleState(hashModule);
    setPantrySection(requestedHashModule.toLowerCase() === "zones" ? "zones" : "inventory");
    window.history.replaceState(
      null,
      "",
      `${window.location.pathname}${window.location.search}#${hashModule}`
    );

    const handleHashChange = () => {
      setActiveModule(window.location.hash.slice(1) || "home");
    };

    window.addEventListener("hashchange", handleHashChange);

    return () => {
      window.removeEventListener("hashchange", handleHashChange);
      if (toastTimeoutRef.current) {
        window.clearTimeout(toastTimeoutRef.current);
      }
    };
  }, []);

  useEffect(() => {
    const handleDocumentClick = (event: MouseEvent) => {
      const target = event.target as Node;
      if (
        launcherOpen &&
        launcherPanelRef.current &&
        launcherButtonRef.current &&
        !launcherPanelRef.current.contains(target) &&
        !launcherButtonRef.current.contains(target)
      ) {
        setLauncherOpen(false);
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") {
        return;
      }
      if (drawerOpen) {
        closeEditor();
        return;
      }
      if (launcherOpen) {
        setLauncherOpen(false);
      }
    };

    document.addEventListener("click", handleDocumentClick);
    document.addEventListener("keydown", handleKeyDown);

    return () => {
      document.removeEventListener("click", handleDocumentClick);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [drawerOpen, launcherOpen]);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    storeTheme(theme);
  }, [theme]);

  useEffect(() => {
    let cancelled = false;

    async function initialize() {
      try {
        setLoading(true);
        setDataError(null);
        await refreshSession();
        await refreshPage(null);
      } catch (error) {
        if (!cancelled) {
          setDataError(error instanceof Error ? error.message : "Could not load Monura.");
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    }

    void initialize();

    return () => {
      cancelled = true;
    };
  }, []);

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

  const topbarPrimaryTitle = !zones.length
    ? "Create a pantry zone first."
    : selectedZone
      ? `Add an item to ${selectedZone.name}`
      : "Add pantry item";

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
    <EmptyState title="Could not load Monura." detail={dataError} />
  ) : loading ? (
    <EmptyState title="Loading Monura..." detail="Fetching data for the enabled modules." />
  ) : null;

  return (
    <>
      <div className="ambient ambient-a"></div>
      <div className="ambient ambient-b"></div>

      <main className="page-shell">
        <header className="topbar">
          <div className="topbar-start">
            <button
              ref={launcherButtonRef}
              className="launcher-button"
              id="launcher-button"
              type="button"
              aria-label="Open module launcher"
              aria-expanded={launcherOpen}
              onClick={(event) => {
                event.stopPropagation();
                setLauncherOpen((current) => !current);
              }}
            >
              <span className="launcher-grid-icon" aria-hidden="true">
                {Array.from({ length: 9 }).map((_, index) => (
                  <span key={index}></span>
                ))}
              </span>
            </button>

            <div className="brand-lockup">
              <span className="brand-mark">
                <img
                  className="brand-mark-image brand-mark-image-dark"
                  src="/assets/monura_icon_dark.svg"
                  alt="Monura logo"
                />
                <img
                  className="brand-mark-image brand-mark-image-light"
                  src="/assets/monura_icon_light.svg"
                  alt="Monura logo"
                />
              </span>
              <div className="brand-copy">
                <p className="eyebrow">Monura</p>
                <p className="brand-caption">
                  {modules.find((module) => module.id === activeModule)?.caption || "Module launcher"}
                </p>
              </div>
            </div>
          </div>

          <nav className="module-pills" aria-label="Modules">
            {modules.map((module) => (
              <button
                className={`module-pill${module.id === activeModule ? " is-active" : ""}`}
                key={module.id}
                type="button"
                onClick={() => setActiveModule(module.id)}
              >
                {module.label}
              </button>
            ))}
          </nav>

          <div className="topbar-actions">
            <div className={`session-summary${session?.user ? "" : " hidden"}`} aria-live="polite">
              {session?.user ? (
                <>
                  <span>Signed in</span>
                  <strong>{session.user.displayName || session.user.username}</strong>
                </>
              ) : null}
            </div>
            <a className={`button button-outline${session?.user ? "" : " hidden"}`} href={session.logoutUrl}>
              Sign out
            </a>
            {pantryEnabled ? (
              <button
                className="button button-secondary"
                type="button"
                onClick={() => openEditor()}
                title={topbarPrimaryTitle}
              >
                Add pantry item
              </button>
            ) : null}
            <button
              className="theme-toggle"
              type="button"
              aria-label={`Switch to ${theme === "dark" ? "light" : "dark"} mode`}
              aria-pressed={theme === "dark"}
              title={`Switch to ${theme === "dark" ? "light" : "dark"} mode`}
              onClick={() => setTheme((current) => (current === "dark" ? "light" : "dark"))}
            >
              <span>{theme === "dark" ? "Dark mode" : "Light mode"}</span>
            </button>
          </div>
        </header>

        <section
          ref={launcherPanelRef}
          className={`launcher-panel${launcherOpen ? "" : " hidden"}`}
          aria-label="Module launcher"
        >
          <div className="panel-heading">
            <div>
              <p className="panel-kicker">Module switcher</p>
              <h2>Open a workspace</h2>
            </div>
            <span className="panel-badge">{modules.length} destinations</span>
          </div>
          <div className="launcher-grid">
            {modules.map((module) => (
              <article className={`launcher-card${module.id === activeModule ? " is-active" : ""}`} key={module.id}>
                <div className="module-card-top">
                  <span className="module-symbol">{module.symbol}</span>
                  <span className="panel-badge">{module.badge}</span>
                </div>
                <div>
                  <span className="module-label">{module.caption}</span>
                  <h3>{module.label}</h3>
                  <p>{module.description}</p>
                </div>
                <div className="module-card-meta">
                  {module.meta.map((entry) => (
                    <span key={entry}>{entry}</span>
                  ))}
                </div>
                <button className="module-jump" type="button" onClick={() => setActiveModule(module.id)}>
                  {module.id === activeModule ? "Current module" : module.id === "home" ? "Go home" : "Open module"}
                </button>
              </article>
            ))}
          </div>
        </section>

        <section className={`module-view${activeModule === "home" ? "" : " hidden"}`} data-module="home">
          <section className="module-card-grid" aria-label="Available modules">
            {modules
              .filter((module) => module.id !== "home")
              .map((module) => (
                <article className={`module-card${module.id === activeModule ? " is-active" : ""}`} key={module.id}>
                  <div className="module-card-top">
                    <span className="module-symbol">{module.symbol}</span>
                  </div>
                  <div>
                    <span className="module-label">{module.caption}</span>
                    <h2>{module.label}</h2>
                    <p>{module.description}</p>
                  </div>
                  <button className="module-jump" type="button" onClick={() => setActiveModule(module.id)}>
                    Open module
                  </button>
                </article>
              ))}
          </section>
        </section>

        {pantryEnabled ? (
        <section className={`module-view${activeModule === "pantry" ? "" : " hidden"}`} data-module="pantry">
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
        ) : null}

        {planningEnabled ? (
        <section className={`module-view${activeModule === "planning" ? "" : " hidden"}`} data-module="planning">
          <header className="module-header-card">
            <div>
              <p className="eyebrow">Planning module</p>
            </div>
          </header>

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
                        value={shoppingListForm.name}
                        onChange={(event) =>
                          setShoppingListForm((current) => ({ ...current, name: event.target.value }))
                        }
                      />
                    </label>

                    <label className="notes-field">
                      <span>Notes</span>
                      <textarea
                        rows={3}
                        maxLength={240}
                        placeholder="Optional trip notes, store, or occasion"
                        value={shoppingListForm.notes}
                        onChange={(event) =>
                          setShoppingListForm((current) => ({ ...current, notes: event.target.value }))
                        }
                      ></textarea>
                    </label>
                  </div>

                  <div className="drawer-actions shopping-form-actions">
                    <button className="button button-primary" type="submit">
                      Create list
                    </button>
                  </div>
                </form>

                <div className="planning-list shopping-list-stack">
                  {errorState ? (
                    errorState
                  ) : shoppingLists.length ? (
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
                          onClick={() => setActiveShoppingListId(shoppingList.id)}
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
                  <button
                    className={`action-chip${activeShoppingList ? "" : " hidden"}`}
                    type="button"
                    onClick={() => void deleteActiveShoppingList()}
                  >
                    Delete list
                  </button>
                </div>

                <form
                  className={`shopping-form${activeShoppingList ? "" : " hidden"}`}
                  onSubmit={(event) => void saveShoppingEntry(event)}
                >
                  <div className="form-grid shopping-form-grid">
                    <label>
                      <span>Item</span>
                      <input
                        type="text"
                        maxLength={120}
                        required
                        value={shoppingEntryForm.name}
                        onChange={(event) =>
                          setShoppingEntryForm((current) => ({ ...current, name: event.target.value }))
                        }
                      />
                    </label>

                    <label>
                      <span>Amount</span>
                      <input
                        type="text"
                        maxLength={40}
                        placeholder="500 or 2-3"
                        value={shoppingEntryForm.amount}
                        onChange={(event) =>
                          setShoppingEntryForm((current) => ({ ...current, amount: event.target.value }))
                        }
                      />
                    </label>

                    <label>
                      <span>Unit</span>
                      <input
                        type="text"
                        maxLength={30}
                        placeholder="g, pcs, kg"
                        value={shoppingEntryForm.unit}
                        onChange={(event) =>
                          setShoppingEntryForm((current) => ({ ...current, unit: event.target.value }))
                        }
                      />
                    </label>

                    <label>
                      <span>Details</span>
                      <input
                        type="text"
                        maxLength={120}
                        placeholder="Optional cut, size, brand, or type"
                        value={shoppingEntryForm.details}
                        onChange={(event) =>
                          setShoppingEntryForm((current) => ({ ...current, details: event.target.value }))
                        }
                      />
                    </label>

                    <label className="notes-field">
                      <span>Notes</span>
                      <textarea
                        rows={3}
                        maxLength={400}
                        placeholder="Optional notes for this item"
                        value={shoppingEntryForm.notes}
                        onChange={(event) =>
                          setShoppingEntryForm((current) => ({ ...current, notes: event.target.value }))
                        }
                      ></textarea>
                    </label>
                  </div>

                  <div className="drawer-actions shopping-form-actions">
                    <button className="button button-primary" type="submit">
                      Add item
                    </button>
                  </div>
                </form>

                <div className="planning-list shopping-entry-list">
                  {errorState ? (
                    errorState
                  ) : activeShoppingList ? (
                    activeShoppingList.items.length ? (
                      activeShoppingList.items.map((shoppingItem) => {
                        const meta = [
                          buildShoppingAmount(shoppingItem),
                          `Updated ${formatTimestampLabel(shoppingItem.updatedAt) || "recently"}`
                        ].filter(Boolean);

                        return (
                          <article
                            className={`planning-card shopping-entry-card${shoppingItem.isChecked ? " is-checked" : ""}`}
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
                            <div className="planning-meta">
                              {meta.map((entry) => (
                                <span key={entry}>{entry}</span>
                              ))}
                            </div>
                            <div className="item-actions">
                              <button
                                className="action-chip"
                                type="button"
                                onClick={() => void toggleShoppingItem(shoppingItem.id, shoppingItem.isChecked)}
                              >
                                {shoppingItem.isChecked ? "Need again" : "Mark picked"}
                              </button>
                              <button
                                className="action-chip"
                                type="button"
                                onClick={() => void deleteShoppingItem(shoppingItem.id)}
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
          </section>

          {pantryPlanningExtensionEnabled ? (
          <div className="module-two-column planning-columns" data-extension="pantry-planning">
            <section className="inventory-panel">
              <div className="panel-heading inventory-heading">
                <div>
                  <p className="panel-kicker">Restock next</p>
                  <h2>Reserve pressure</h2>
                </div>
                <span className="panel-badge">
                  {restockItems.length} item{restockItems.length === 1 ? "" : "s"}
                </span>
              </div>
              <div className="planning-list">
                {errorState ? (
                  errorState
                ) : restockItems.length ? (
                  restockItems.slice(0, 8).map((item) => (
                    <article className="planning-card" data-tone={statusTone(item)} key={item.id}>
                      <div className="planning-card-header">
                        <strong>{item.name}</strong>
                        <span className="mini-chip calm">Restock</span>
                      </div>
                      <p>{buildRestockDetail(item)}</p>
                      <div className="planning-meta">
                        <span>{item.storageZone}</span>
                        <span>{formatQuantity(item.quantity, item.unit)}</span>
                      </div>
                    </article>
                  ))
                ) : (
                  <EmptyState title="No restock pressure." detail="Reserve targets are currently covered." />
                )}
              </div>
            </section>

            <aside className="alert-panel">
              <div className="panel-heading">
                <div>
                  <p className="panel-kicker">Use soon</p>
                  <h2>Expiry timeline</h2>
                </div>
                <span className="panel-badge">
                  {expiryItems.length} item{expiryItems.length === 1 ? "" : "s"}
                </span>
              </div>
              <div className="planning-list">
                {errorState ? (
                  errorState
                ) : expiryItems.length ? (
                  expiryItems.slice(0, 8).map((item) => (
                    <article className="planning-card" data-tone={statusTone(item)} key={item.id}>
                      <div className="planning-card-header">
                        <strong>{item.name}</strong>
                        <span className={`mini-chip ${statusTone(item)}`}>{statusLabel(item)}</span>
                      </div>
                      <p>{buildExpiryDetail(item)}</p>
                      <div className="planning-meta">
                        <span>{item.storageZone}</span>
                        <span>{formatBestBefore(item)}</span>
                      </div>
                    </article>
                  ))
                ) : (
                  <EmptyState title="No expiry pressure." detail="Nothing is expiring soon." />
                )}
              </div>
            </aside>
          </div>
          ) : null}
        </section>
        ) : null}

        {budgetEnabled ? (
          <section className={`module-view${activeModule === "budget" ? "" : " hidden"}`} data-module="budget">
            {activeModule === "budget" ? <BudgetApp initialUser={initialUser} embedded /> : null}
          </section>
        ) : null}
      </main>

      {pantryEnabled ? (
      <>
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
      </>
      ) : null}

      <div className={`toast${toastMessage ? "" : " hidden"}`}>{toastMessage}</div>
    </>
  );
}
