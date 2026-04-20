import {
  buildExpiryDetail,
  buildItemAlertDetail,
  buildRestockDetail,
  buildZoneSummaries,
  comparePriorityItems,
  emptyStateMarkup,
  escapeAttribute,
  escapeHtml,
  formatBestBefore,
  formatQuantity,
  getDefaultStats,
  getModuleSummaries,
  quantityStep,
  statusLabel,
  statusTone,
} from "./helpers.js";

function renderHighlightCards(container, alerts, fallbackTitle, fallbackDetail) {
  if (!alerts.length) {
    container.innerHTML = `
      <article class="highlight-card">
        <small>steady state</small>
        <strong>${escapeHtml(fallbackTitle)}</strong>
        <p>${escapeHtml(fallbackDetail)}</p>
      </article>
    `;
    return;
  }

  container.innerHTML = alerts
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

function renderAlertCards(container, alerts, fallbackTitle, fallbackDetail) {
  if (!alerts.length) {
    container.innerHTML = emptyStateMarkup(fallbackTitle, fallbackDetail);
    return;
  }

  container.innerHTML = alerts
    .map(
      (alert) => `
        <article class="alert-card" data-tone="${escapeAttribute(alert.tone)}">
          <small>${escapeHtml(alert.tone)}</small>
          <strong>${escapeHtml(alert.title)}</strong>
          <p>${escapeHtml(alert.detail)}</p>
        </article>
      `,
    )
    .join("");
}

function formatTimestampLabel(value) {
  if (!value) {
    return "";
  }

  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    return "";
  }

  return parsed.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
  });
}

function buildShoppingAmount(item) {
  return [item.amount, item.unit].filter(Boolean).join(" ");
}

