import { demoItems, filterPantryItems, normalizeModuleId } from "./helpers.js";
import {
  renderAlertsModule,
  renderChrome,
  renderDataError,
  renderItems,
  renderOverview,
  renderPlanningModule,
  renderZonesModule,
} from "./renderers.js";

const state = {
  session: null,
  zones: [],
  items: [],
  allItems: [],
  shoppingLists: [],
  overview: null,
  activeModule: "home",
  launcherOpen: false,
  activeShoppingListId: null,
  filters: {
    search: "",
    globalSearch: "",
    categorySearch: "",
    category: "all",
    location: "all",
    status: "all",
  },
  editingItem: null,
  editingZone: null,
  toastTimeout: null,
};

const elements = {
  launcherButton: document.getElementById("launcher-button"),
  launcherPanel: document.getElementById("launcher-panel"),
  launcherGrid: document.getElementById("launcher-grid"),
  launcherBadge: document.getElementById("launcher-badge"),
  topbarContext: document.getElementById("topbar-context"),
  modulePills: document.getElementById("module-pills"),
  sessionSummary: document.getElementById("session-summary"),
  logoutLink: document.getElementById("logout-link"),
  topbarPrimaryAction: document.getElementById("topbar-primary-action"),
  moduleViews: Array.from(document.querySelectorAll(".module-view")),
  homeModuleGrid: document.getElementById("home-module-grid"),
  openCreatePanel: document.getElementById("open-create-panel"),
  seedDemo: document.getElementById("seed-demo"),
  themeToggle: document.getElementById("theme-toggle"),
  themeToggleLabel: document.getElementById("theme-toggle-label"),
  focusTitle: document.getElementById("focus-title"),
  focusBadge: document.getElementById("focus-badge"),
  heroHighlightList: document.getElementById("hero-highlight-list"),
  statTotal: document.getElementById("stat-total"),
  statZones: document.getElementById("stat-zones"),
  statExpiring: document.getElementById("stat-expiring"),
  statExpired: document.getElementById("stat-expired"),
  statLow: document.getElementById("stat-low"),
  statCards: Array.from(document.querySelectorAll("[data-stat-filter]")),
  searchInput: document.getElementById("search-input"),
  globalSearchInput: document.getElementById("global-search-input"),
  categorySearchInput: document.getElementById("category-search-input"),
  categoryFilter: document.getElementById("category-filter"),
  locationFilter: document.getElementById("location-filter"),
  pantryZoneNote: document.getElementById("pantry-zone-note"),
  statusTabs: Array.from(document.querySelectorAll(".status-tab")),
  alertList: document.getElementById("alert-list"),
  pantryAlertTitle: document.getElementById("pantry-alert-title"),
  inventoryTitle: document.getElementById("inventory-title"),
  inventoryCaption: document.getElementById("inventory-caption"),
  inventoryList: document.getElementById("inventory-list"),
  alertsModuleBadge: document.getElementById("alerts-module-badge"),
  alertsModuleList: document.getElementById("alerts-module-list"),
  alertsSummaryList: document.getElementById("alerts-summary-list"),
  zonesTotalBadge: document.getElementById("zones-total-badge"),
  zonesGrid: document.getElementById("zones-grid"),
  zoneFormKicker: document.getElementById("zone-form-kicker"),
  zoneFormTitle: document.getElementById("zone-form-title"),
  zoneForm: document.getElementById("zone-form"),
  zoneName: document.getElementById("zone-name"),
  zoneFloor: document.getElementById("zone-floor"),
  zoneRoom: document.getElementById("zone-room"),
  zoneDetails: document.getElementById("zone-details"),
  cancelZoneEdit: document.getElementById("cancel-zone-edit"),
  submitZone: document.getElementById("submit-zone"),
  planningRestockBadge: document.getElementById("planning-restock-badge"),
  planningRestockList: document.getElementById("planning-restock-list"),
  planningExpiryBadge: document.getElementById("planning-expiry-badge"),
  planningExpiryList: document.getElementById("planning-expiry-list"),
  planningShoppingBadge: document.getElementById("planning-shopping-badge"),
  shoppingListForm: document.getElementById("shopping-list-form"),
  shoppingListName: document.getElementById("shopping-list-name"),
  shoppingListNotes: document.getElementById("shopping-list-notes"),
  shoppingLists: document.getElementById("shopping-lists"),
  shoppingActiveListTitle: document.getElementById("shopping-active-list-title"),
  shoppingActiveListMeta: document.getElementById("shopping-active-list-meta"),
  shoppingDeleteList: document.getElementById("shopping-delete-list"),
  shoppingEntryForm: document.getElementById("shopping-entry-form"),
  shoppingEntryName: document.getElementById("shopping-entry-name"),
  shoppingEntryAmount: document.getElementById("shopping-entry-amount"),
  shoppingEntryUnit: document.getElementById("shopping-entry-unit"),
  shoppingEntryDetails: document.getElementById("shopping-entry-details"),
  shoppingEntryNotes: document.getElementById("shopping-entry-notes"),
  shoppingEntryList: document.getElementById("shopping-entry-list"),
  drawerBackdrop: document.getElementById("drawer-backdrop"),
  editorDrawer: document.getElementById("editor-drawer"),
  closeEditor: document.getElementById("close-editor"),
  cancelEditor: document.getElementById("cancel-editor"),
  drawerKicker: document.getElementById("drawer-kicker"),
  drawerTitle: document.getElementById("drawer-title"),
  itemForm: document.getElementById("item-form"),
  submitItem: document.getElementById("submit-item"),
  itemName: document.getElementById("item-name"),
  itemCategory: document.getElementById("item-category"),
  itemStorageZone: document.getElementById("item-storage-zone"),
  itemQuantity: document.getElementById("item-quantity"),
  itemUnit: document.getElementById("item-unit"),
  itemMinimumQuantity: document.getElementById("item-minimum-quantity"),
  itemBestBefore: document.getElementById("item-best-before"),
  itemNotes: document.getElementById("item-notes"),
  categoryOptions: document.getElementById("category-options"),
  toast: document.getElementById("toast"),
};

