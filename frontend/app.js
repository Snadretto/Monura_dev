const state = {
  items: [],
  overview: null,
  filters: {
    search: "",
    category: "all",
    location: "all",
    status: "all",
  },
  editingItem: null,
  toastTimeout: null,
};

function dateOffset(days) {
  const nextDate = new Date();
  nextDate.setHours(12, 0, 0, 0);
  nextDate.setDate(nextDate.getDate() + days);
  return nextDate.toISOString().slice(0, 10);
}

const demoItems = [
  {
    name: "Brown Rice",
    category: "Pantry",
    storage_zone: "Dry Shelf",
    quantity: 2,
    unit: "bags",
    minimum_quantity: 1,
    best_before: dateOffset(165),
    notes: "Use for weekday bowls.",
  },
  {
    name: "Baby Spinach",
    category: "Produce",
    storage_zone: "Fridge Drawer",
    quantity: 1,
    unit: "bag",
    minimum_quantity: 1,
    best_before: dateOffset(1),
    notes: "Good for wraps and omelettes.",
  },
  {
    name: "Chicken Stock",
    category: "Prepared",
    storage_zone: "Cupboard",
    quantity: 1,
    unit: "carton",
    minimum_quantity: 2,
    best_before: dateOffset(210),
    notes: "Restock before soup night.",
  },
  {
    name: "Frozen Berries",
    category: "Frozen",
    storage_zone: "Freezer Left",
    quantity: 3,
    unit: "packs",
    minimum_quantity: 1,
    best_before: dateOffset(190),
    notes: "Smoothies and overnight oats.",
  },
];

const elements = {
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

  if (elements.themeToggle && elements.themeToggleLabel) {
    const currentLabel = `${theme.charAt(0).toUpperCase()}${theme.slice(1)} mode`;
    const nextTheme = theme === "dark" ? "light" : "dark";
    elements.themeToggleLabel.textContent = currentLabel;
    elements.themeToggle.setAttribute("title", `Switch to ${nextTheme} mode`);
    elements.themeToggle.setAttribute("aria-label", `Switch to ${nextTheme} mode`);
    elements.themeToggle.setAttribute("aria-pressed", theme === "dark" ? "true" : "false");
  }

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
    const message = payload && payload.error ? payload.error : "Request failed.";
    throw new Error(message);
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

function formatQuantity(quantity, unit) {
  const displayQuantity = Number.isInteger(quantity)
    ? quantity.toString()
    : quantity.toFixed(2).replace(/\.00$/, "");
  return `${displayQuantity} ${unit}`;
}

function formatBestBefore(item) {
  if (!item.bestBefore) {
    return "No date";
  }

  const formatted = new Date(`${item.bestBefore}T00:00:00`).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
  });

  if (item.expiryState === "expired") {
    return `Expired ${formatted}`;
  }
  if (item.expiryState === "expiring") {
    return `Use by ${formatted}`;
  }
  return `Best before ${formatted}`;
}

function statusLabel(item) {
  if (item.expiryState === "expired") {
    return "Expired";
  }
  if (item.expiryState === "expiring") {
    return "Expiring";
  }
  if (item.isLowStock) {
    return "Low stock";
  }
  if (item.expiryState === "fresh") {
    return "Fresh";
  }
  return "Tracked";
}

function statusTone(item) {
  if (item.expiryState === "expired") {
    return "danger";
  }
  if (item.expiryState === "expiring") {
    return "warning";
  }
  if (item.isLowStock) {
    return "calm";
  }
  return "fresh";
}

function quantityStep(unit) {
  const normalized = (unit || "").trim().toLowerCase();
  if (normalized === "kg" || normalized === "l") {
    return 0.25;
  }
  if (normalized === "g" || normalized === "ml") {
    return 100;
  }
  return 1;
}

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function escapeAttribute(value) {
  return escapeHtml(value).replaceAll("'", "&#39;");
}

