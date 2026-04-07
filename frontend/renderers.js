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

function renderZonePreview(container, zones) {
  if (!zones.length) {
    container.innerHTML = emptyStateMarkup("No storage zones yet.", "Add a pantry item to create the first zone.");
    return;
  }

  container.innerHTML = zones
    .slice(0, 4)
    .map(
      (zone) => `
        <article class="zone-preview-card">
          <span class="zone-count">${escapeHtml(zone.name)}</span>
          <strong>${zone.total} item${zone.total === 1 ? "" : "s"}</strong>
          <p>${zone.categories} categor${zone.categories === 1 ? "y" : "ies"} across this zone.</p>
          <div class="zone-chip-row">
            <span class="mini-chip ${escapeAttribute(zone.tone)}">${zone.expired + zone.expiring + zone.low} signals</span>
            <span class="mini-chip fresh">${zone.categories} categories</span>
          </div>
        </article>
      `,
    )
    .join("");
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

export function renderChrome(elements, state) {
  const stats = state.overview?.stats ?? getDefaultStats();
  const modules = getModuleSummaries(stats);
  const activeModule = modules.find((module) => module.id === state.activeModule) || modules[0];

  elements.topbarContext.textContent = activeModule.caption;
  elements.topbarPrimaryAction.textContent = "Add pantry item";
  elements.launcherBadge.textContent = `${modules.length} destinations`;
  elements.launcherButton.setAttribute("aria-expanded", state.launcherOpen ? "true" : "false");
  elements.launcherPanel.classList.toggle("hidden", !state.launcherOpen);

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
    .map((module) => moduleCardMarkup(module, module.id === state.activeModule, "h2"))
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
  elements.statTotal.textContent = stats.totalItems;
  elements.statZones.textContent = `${stats.storageZonesUsed} zone${stats.storageZonesUsed === 1 ? "" : "s"} active`;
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
  populateOptions(elements.locationFilter, state.overview.storageZones, "All zones", state, "location");
  populateDatalist(elements.categoryOptions, state.overview.categories);
  populateDatalist(elements.zoneOptions, state.overview.storageZones);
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

export function renderHome(elements, state) {
  const stats = state.overview?.stats ?? getDefaultStats();
  const zones = buildZoneSummaries(state.allItems);

  elements.homeHeroBadge.textContent = `${stats.urgentItems} urgent`;
  elements.homePulseTotal.textContent = stats.totalItems;
  elements.homePulseUrgent.textContent = stats.urgentItems;
  elements.homePulseZones.textContent = stats.storageZonesUsed;

  renderAlertCards(
    elements.homeAlertPreview,
    (state.overview?.alerts || []).slice(0, 3),
    "No urgent actions.",
    "Monura will surface the next action here as your pantry changes.",
  );
  renderZonePreview(elements.homeZonePreview, zones);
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
  const zones = buildZoneSummaries(state.allItems);
  if (!zones.length) {
    elements.zonesGrid.innerHTML = emptyStateMarkup(
      "No storage zones yet.",
      "Add some pantry items and this module will organize them by location.",
    );
    return;
  }

  elements.zonesGrid.innerHTML = zones
    .map(
      (zone) => `
        <article class="zone-card" data-tone="${escapeAttribute(zone.tone)}">
          <div class="zone-card-header">
            <div>
              <span class="zone-count">${escapeHtml(zone.name)}</span>
              <h2>${zone.total} item${zone.total === 1 ? "" : "s"}</h2>
            </div>
            <span class="zone-chip ${escapeAttribute(zone.tone)}">${zone.expired + zone.expiring + zone.low} signals</span>
          </div>
          <div class="zone-inline-list">
            <span>${zone.categories} categor${zone.categories === 1 ? "y" : "ies"}</span>
            <span>${zone.expired} expired</span>
            <span>${zone.expiring} expiring</span>
            <span>${zone.low} low stock</span>
          </div>
          <div class="zone-item-list">
            ${zone.items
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
              .join("")}
          </div>
        </article>
      `,
    )
    .join("");
}

export function renderPlanningModule(elements, state) {
  const restockItems = state.allItems.filter((item) => item.isLowStock || item.quantity === 0).sort(comparePriorityItems);
  const expiryItems = state.allItems
    .filter((item) => item.expiryState === "expired" || item.expiryState === "expiring")
    .sort(comparePriorityItems);

  elements.planningRestockBadge.textContent = `${restockItems.length} item${restockItems.length === 1 ? "" : "s"}`;
  elements.planningExpiryBadge.textContent = `${expiryItems.length} item${expiryItems.length === 1 ? "" : "s"}`;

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
  elements.homeAlertPreview.innerHTML = markup;
  elements.homeZonePreview.innerHTML = markup;
  elements.alertsModuleList.innerHTML = markup;
  elements.alertsSummaryList.innerHTML = markup;
  elements.zonesGrid.innerHTML = markup;
  elements.planningRestockList.innerHTML = markup;
  elements.planningExpiryList.innerHTML = markup;
}