function buildShoppingListDetail(list) {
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

function buildActiveShoppingListMeta(list) {
  const summary = `${list.pendingItems} pending, ${list.checkedItems} picked.`;
  return list.notes ? `${summary} ${list.notes}` : summary;
}

function buildShoppingItemDetail(item) {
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

function populateOptions(select, values, label, state, key) {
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
    return;
  }

  select.value = "all";
  state.filters[key] = "all";
}

function populateRequiredOptions(select, values, placeholder, preferredValue = "") {
  const previousValue = preferredValue || select.value || "";
  const normalizedValues = previousValue && !values.includes(previousValue) ? [previousValue, ...values] : values;

  select.innerHTML = [
    `<option value="">${escapeHtml(placeholder)}</option>`,
    ...normalizedValues.map((value) => `<option value="${escapeAttribute(value)}">${escapeHtml(value)}</option>`),
  ].join("");

  if (normalizedValues.includes(previousValue)) {
    select.value = previousValue;
    return;
  }

  select.value = "";
}

function populateDatalist(list, values) {
  list.innerHTML = values.map((value) => `<option value="${escapeAttribute(value)}"></option>`).join("");
}

function moduleCardMarkup(module, active, headingTag) {
  const chips = module.meta.map((entry) => `<span>${escapeHtml(entry)}</span>`).join("");
  const titleTag = headingTag === "h3" ? "h3" : "h2";
  const wrapperClass = headingTag === "h3" ? "launcher-card" : "module-card";

  return `
    <article class="${wrapperClass}${active ? " is-active" : ""}">
      <div class="module-card-top">
        <span class="module-symbol">${escapeHtml(module.symbol)}</span>
        <span class="panel-badge">${escapeHtml(module.badge)}</span>
      </div>
      <div>
        <span class="module-label">${escapeHtml(module.caption)}</span>
        <${titleTag}>${escapeHtml(module.label)}</${titleTag}>
        <p>${escapeHtml(module.description)}</p>
      </div>
      <div class="module-card-meta">${chips}</div>
      <button class="module-jump" type="button" data-module-target="${escapeAttribute(module.id)}">
        ${active ? "Current module" : module.id === "home" ? "Go home" : "Open module"}
      </button>
    </article>
  `;
}

function homeModuleCardMarkup(module, active) {
  return `
    <article class="module-card${active ? " is-active" : ""}">
      <div class="module-card-top">
        <span class="module-symbol">${escapeHtml(module.symbol)}</span>
      </div>
      <div>
        <span class="module-label">${escapeHtml(module.caption)}</span>
        <h2>${escapeHtml(module.label)}</h2>
        <p>${escapeHtml(module.description)}</p>
      </div>
      <button class="module-jump" type="button" data-module-target="${escapeAttribute(module.id)}">
        ${active ? "Current module" : "Open module"}
      </button>
    </article>
  `;
}

export function renderChrome(elements, state) {
  const stats = state.overview?.stats ?? getDefaultStats();
  const modules = getModuleSummaries(stats);
  const activeModule = modules.find((module) => module.id === state.activeModule) || modules[0];
  const user = state.session?.user || null;

  elements.topbarContext.textContent = activeModule.caption;
  elements.topbarPrimaryAction.textContent = "Add pantry item";
  elements.launcherBadge.textContent = `${modules.length} destinations`;
  elements.launcherButton.setAttribute("aria-expanded", state.launcherOpen ? "true" : "false");
  elements.launcherPanel.classList.toggle("hidden", !state.launcherOpen);
  elements.sessionSummary.classList.toggle("hidden", !user);
  elements.sessionSummary.innerHTML = user
    ? `<span>Signed in</span><strong>${escapeHtml(user.displayName || user.username)}</strong>`
    : "";
  elements.logoutLink.classList.toggle("hidden", !user);

  elements.modulePills.innerHTML = modules
    .map(
      (module) => `
        <button class="module-pill${module.id === state.activeModule ? " is-active" : ""}" data-module-target="${escapeAttribute(module.id)}" type="button">
          ${escapeHtml(module.label)}
        </button>
      `,
    )
    .join("");

  elements.launcherGrid.innerHTML = modules.map((module) => moduleCardMarkup(module, module.id === state.activeModule, "h3")).join("");
  elements.homeModuleGrid.innerHTML = modules
    .filter((module) => module.id !== "home")
    .map((module) => homeModuleCardMarkup(module, module.id === state.activeModule))
    .join("");

  elements.moduleViews.forEach((view) => {
    view.classList.toggle("hidden", view.dataset.module !== state.activeModule);
  });
}

export function renderOverview(elements, state) {
  if (!state.overview) {
    return;
  }

  const stats = state.overview.stats;
  const zoneNames = state.zones.map((zone) => zone.name);
  elements.statTotal.textContent = stats.totalItems;
  elements.statZones.textContent = `${stats.storageZonesUsed} zone${stats.storageZonesUsed === 1 ? "" : "s"} configured`;
  elements.statExpiring.textContent = stats.expiringSoon;
  elements.statExpired.textContent = stats.expiredItems;
  elements.statLow.textContent = stats.lowStockItems;

  elements.focusBadge.textContent = `${stats.urgentItems} urgent`;
  elements.focusTitle.textContent =
    stats.urgentItems === 0
      ? "Everything is under control."
      : stats.urgentItems === 1
        ? "One ingredient needs a decision."
        : `${stats.urgentItems} items need attention next.`;

  renderHighlightCards(
    elements.heroHighlightList,
    state.overview.alerts,
    "No urgent shelf pressure.",
    "Your current inventory has no expiry or reserve alarms.",
  );
  renderAlertCards(
    elements.alertList,
    state.overview.alerts,
    "Nothing critical right now.",
    "Add some items or wait for the inventory to change.",
  );

  populateOptions(elements.categoryFilter, state.overview.categories, "All categories", state, "category");
  populateOptions(elements.locationFilter, zoneNames, "All zones", state, "location");
  populateDatalist(elements.categoryOptions, state.overview.categories);
  populateRequiredOptions(elements.itemStorageZone, zoneNames, "Select zone", state.editingItem?.storageZone || "");
}

export function renderItems(elements, state) {
  elements.inventoryCaption.textContent = `${state.items.length} item${state.items.length === 1 ? "" : "s"}`;

  if (!state.items.length) {
    elements.inventoryList.innerHTML = emptyStateMarkup(
      "No items match this view.",
      "Adjust the filters or add a new ingredient to start tracking the pantry.",
    );
    return;
  }

  elements.inventoryList.innerHTML = state.items
    .map((item) => {
      const tone = statusTone(item);
      const reserveBase = Math.max(item.quantity, item.minimumQuantity * 2, 1);
      const reserveWidth = Math.max(12, Math.min(100, (item.quantity / reserveBase) * 100));
      const step = quantityStep(item.unit);

      return `
        <article class="item-card" data-tone="${escapeAttribute(tone)}">
          <div class="item-top">
            <div>
              <p class="item-category">${escapeHtml(item.category)}</p>
              <h3>${escapeHtml(item.name)}</h3>
            </div>
            <span class="status-pill ${tone === "calm" ? "low" : tone}">${escapeHtml(statusLabel(item))}</span>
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

export function renderAlertsModule(elements, state) {
  const priorityItems = state.allItems
    .filter((item) => item.expiryState === "expired" || item.expiryState === "expiring" || item.isLowStock)
    .sort(comparePriorityItems);

  elements.alertsModuleBadge.textContent = `${priorityItems.length} item${priorityItems.length === 1 ? "" : "s"}`;

  if (!priorityItems.length) {
    elements.alertsModuleList.innerHTML = emptyStateMarkup(
      "No active alerts.",
      "This module will fill up when something is expiring, expired, or below reserve.",
    );
  } else {
    elements.alertsModuleList.innerHTML = priorityItems
      .slice(0, 10)
      .map(
        (item) => `
          <article class="alert-card" data-tone="${escapeAttribute(statusTone(item))}">
            <small>${escapeHtml(statusLabel(item))}</small>
            <strong>${escapeHtml(item.name)}</strong>
            <p>${escapeHtml(buildItemAlertDetail(item))}</p>
          </article>
        `,
      )
      .join("");
  }

  renderHighlightCards(
    elements.alertsSummaryList,
    state.overview?.alerts || [],
    "No module pressure.",
    "Nothing needs immediate action right now.",
  );
}

export function renderZonesModule(elements, state) {
  const zones = buildZoneSummaries(state.zones, state.allItems);
  elements.zonesTotalBadge.textContent = `${zones.length} zone${zones.length === 1 ? "" : "s"}`;

  if (!zones.length) {
    elements.zonesGrid.innerHTML = emptyStateMarkup(
      "No storage zones yet.",
      "Create your first zone here before assigning pantry items to it.",
    );
    return;
  }

  elements.zonesGrid.innerHTML = zones
    .map(
      (zone) => {
        const metadata = [
          zone.floor ? `Floor: ${zone.floor}` : "",
          zone.room ? `Room: ${zone.room}` : "",
          zone.details || "",
        ].filter(Boolean);

        return `
        <article class="zone-card" data-tone="${escapeAttribute(zone.tone)}">
          <div class="zone-card-header">
            <div>
              <span class="zone-count">${escapeHtml(zone.room || "Zone")}</span>
              <h2>${escapeHtml(zone.name)}</h2>
            </div>
            <span class="zone-chip ${escapeAttribute(zone.tone)}">${zone.total} item${zone.total === 1 ? "" : "s"}</span>
          </div>
          <div class="zone-metadata-list">
            ${
              metadata.length
                ? metadata.map((entry) => `<span>${escapeHtml(entry)}</span>`).join("")
                : '<span>No location metadata yet.</span>'
            }
          </div>
          <div class="zone-inline-list">
            <span>${zone.categories} categor${zone.categories === 1 ? "y" : "ies"}</span>
            <span>${zone.expired} expired</span>
            <span>${zone.expiring} expiring</span>
            <span>${zone.low} low stock</span>
          </div>
          <div class="zone-item-list">
            ${
              zone.items.length
                ? zone.items
                    .slice(0, 4)
                    .map(
                      (item) => `
                        <div class="zone-item-row">
                          <div>
                            <strong>${escapeHtml(item.name)}</strong>
                            <span>${escapeHtml(item.category)}</span>
                          </div>
                          <span>${escapeHtml(formatQuantity(item.quantity, item.unit))}</span>
                        </div>
                      `,
                    )
                    .join("")
                : '<p class="zone-card-empty">No pantry items are assigned to this zone yet.</p>'
            }
          </div>
          ${
            zone.id
              ? `
                <div class="item-actions zone-actions">
                  <button class="action-chip" type="button" data-zone-action="edit" data-id="${zone.id}">
                    Edit
                  </button>
                  <button
                    class="action-chip"
                    type="button"
                    data-zone-action="delete"
                    data-id="${zone.id}"
                    ${zone.total ? "disabled" : ""}
                  >
                    ${zone.total ? "In use" : "Delete"}
                  </button>
                </div>
              `
              : ""
          }
        </article>
      `;
      },
    )
    .join("");
}

export function renderPlanningModule(elements, state) {
  const shoppingLists = state.shoppingLists || [];
  const activeShoppingList =
    shoppingLists.find((shoppingList) => shoppingList.id === state.activeShoppingListId) || null;
  const restockItems = state.allItems.filter((item) => item.isLowStock || item.quantity === 0).sort(comparePriorityItems);
  const expiryItems = state.allItems
    .filter((item) => item.expiryState === "expired" || item.expiryState === "expiring")
    .sort(comparePriorityItems);

  elements.planningShoppingBadge.textContent = `${shoppingLists.length} list${shoppingLists.length === 1 ? "" : "s"}`;
  elements.planningRestockBadge.textContent = `${restockItems.length} item${restockItems.length === 1 ? "" : "s"}`;
  elements.planningExpiryBadge.textContent = `${expiryItems.length} item${expiryItems.length === 1 ? "" : "s"}`;

  elements.shoppingLists.innerHTML = shoppingLists.length
    ? shoppingLists
        .map((shoppingList) => {
          const isActive = activeShoppingList?.id === shoppingList.id;
          const chipLabel = shoppingList.pendingItems
            ? `${shoppingList.pendingItems} pending`
            : shoppingList.totalItems
              ? "Picked"
              : "Empty";

          return `
            <button
              class="shopping-list-card${isActive ? " is-active" : ""}"
              type="button"
              data-shopping-list-action="select"
              data-id="${shoppingList.id}"
            >
              <div class="shopping-card-top">
                <div>
                  <strong>${escapeHtml(shoppingList.name)}</strong>
                  <p>${escapeHtml(buildShoppingListDetail(shoppingList))}</p>
                </div>
                <span class="mini-chip ${shoppingList.pendingItems ? "calm" : "fresh"}">${escapeHtml(chipLabel)}</span>
              </div>
              <div class="planning-meta">
                <span>${shoppingList.totalItems} item${shoppingList.totalItems === 1 ? "" : "s"}</span>
                <span>${shoppingList.checkedItems} picked</span>
                <span>${escapeHtml(`Updated ${formatTimestampLabel(shoppingList.updatedAt) || "recently"}`)}</span>
              </div>
            </button>
          `;
        })
        .join("")
    : emptyStateMarkup(
        "No shopping lists yet.",
        "Create a list above to plan a store run, barbecue, or pantry refill.",
      );

  elements.shoppingDeleteList.classList.toggle("hidden", !activeShoppingList);
  elements.shoppingEntryForm.classList.toggle("hidden", !activeShoppingList);
  elements.shoppingActiveListTitle.textContent = activeShoppingList ? activeShoppingList.name : "Create a list to start";
  elements.shoppingActiveListMeta.textContent = activeShoppingList
    ? buildActiveShoppingListMeta(activeShoppingList)
    : "Shopping items stay flexible, so amount, unit, details, and notes are all optional.";

  elements.shoppingEntryList.innerHTML = activeShoppingList
    ? activeShoppingList.items.length
      ? activeShoppingList.items
          .map((shoppingItem) => {
            const meta = [
              buildShoppingAmount(shoppingItem),
              `Updated ${formatTimestampLabel(shoppingItem.updatedAt) || "recently"}`,
            ].filter(Boolean);

            return `
              <article class="planning-card shopping-entry-card${shoppingItem.isChecked ? " is-checked" : ""}" data-tone="${shoppingItem.isChecked ? "fresh" : "calm"}">
                <div class="planning-card-header">
                  <strong>${escapeHtml(shoppingItem.name)}</strong>
                  <span class="mini-chip ${shoppingItem.isChecked ? "fresh" : "calm"}">${shoppingItem.isChecked ? "Picked" : "Pending"}</span>
                </div>
                <p>${escapeHtml(buildShoppingItemDetail(shoppingItem))}</p>
                <div class="planning-meta">
                  ${meta.map((entry) => `<span>${escapeHtml(entry)}</span>`).join("")}
                </div>
                <div class="item-actions">
                  <button class="action-chip" type="button" data-shopping-item-action="toggle" data-id="${shoppingItem.id}">
                    ${shoppingItem.isChecked ? "Need again" : "Mark picked"}
                  </button>
                  <button class="action-chip" type="button" data-shopping-item-action="delete" data-id="${shoppingItem.id}">
                    Delete
                  </button>
                </div>
              </article>
            `;
          })
          .join("")
      : emptyStateMarkup(
          "No items on this list yet.",
          "Add an ingredient name and fill in amount, unit, or notes only when they help.",
        )
    : emptyStateMarkup(
        "No list selected.",
        "Choose a shopping list or create one to start adding items.",
      );

  elements.planningRestockList.innerHTML = restockItems.length
    ? restockItems
        .slice(0, 8)
        .map(
          (item) => `
            <article class="planning-card" data-tone="${escapeAttribute(statusTone(item))}">
              <div class="planning-card-header">
                <strong>${escapeHtml(item.name)}</strong>
                <span class="mini-chip calm">Restock</span>
              </div>
              <p>${escapeHtml(buildRestockDetail(item))}</p>
              <div class="planning-meta">
                <span>${escapeHtml(item.storageZone)}</span>
                <span>${escapeHtml(formatQuantity(item.quantity, item.unit))}</span>
              </div>
            </article>
          `,
        )
        .join("")
    : emptyStateMarkup("No restock pressure.", "Reserve targets are currently covered.");

  elements.planningExpiryList.innerHTML = expiryItems.length
    ? expiryItems
        .slice(0, 8)
        .map(
          (item) => `
            <article class="planning-card" data-tone="${escapeAttribute(statusTone(item))}">
              <div class="planning-card-header">
                <strong>${escapeHtml(item.name)}</strong>
                <span class="mini-chip ${escapeAttribute(statusTone(item))}">${escapeHtml(statusLabel(item))}</span>
              </div>
              <p>${escapeHtml(buildExpiryDetail(item))}</p>
              <div class="planning-meta">
                <span>${escapeHtml(item.storageZone)}</span>
                <span>${escapeHtml(formatBestBefore(item))}</span>
              </div>
            </article>
          `,
        )
        .join("")
    : emptyStateMarkup("No expiry pressure.", "Nothing is expiring soon.");
}

export function renderDataError(elements, message) {
  const markup = emptyStateMarkup("Could not load Monura.", message);
  elements.inventoryList.innerHTML = markup;
  elements.alertsModuleList.innerHTML = markup;
  elements.alertsSummaryList.innerHTML = markup;
  elements.zonesGrid.innerHTML = markup;
  elements.shoppingLists.innerHTML = markup;
  elements.shoppingEntryList.innerHTML = markup;
  elements.shoppingDeleteList.classList.add("hidden");
  elements.shoppingEntryForm.classList.add("hidden");
  elements.planningRestockList.innerHTML = markup;
  elements.planningExpiryList.innerHTML = markup;
}