function renderHighlightCards(alerts) {
  if (!alerts.length) {
    elements.heroHighlightList.innerHTML = `
      <article class="highlight-card">
        <small>steady state</small>
        <strong>No urgent shelf pressure.</strong>
        <p>Your current inventory has no expiry or reserve alarms.</p>
      </article>
    `;
    return;
  }

  elements.heroHighlightList.innerHTML = alerts
    .slice(0, 3)
    .map(
      (alert) => `
        <article class="highlight-card">
          <small>${escapeHtml(alert.tone)}</small>
          <strong>${escapeHtml(alert.title)}</strong>
          <p>${escapeHtml(alert.detail)}</p>
        </article>
      `,
    )
    .join("");
}

function renderAlerts(alerts) {
  if (!alerts.length) {
    elements.alertList.innerHTML = `
      <article class="empty-state">
        <strong>Nothing critical right now.</strong>
        <p>Add some items or wait for the inventory to change.</p>
      </article>
    `;
    return;
  }

  elements.alertList.innerHTML = alerts
    .map(
      (alert) => `
        <article class="alert-card" data-tone="${escapeHtml(alert.tone)}">
          <small>${escapeHtml(alert.tone)}</small>
          <strong>${escapeHtml(alert.title)}</strong>
          <p>${escapeHtml(alert.detail)}</p>
        </article>
      `,
    )
    .join("");
}

function populateOptions(select, values, label) {
  const previousValue = select.value || "all";
  select.innerHTML = `<option value="all">${label}</option>`;

  values.forEach((value) => {
    const option = document.createElement("option");
    option.value = value;
    option.textContent = value;
    select.appendChild(option);
  });

  if (values.includes(previousValue)) {
    select.value = previousValue;
  } else {
    select.value = "all";
    if (select === elements.categoryFilter) {
      state.filters.category = "all";
    }
    if (select === elements.locationFilter) {
      state.filters.location = "all";
    }
  }
}

function populateDatalist(list, values) {
  list.innerHTML = values.map((value) => `<option value="${escapeAttribute(value)}"></option>`).join("");
}

function renderOverview() {
  const overview = state.overview;
  if (!overview) {
    return;
  }

  const stats = overview.stats;
  elements.statTotal.textContent = stats.totalItems;
  elements.statZones.textContent = `${stats.storageZonesUsed} zone${stats.storageZonesUsed === 1 ? "" : "s"} active`;
  elements.statExpiring.textContent = stats.expiringSoon;
  elements.statExpired.textContent = stats.expiredItems;
  elements.statLow.textContent = stats.lowStockItems;

  const urgentCount = stats.urgentItems;
  elements.focusBadge.textContent = `${urgentCount} urgent`;
  elements.focusTitle.textContent =
    urgentCount === 0
      ? "Everything is under control."
      : urgentCount === 1
        ? "One ingredient needs a decision."
        : `${urgentCount} items need attention next.`;

  renderHighlightCards(overview.alerts);
  renderAlerts(overview.alerts);
  populateOptions(elements.categoryFilter, overview.categories, "All categories");
  populateOptions(elements.locationFilter, overview.storageZones, "All zones");
  populateDatalist(elements.categoryOptions, overview.categories);
  populateDatalist(elements.zoneOptions, overview.storageZones);
}

