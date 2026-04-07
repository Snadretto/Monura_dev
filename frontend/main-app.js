import { demoItems, normalizeModuleId } from "./helpers.js";
import {
  renderAlertsModule,
  renderChrome,
  renderDataError,
  renderHome,
  renderItems,
  renderOverview,
  renderPlanningModule,
  renderZonesModule,
} from "./renderers.js";

const state = {
  items: [],
  allItems: [],
  overview: null,
  activeModule: "home",
  launcherOpen: false,
  filters: {
    search: "",
    category: "all",
    location: "all",
    status: "all",
  },
  editingItem: null,
  toastTimeout: null,
};

const elements = {
  launcherButton: document.getElementById("launcher-button"),
  launcherPanel: document.getElementById("launcher-panel"),
  launcherGrid: document.getElementById("launcher-grid"),
  launcherBadge: document.getElementById("launcher-badge"),
  topbarContext: document.getElementById("topbar-context"),
  modulePills: document.getElementById("module-pills"),
  topbarPrimaryAction: document.getElementById("topbar-primary-action"),
  openLauncherHome: document.getElementById("open-launcher-home"),
  moduleViews: Array.from(document.querySelectorAll(".module-view")),
  homeHeroBadge: document.getElementById("home-hero-badge"),
  homePulseTotal: document.getElementById("home-pulse-total"),
  homePulseUrgent: document.getElementById("home-pulse-urgent"),
  homePulseZones: document.getElementById("home-pulse-zones"),
  homeModuleGrid: document.getElementById("home-module-grid"),
  homeAlertPreview: document.getElementById("home-alert-preview"),
  homeZonePreview: document.getElementById("home-zone-preview"),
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
  searchInput: document.getElementById("search-input"),
  categoryFilter: document.getElementById("category-filter"),
  locationFilter: document.getElementById("location-filter"),
  statusTabs: Array.from(document.querySelectorAll(".status-tab")),
  alertList: document.getElementById("alert-list"),
  inventoryCaption: document.getElementById("inventory-caption"),
  inventoryList: document.getElementById("inventory-list"),
  alertsModuleBadge: document.getElementById("alerts-module-badge"),
  alertsModuleList: document.getElementById("alerts-module-list"),
  alertsSummaryList: document.getElementById("alerts-summary-list"),
  zonesGrid: document.getElementById("zones-grid"),
  planningRestockBadge: document.getElementById("planning-restock-badge"),
  planningRestockList: document.getElementById("planning-restock-list"),
  planningExpiryBadge: document.getElementById("planning-expiry-badge"),
  planningExpiryList: document.getElementById("planning-expiry-list"),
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
  zoneOptions: document.getElementById("zone-options"),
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

function openEditor(item = null) {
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
    elements.drawerTitle.textContent = "Add a storage item";
    elements.submitItem.textContent = "Save item";
    elements.itemForm.reset();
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
  renderHome(elements, state);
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

async function refreshAllItems() {
  const payload = await fetchJson("/api/items");
  state.allItems = payload.items;
}

async function refreshItems() {
  const params = new URLSearchParams();
  if (state.filters.search) {
    params.set("search", state.filters.search);
  }
  if (state.filters.category !== "all") {
    params.set("category", state.filters.category);
  }
  if (state.filters.location !== "all") {
    params.set("location", state.filters.location);
  }
  if (state.filters.status !== "all") {
    params.set("status", state.filters.status);
  }

  const query = params.toString();
  const payload = await fetchJson(`/api/items${query ? `?${query}` : ""}`);
  state.items = payload.items;
}

async function refreshFilteredItems() {
  try {
    await refreshItems();
    renderItems(elements, state);
  } catch (error) {
    showToast(error.message);
  }
}

async function refreshPage() {
  await Promise.all([refreshOverview(), refreshAllItems(), refreshItems()]);
  renderAll();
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

async function loadDemoItems() {
  try {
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

function bindEvents() {
  elements.launcherButton.addEventListener("click", (event) => {
    event.stopPropagation();
    toggleLauncher();
  });
  elements.openLauncherHome.addEventListener("click", () => toggleLauncher(true));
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

  elements.categoryFilter.addEventListener("change", () => {
    state.filters.category = elements.categoryFilter.value;
    void refreshFilteredItems();
  });

  elements.locationFilter.addEventListener("change", () => {
    state.filters.location = elements.locationFilter.value;
    void refreshFilteredItems();
  });

  elements.statusTabs.forEach((tab) => {
    tab.addEventListener("click", () => {
      state.filters.status = tab.dataset.status;
      elements.statusTabs.forEach((entry) => entry.classList.toggle("is-active", entry === tab));
      void refreshFilteredItems();
    });
  });
}

async function initialize() {
  applyTheme(getPreferredTheme());
  bindEvents();
  state.activeModule = normalizeModuleId(window.location.hash.slice(1) || "home");
  renderAll();
  setActiveModule(state.activeModule);

  elements.itemQuantity.value = "1";
  elements.itemUnit.value = "pcs";
  elements.itemMinimumQuantity.value = "0";

  try {
    await refreshPage();
  } catch (error) {
    renderDataError(elements, error.message);
  }
}

initialize();