function readStoredTheme() {
  try {
    return window.localStorage.getItem("monura-theme");
  } catch {
    return null;
  }
}

function storeTheme(theme) {
  try {
    window.localStorage.setItem("monura-theme", theme);
  } catch {
    return;
  }
}

function getPreferredTheme() {
  const storedTheme = readStoredTheme();
  if (storedTheme === "light" || storedTheme === "dark") {
    return storedTheme;
  }

  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

function applyTheme(theme, persist = false) {
  document.documentElement.dataset.theme = theme;

  const currentLabel = `${theme.charAt(0).toUpperCase()}${theme.slice(1)} mode`;
  const nextTheme = theme === "dark" ? "light" : "dark";
  elements.themeToggleLabel.textContent = currentLabel;
  elements.themeToggle.setAttribute("title", `Switch to ${nextTheme} mode`);
  elements.themeToggle.setAttribute("aria-label", `Switch to ${nextTheme} mode`);
  elements.themeToggle.setAttribute("aria-pressed", theme === "dark" ? "true" : "false");

  if (persist) {
    storeTheme(theme);
  }
}

async function fetchJson(url, options = {}) {
  const response = await fetch(url, {
    headers: {
      "Content-Type": "application/json",
      ...(options.headers || {}),
    },
    ...options,
  });

  const contentType = response.headers.get("content-type") || "";
  const payload = contentType.includes("application/json") ? await response.json() : null;

  if (response.status === 401) {
    const nextPath = `${window.location.pathname}${window.location.hash}`;
    window.location.href = `/login?next=${encodeURIComponent(nextPath || "/")}`;
    throw new Error(payload && payload.error ? payload.error : "Authentication required.");
  }

  if (!response.ok) {
    throw new Error(payload && payload.error ? payload.error : "Request failed.");
  }

  return payload;
}

function buildItemPayload() {
  return {
    name: elements.itemName.value.trim(),
    category: elements.itemCategory.value.trim(),
    storage_zone: elements.itemStorageZone.value.trim(),
    quantity: elements.itemQuantity.value,
    unit: elements.itemUnit.value.trim(),
    minimum_quantity: elements.itemMinimumQuantity.value,
    best_before: elements.itemBestBefore.value,
    notes: elements.itemNotes.value.trim(),
  };
}

function buildZonePayload() {
  return {
    name: elements.zoneName.value.trim(),
    floor: elements.zoneFloor.value.trim(),
    room: elements.zoneRoom.value.trim(),
    details: elements.zoneDetails.value.trim(),
  };
}

function buildShoppingListPayload() {
  return {
    name: elements.shoppingListName.value.trim(),
    notes: elements.shoppingListNotes.value.trim(),
  };
}

function buildShoppingEntryPayload() {
  return {
    name: elements.shoppingEntryName.value.trim(),
    amount: elements.shoppingEntryAmount.value.trim(),
    unit: elements.shoppingEntryUnit.value.trim(),
    details: elements.shoppingEntryDetails.value.trim(),
    notes: elements.shoppingEntryNotes.value.trim(),
  };
}

function getActiveShoppingList() {
  return state.shoppingLists.find((entry) => entry.id === state.activeShoppingListId) || null;
}

function syncActiveShoppingList() {
  if (!state.shoppingLists.length) {
    state.activeShoppingListId = null;
    return null;
  }

  const activeList = getActiveShoppingList();
  if (activeList) {
    return activeList;
  }

  state.activeShoppingListId = state.shoppingLists[0].id;
  return state.shoppingLists[0];
}

function openEditor(item = null) {
  if (!item && !state.zones.length) {
    setActiveModule("zones");
    showToast("Create a zone before adding pantry items.");
    return;
  }

  state.editingItem = item;

  if (item) {
    elements.drawerKicker.textContent = "Update pantry record";
    elements.drawerTitle.textContent = `Edit ${item.name}`;
    elements.submitItem.textContent = "Save changes";
    elements.itemName.value = item.name;
    elements.itemCategory.value = item.category;
    elements.itemStorageZone.value = item.storageZone;
    elements.itemQuantity.value = item.quantity;
    elements.itemUnit.value = item.unit;
    elements.itemMinimumQuantity.value = item.minimumQuantity;
    elements.itemBestBefore.value = item.bestBefore || "";
    elements.itemNotes.value = item.notes || "";
  } else {
    elements.drawerKicker.textContent = "New pantry record";
    elements.drawerTitle.textContent = state.filters.location !== "all"
      ? `Add a storage item to ${state.filters.location}`
      : "Add a storage item";
    elements.submitItem.textContent = "Save item";
    elements.itemForm.reset();
    elements.itemStorageZone.value = state.filters.location !== "all" ? state.filters.location : "";
    elements.itemQuantity.value = "1";
    elements.itemUnit.value = "pcs";
    elements.itemMinimumQuantity.value = "0";
  }

  elements.drawerBackdrop.classList.remove("hidden");
  elements.editorDrawer.classList.remove("hidden");
  elements.editorDrawer.setAttribute("aria-hidden", "false");
  elements.itemName.focus();
}

function closeEditor() {
  state.editingItem = null;
  elements.drawerBackdrop.classList.add("hidden");
  elements.editorDrawer.classList.add("hidden");
  elements.editorDrawer.setAttribute("aria-hidden", "true");
}

function resetZoneForm() {
  state.editingZone = null;
  elements.zoneForm.reset();
  elements.zoneFormKicker.textContent = "Add zone";
  elements.zoneFormTitle.textContent = "Create a storage zone";
  elements.submitZone.textContent = "Save zone";
  elements.cancelZoneEdit.classList.add("hidden");
}

function startZoneEdit(zone) {
  state.editingZone = zone;
  elements.zoneFormKicker.textContent = "Update zone";
  elements.zoneFormTitle.textContent = `Edit ${zone.name}`;
  elements.submitZone.textContent = "Save changes";
  elements.cancelZoneEdit.classList.remove("hidden");
  elements.zoneName.value = zone.name;
  elements.zoneFloor.value = zone.floor || "";
  elements.zoneRoom.value = zone.room || "";
  elements.zoneDetails.value = zone.details || "";
  elements.zoneName.focus();
}

function showToast(message) {
  elements.toast.textContent = message;
  elements.toast.classList.remove("hidden");

  if (state.toastTimeout) {
    window.clearTimeout(state.toastTimeout);
  }

  state.toastTimeout = window.setTimeout(() => {
    elements.toast.classList.add("hidden");
  }, 2600);
}

function renderAll() {
  renderChrome(elements, state);
  renderOverview(elements, state);
  renderItems(elements, state);
  renderAlertsModule(elements, state);
  renderZonesModule(elements, state);
  renderPlanningModule(elements, state);
}

function setActiveModule(moduleId, options = {}) {
  state.activeModule = normalizeModuleId(moduleId);
  state.launcherOpen = false;
  renderAll();

  if (options.updateHash !== false) {
    window.history.replaceState(null, "", `${window.location.pathname}${window.location.search}#${state.activeModule}`);
  }
}

function toggleLauncher(force) {
  state.launcherOpen = typeof force === "boolean" ? force : !state.launcherOpen;
  renderChrome(elements, state);
}

async function refreshOverview() {
  state.overview = await fetchJson("/api/overview");
}

async function refreshSession() {
  state.session = await fetchJson("/api/session");
}

async function refreshZones() {
  const payload = await fetchJson("/api/zones");
  state.zones = payload.zones;
}

async function refreshAllItems() {
  const payload = await fetchJson("/api/items");
  state.allItems = payload.items;
}

async function refreshShoppingLists() {
  const payload = await fetchJson("/api/shopping-lists");
  state.shoppingLists = payload.lists;
  syncActiveShoppingList();
}

function refreshItems() {
  state.items = filterPantryItems(state.allItems, state.filters);
}

async function refreshFilteredItems() {
  try {
    refreshItems();
    renderChrome(elements, state);
    renderOverview(elements, state);
    refreshItems();
    renderItems(elements, state);
  } catch (error) {
    showToast(error.message);
  }
}

async function refreshPage() {
  await Promise.all([refreshOverview(), refreshZones(), refreshAllItems(), refreshShoppingLists()]);
  refreshItems();
  renderAll();
  refreshItems();
  renderItems(elements, state);
}

function resetPantrySearches() {
  state.filters.search = "";
  state.filters.globalSearch = "";
  state.filters.categorySearch = "";
  elements.searchInput.value = "";
  elements.globalSearchInput.value = "";
  elements.categorySearchInput.value = "";
}

function applyStatusFilter(status) {
  state.filters.status = status;
  elements.statusTabs.forEach((entry) => entry.classList.toggle("is-active", entry.dataset.status === status));
  void refreshFilteredItems();
}

async function saveItem(event) {
  event.preventDefault();
  const payload = buildItemPayload();
  const editingItem = state.editingItem;
  if (!payload.name) {
    showToast("Name is required.");
    elements.itemName.focus();
    return;
  }
  if (!payload.storage_zone) {
    showToast("Select a storage zone.");
    elements.itemStorageZone.focus();
    return;
  }

  try {
    if (editingItem) {
      await fetchJson(`/api/items/${editingItem.id}`, {
        method: "PATCH",
        body: JSON.stringify(payload),
      });
    } else {
      await fetchJson("/api/items", {
        method: "POST",
        body: JSON.stringify(payload),
      });
    }
    closeEditor();
    await refreshPage();
    showToast(editingItem ? "Item updated." : "Item added.");
  } catch (error) {
    showToast(error.message);
  }
}

async function saveZone(event) {
  event.preventDefault();
  const payload = buildZonePayload();
  const editingZone = state.editingZone;

  if (!payload.name) {
    showToast("Zone name is required.");
    elements.zoneName.focus();
    return;
  }

  try {
    if (editingZone) {
      await fetchJson(`/api/zones/${editingZone.id}`, {
        method: "PATCH",
        body: JSON.stringify(payload),
      });
    } else {
      await fetchJson("/api/zones", {
        method: "POST",
        body: JSON.stringify(payload),
      });
    }
    resetZoneForm();
    await refreshPage();
    showToast(editingZone ? "Zone updated." : "Zone added.");
  } catch (error) {
    showToast(error.message);
  }
}

async function saveShoppingList(event) {
  event.preventDefault();
  const payload = buildShoppingListPayload();

  if (!payload.name) {
    showToast("List name is required.");
    elements.shoppingListName.focus();
    return;
  }

  try {
    const response = await fetchJson("/api/shopping-lists", {
      method: "POST",
      body: JSON.stringify(payload),
    });
    elements.shoppingListForm.reset();
    state.activeShoppingListId = response.list.id;
    await refreshShoppingLists();
    renderPlanningModule(elements, state);
    showToast("Shopping list created.");
  } catch (error) {
    showToast(error.message);
  }
}

async function saveShoppingEntry(event) {
  event.preventDefault();
  const payload = buildShoppingEntryPayload();
  const activeList = getActiveShoppingList();

  if (!activeList) {
    showToast("Create a shopping list first.");
    elements.shoppingListName.focus();
    return;
  }

  if (!payload.name) {
    showToast("Item name is required.");
    elements.shoppingEntryName.focus();
    return;
  }

  try {
    await fetchJson(`/api/shopping-lists/${activeList.id}/items`, {
      method: "POST",
      body: JSON.stringify(payload),
    });
    elements.shoppingEntryForm.reset();
    await refreshShoppingLists();
    renderPlanningModule(elements, state);
    showToast("Shopping item added.");
  } catch (error) {
    showToast(error.message);
  }
}

async function adjustItem(id, delta) {
  try {
    await fetchJson(`/api/items/${id}/adjust`, {
      method: "POST",
      body: JSON.stringify({ delta }),
    });
    await refreshPage();
    showToast(delta > 0 ? "Item restocked." : "Quantity updated.");
  } catch (error) {
    showToast(error.message);
  }
}

async function deleteItemById(id) {
  if (!window.confirm("Delete this storage item?")) {
    return;
  }

  try {
    await fetchJson(`/api/items/${id}`, { method: "DELETE" });
    await refreshPage();
    showToast("Item deleted.");
  } catch (error) {
    showToast(error.message);
  }
}

async function deleteZoneById(id) {
  if (!window.confirm("Delete this zone?")) {
    return;
  }

  try {
    await fetchJson(`/api/zones/${id}`, { method: "DELETE" });
    if (state.editingZone?.id === id) {
      resetZoneForm();
    }
    await refreshPage();
    showToast("Zone deleted.");
  } catch (error) {
    showToast(error.message);
  }
}

async function deleteActiveShoppingList() {
  const activeList = getActiveShoppingList();
  if (!activeList) {
    return;
  }

  if (!window.confirm(`Delete the shopping list "${activeList.name}"?`)) {
    return;
  }

  try {
    await fetchJson(`/api/shopping-lists/${activeList.id}`, { method: "DELETE" });
    await refreshShoppingLists();
    renderPlanningModule(elements, state);
    showToast("Shopping list deleted.");
  } catch (error) {
    showToast(error.message);
  }
}

async function toggleShoppingItem(id, isChecked) {
  try {
    await fetchJson(`/api/shopping-items/${id}`, {
      method: "PATCH",
      body: JSON.stringify({ is_checked: !isChecked }),
    });
    await refreshShoppingLists();
    renderPlanningModule(elements, state);
    showToast(isChecked ? "Shopping item reopened." : "Shopping item marked as picked.");
  } catch (error) {
    showToast(error.message);
  }
}

async function deleteShoppingItem(id) {
  if (!window.confirm("Delete this shopping item?")) {
    return;
  }

  try {
    await fetchJson(`/api/shopping-items/${id}`, { method: "DELETE" });
    await refreshShoppingLists();
    renderPlanningModule(elements, state);
    showToast("Shopping item deleted.");
  } catch (error) {
    showToast(error.message);
  }
}

async function ensureDemoZones() {
  await refreshZones();
  const existingZoneNames = new Set(state.zones.map((zone) => zone.name.toLowerCase()));
  const missingZoneNames = [...new Set(demoItems.map((item) => item.storage_zone))].filter(
    (zoneName) => !existingZoneNames.has(zoneName.toLowerCase()),
  );

  await Promise.all(
    missingZoneNames.map((zoneName) =>
      fetchJson("/api/zones", {
        method: "POST",
        body: JSON.stringify({ name: zoneName }),
      }),
    ),
  );
}

async function loadDemoItems() {
  try {
    await ensureDemoZones();
    await Promise.all(
      demoItems.map((item) =>
        fetchJson("/api/items", {
          method: "POST",
          body: JSON.stringify(item),
        }),
      ),
    );
    await refreshPage();
    showToast("Sample pantry loaded.");
  } catch (error) {
    showToast(error.message);
  }
}

function handleInventoryClick(event) {
  const target = event.target.closest("[data-action]");
  if (!target) {
    return;
  }

  const itemId = Number(target.dataset.id);
  const item = state.items.find((entry) => entry.id === itemId);
  if (!item) {
    return;
  }

  if (target.dataset.action === "edit") {
    openEditor(item);
    return;
  }
  if (target.dataset.action === "delete") {
    void deleteItemById(itemId);
    return;
  }

  const step = Number(target.dataset.step);
  if (target.dataset.action === "consume") {
    void adjustItem(itemId, -step);
    return;
  }
  if (target.dataset.action === "restock") {
    void adjustItem(itemId, step);
  }
}

function handleZoneClick(event) {
  const target = event.target.closest("[data-zone-action]");
  if (!target) {
    return;
  }

  const zoneId = Number(target.dataset.id);
  const zone = state.zones.find((entry) => entry.id === zoneId);
  if (!zone) {
    return;
  }

  if (target.dataset.zoneAction === "edit") {
    startZoneEdit(zone);
    return;
  }

  if (target.dataset.zoneAction === "delete") {
    void deleteZoneById(zoneId);
  }
}

function handleShoppingListClick(event) {
  const target = event.target.closest("[data-shopping-list-action]");
  if (!target) {
    return;
  }

  if (target.dataset.shoppingListAction !== "select") {
    return;
  }

  state.activeShoppingListId = Number(target.dataset.id);
  renderPlanningModule(elements, state);
}

function handleShoppingItemClick(event) {
  const target = event.target.closest("[data-shopping-item-action]");
  if (!target) {
    return;
  }

  const shoppingItemId = Number(target.dataset.id);
  const activeList = getActiveShoppingList();
  const shoppingItem = activeList?.items.find((entry) => entry.id === shoppingItemId);
  if (!shoppingItem) {
    return;
  }

  if (target.dataset.shoppingItemAction === "toggle") {
    void toggleShoppingItem(shoppingItemId, shoppingItem.isChecked);
    return;
  }

  if (target.dataset.shoppingItemAction === "delete") {
    void deleteShoppingItem(shoppingItemId);
  }
}

function bindEvents() {
  elements.launcherButton.addEventListener("click", (event) => {
    event.stopPropagation();
    toggleLauncher();
  });
  elements.topbarPrimaryAction.addEventListener("click", () => openEditor());
  elements.openCreatePanel.addEventListener("click", () => openEditor());
  elements.seedDemo.addEventListener("click", () => void loadDemoItems());
  elements.themeToggle.addEventListener("click", () => {
    const currentTheme = document.documentElement.dataset.theme === "dark" ? "dark" : "light";
    applyTheme(currentTheme === "dark" ? "light" : "dark", true);
  });
  elements.closeEditor.addEventListener("click", closeEditor);
  elements.cancelEditor.addEventListener("click", closeEditor);
  elements.drawerBackdrop.addEventListener("click", closeEditor);
  elements.itemForm.addEventListener("submit", (event) => void saveItem(event));
  elements.inventoryList.addEventListener("click", handleInventoryClick);
  elements.zoneForm.addEventListener("submit", (event) => void saveZone(event));
  elements.cancelZoneEdit.addEventListener("click", resetZoneForm);
  elements.zonesGrid.addEventListener("click", handleZoneClick);
  elements.shoppingListForm.addEventListener("submit", (event) => void saveShoppingList(event));
  elements.shoppingLists.addEventListener("click", handleShoppingListClick);
  elements.shoppingDeleteList.addEventListener("click", () => void deleteActiveShoppingList());
  elements.shoppingEntryForm.addEventListener("submit", (event) => void saveShoppingEntry(event));
  elements.shoppingEntryList.addEventListener("click", handleShoppingItemClick);

  document.addEventListener("click", (event) => {
    const moduleTarget = event.target.closest("[data-module-target]");
    if (moduleTarget) {
      setActiveModule(moduleTarget.dataset.moduleTarget);
      return;
    }

    if (state.launcherOpen && !elements.launcherPanel.contains(event.target) && !elements.launcherButton.contains(event.target)) {
      toggleLauncher(false);
    }
  });

  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") {
      return;
    }

    if (!elements.editorDrawer.classList.contains("hidden")) {
      closeEditor();
      return;
    }
    if (state.launcherOpen) {
      toggleLauncher(false);
    }
  });

  window.addEventListener("hashchange", () => {
    setActiveModule(window.location.hash.slice(1) || "home", { updateHash: false });
  });

  elements.searchInput.addEventListener("input", () => {
    state.filters.search = elements.searchInput.value.trim();
    void refreshFilteredItems();
  });

  elements.globalSearchInput.addEventListener("input", () => {
    state.filters.globalSearch = elements.globalSearchInput.value.trim();
    void refreshFilteredItems();
  });

  elements.categorySearchInput.addEventListener("input", () => {
    state.filters.categorySearch = elements.categorySearchInput.value.trim();
    void refreshFilteredItems();
  });

  elements.categoryFilter.addEventListener("change", () => {
    state.filters.category = elements.categoryFilter.value;
    if (state.filters.category === "all") {
      state.filters.categorySearch = "";
      elements.categorySearchInput.value = "";
    }
    void refreshFilteredItems();
  });

  elements.locationFilter.addEventListener("change", () => {
    state.filters.location = elements.locationFilter.value;
    void refreshFilteredItems();
  });

  elements.statusTabs.forEach((tab) => {
    tab.addEventListener("click", () => {
      applyStatusFilter(tab.dataset.status);
    });
  });

  elements.statCards.forEach((card) => {
    card.addEventListener("click", () => {
      resetPantrySearches();
      state.filters.category = "all";
      elements.categoryFilter.value = "all";
      applyStatusFilter(card.dataset.statFilter);
    });
  });
}

async function initialize() {
  applyTheme(getPreferredTheme());
  bindEvents();
  resetZoneForm();
  state.activeModule = normalizeModuleId(window.location.hash.slice(1) || "home");
  renderAll();
  setActiveModule(state.activeModule);

  elements.itemQuantity.value = "1";
  elements.itemUnit.value = "pcs";
  elements.itemMinimumQuantity.value = "0";

  try {
    await refreshSession();
    await refreshPage();
  } catch (error) {
    renderDataError(elements, error.message);
  }
}

initialize();