function renderItems() {
  elements.inventoryCaption.textContent = `${state.items.length} item${state.items.length === 1 ? "" : "s"}`;

  if (!state.items.length) {
    elements.inventoryList.innerHTML = `
      <article class="empty-state">
        <strong>No items match this view.</strong>
        <p>Adjust the filters or add a new ingredient to start tracking the pantry.</p>
      </article>
    `;
    return;
  }

  elements.inventoryList.innerHTML = state.items
    .map((item) => {
      const tone = statusTone(item);
      const reserveBase = Math.max(item.quantity, item.minimumQuantity * 2, 1);
      const reserveWidth = Math.max(12, Math.min(100, (item.quantity / reserveBase) * 100));
      const step = quantityStep(item.unit);

      return `
        <article class="item-card" data-tone="${tone}">
          <div class="item-top">
            <div>
              <p class="item-category">${escapeHtml(item.category)}</p>
              <h3>${escapeHtml(item.name)}</h3>
            </div>
            <span class="status-pill ${tone === "calm" ? "low" : tone}">${statusLabel(item)}</span>
          </div>

          <div class="item-meta">
            <span>${escapeHtml(formatQuantity(item.quantity, item.unit))}</span>
            <span>${escapeHtml(item.storageZone)}</span>
            <span>${escapeHtml(formatBestBefore(item))}</span>
          </div>

          <div>
            <div class="reserve-chip">Reserve target: ${escapeHtml(formatQuantity(item.minimumQuantity, item.unit))}</div>
            <div class="stock-bar" aria-hidden="true">
              <span style="width: ${reserveWidth}%"></span>
            </div>
          </div>

          <p>${escapeHtml(item.notes || "No notes recorded.")}</p>

          <div class="item-actions">
            <button class="action-chip" type="button" data-action="consume" data-id="${item.id}" data-step="${step}">
              Use ${step}
            </button>
            <button class="action-chip" type="button" data-action="restock" data-id="${item.id}" data-step="${step}">
              Restock ${step}
            </button>
            <button class="action-chip" type="button" data-action="edit" data-id="${item.id}">
              Edit
            </button>
            <button class="action-chip" type="button" data-action="delete" data-id="${item.id}">
              Delete
            </button>
          </div>
        </article>
      `;
    })
    .join("");
}

async function refreshOverview() {
  state.overview = await fetchJson("/api/overview");
  renderOverview();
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
  renderItems();
}

async function refreshPage() {
  await Promise.all([refreshOverview(), refreshItems()]);
}

async function saveItem(event) {
  event.preventDefault();

  const payload = buildItemPayload();
  if (!payload.name) {
    showToast("Name is required.");
    elements.itemName.focus();
    return;
  }

  const editingItem = state.editingItem;
  const request = editingItem
    ? fetchJson(`/api/items/${editingItem.id}`, {
        method: "PATCH",
        body: JSON.stringify(payload),
      })
    : fetchJson("/api/items", {
        method: "POST",
        body: JSON.stringify(payload),
      });

  try {
    await request;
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
  const confirmed = window.confirm("Delete this storage item?");
  if (!confirmed) {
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

  const action = target.dataset.action;
  const itemId = Number(target.dataset.id);
  const item = state.items.find((entry) => entry.id === itemId);
  if (!item) {
    return;
  }

  if (action === "edit") {
    openEditor(item);
    return;
  }
  if (action === "delete") {
    void deleteItemById(itemId);
    return;
  }

  const step = Number(target.dataset.step);
  if (action === "consume") {
    void adjustItem(itemId, -step);
    return;
  }
  if (action === "restock") {
    void adjustItem(itemId, step);
  }
}

function bindEvents() {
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

  elements.searchInput.addEventListener("input", () => {
    state.filters.search = elements.searchInput.value.trim();
    void refreshItems();
  });

  elements.categoryFilter.addEventListener("change", () => {
    state.filters.category = elements.categoryFilter.value;
    void refreshItems();
  });

  elements.locationFilter.addEventListener("change", () => {
    state.filters.location = elements.locationFilter.value;
    void refreshItems();
  });

  elements.statusTabs.forEach((tab) => {
    tab.addEventListener("click", () => {
      state.filters.status = tab.dataset.status;
      elements.statusTabs.forEach((entry) => entry.classList.toggle("is-active", entry === tab));
      void refreshItems();
    });
  });
}

async function initialize() {
  applyTheme(getPreferredTheme());
  bindEvents();
  elements.itemQuantity.value = "1";
  elements.itemUnit.value = "pcs";
  elements.itemMinimumQuantity.value = "0";

  try {
    await refreshPage();
  } catch (error) {
    elements.inventoryList.innerHTML = `
      <article class="empty-state">
        <strong>Could not load the storage board.</strong>
        <p>${escapeHtml(error.message)}</p>
      </article>
    `;
  }
}

initialize();
