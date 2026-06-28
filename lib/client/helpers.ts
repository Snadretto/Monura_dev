import type { OverviewStats, PantryItem, Zone } from "@/lib/types";

export type ModuleId = "home" | "pantry" | "alerts" | "zones" | "planning" | "budget";

export type ModuleRegistryEntry = {
  id: ModuleId;
  label: string;
  symbol: string;
  caption: string;
  description: string;
};

export const moduleRegistry: ModuleRegistryEntry[] = [
  {
    id: "home",
    label: "Home",
    symbol: "HM",
    caption: "Module launcher",
    description: "Jump back here to open any Monura workspace."
  },
  {
    id: "pantry",
    label: "Pantry",
    symbol: "PN",
    caption: "Live stock board",
    description: "Track quantities, dates, reserve levels, and storage zones."
  },
  {
    id: "alerts",
    label: "Alerts",
    symbol: "AL",
    caption: "Action queue",
    description: "Review low stock and expiry pressure first."
  },
  {
    id: "zones",
    label: "Zones",
    symbol: "ZN",
    caption: "Storage map",
    description: "See what sits in every shelf, drawer, and freezer."
  },
  {
    id: "planning",
    label: "Planning",
    symbol: "PL",
    caption: "Restock and use next",
    description: "Prepare shopping lists, restocks, and use-soon decisions."
  },
  {
    id: "budget",
    label: "Budget",
    symbol: "BG",
    caption: "Personal finance cockpit",
    description: "Plan fixed costs, record spending, and track reserves and annual goals."
  }
];

export function dateOffset(days: number): string {
  const nextDate = new Date();
  nextDate.setHours(12, 0, 0, 0);
  nextDate.setDate(nextDate.getDate() + days);
  return nextDate.toISOString().slice(0, 10);
}

export const demoItems = [
  {
    name: "Brown Rice",
    category: "Pantry",
    storage_zone: "Dry Shelf",
    quantity: 2,
    unit: "bags",
    minimum_quantity: 1,
    best_before: dateOffset(165),
    notes: "Use for weekday bowls."
  },
  {
    name: "Baby Spinach",
    category: "Produce",
    storage_zone: "Fridge Drawer",
    quantity: 1,
    unit: "bag",
    minimum_quantity: 1,
    best_before: dateOffset(1),
    notes: "Good for wraps and omelettes."
  },
  {
    name: "Chicken Stock",
    category: "Prepared",
    storage_zone: "Cupboard",
    quantity: 1,
    unit: "carton",
    minimum_quantity: 2,
    best_before: dateOffset(210),
    notes: "Restock before soup night."
  },
  {
    name: "Frozen Berries",
    category: "Frozen",
    storage_zone: "Freezer Left",
    quantity: 3,
    unit: "packs",
    minimum_quantity: 1,
    best_before: dateOffset(190),
    notes: "Smoothies and overnight oats."
  }
];

export function getDefaultStats(): OverviewStats {
  return {
    totalItems: 0,
    expiredItems: 0,
    expiringSoon: 0,
    lowStockItems: 0,
    urgentItems: 0,
    storageZonesUsed: 0
  };
}

export function getModuleSummaries(stats: OverviewStats) {
  return moduleRegistry.map((module) => {
    switch (module.id) {
      case "home":
        return {
          ...module,
          badge: `${stats.totalItems} tracked`,
          meta: [`${stats.urgentItems} urgent`, `${stats.storageZonesUsed} zones`]
        };
      case "pantry":
        return {
          ...module,
          badge: `${stats.totalItems} items`,
          meta: [`${stats.expiringSoon} expiring`, `${stats.lowStockItems} low stock`]
        };
      case "alerts":
        return {
          ...module,
          badge: `${stats.urgentItems} urgent`,
          meta: [`${stats.expiredItems} expired`, `${stats.expiringSoon} expiring`]
        };
      case "zones":
        return {
          ...module,
          badge: `${stats.storageZonesUsed} zones`,
          meta: [`${stats.totalItems} total items`, `${stats.lowStockItems} low stock`]
        };
      case "planning":
        return {
          ...module,
          badge: `${stats.lowStockItems} restock`,
          meta: [
            `${stats.expiredItems + stats.expiringSoon} use soon`,
            `${stats.storageZonesUsed} zones`
          ]
        };
      case "budget":
        return {
          ...module,
          badge: "CHF",
          meta: ["monthly plan", "goals and reserves"]
        };
      default:
        return { ...module, badge: "0", meta: [] };
    }
  });
}

export function normalizeModuleId(value: string | null | undefined): ModuleId {
  const normalized = String(value || "").trim().toLowerCase();
  return moduleRegistry.some((module) => module.id === normalized)
    ? (normalized as ModuleId)
    : "home";
}

export function formatQuantity(quantity: number, unit: string): string {
  const displayQuantity = Number.isInteger(quantity)
    ? quantity.toString()
    : quantity.toFixed(2).replace(/\.00$/, "");
  return `${displayQuantity} ${unit}`;
}

export function formatBestBefore(item: PantryItem): string {
  if (!item.bestBefore) {
    return "No date";
  }

  const formatted = new Date(`${item.bestBefore}T00:00:00`).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric"
  });

  if (item.expiryState === "expired") {
    return `Expired ${formatted}`;
  }
  if (item.expiryState === "expiring") {
    return `Use by ${formatted}`;
  }
  return `Best before ${formatted}`;
}

export function statusLabel(item: PantryItem): string {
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

export function statusTone(item: PantryItem): "danger" | "warning" | "calm" | "fresh" {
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

export function quantityStep(unit: string): number {
  const normalized = unit.trim().toLowerCase();
  if (normalized === "kg" || normalized === "l") {
    return 0.25;
  }
  if (normalized === "g" || normalized === "ml") {
    return 100;
  }
  return 1;
}

function priorityRank(item: PantryItem): number {
  if (item.expiryState === "expired") {
    return 0;
  }
  if (item.expiryState === "expiring") {
    return 1;
  }
  if (item.isLowStock) {
    return 2;
  }
  return 3;
}

export function comparePriorityItems(left: PantryItem, right: PantryItem): number {
  const rankDelta = priorityRank(left) - priorityRank(right);
  if (rankDelta !== 0) {
    return rankDelta;
  }

  const leftDate = left.daysUntilExpiry ?? Number.POSITIVE_INFINITY;
  const rightDate = right.daysUntilExpiry ?? Number.POSITIVE_INFINITY;
  if (leftDate !== rightDate) {
    return leftDate - rightDate;
  }

  return left.name.localeCompare(right.name);
}

export function buildZoneSummaries(zones: Zone[], items: PantryItem[]) {
  const grouped = new Map<
    string,
    {
      id: number | null;
      name: string;
      floor: string;
      room: string;
      details: string;
      items: PantryItem[];
      categories: Set<string>;
      expired: number;
      expiring: number;
      low: number;
    }
  >();

  for (const zone of zones) {
    grouped.set(zone.name.toLowerCase(), {
      id: zone.id,
      name: zone.name,
      floor: zone.floor || "",
      room: zone.room || "",
      details: zone.details || "",
      items: [],
      categories: new Set(),
      expired: 0,
      expiring: 0,
      low: 0
    });
  }

  for (const item of items) {
    const key = (item.storageZone || "Unassigned").toLowerCase();
    const zone =
      grouped.get(key) || {
        id: null,
        name: item.storageZone || "Unassigned",
        floor: "",
        room: "",
        details: "",
        items: [] as PantryItem[],
        categories: new Set<string>(),
        expired: 0,
        expiring: 0,
        low: 0
      };

    zone.items.push(item);
    zone.categories.add(item.category);
    if (item.expiryState === "expired") {
      zone.expired += 1;
    }
    if (item.expiryState === "expiring") {
      zone.expiring += 1;
    }
    if (item.isLowStock) {
      zone.low += 1;
    }

    grouped.set(key, {
      id: zone.id,
      name: zone.name,
      floor: zone.floor,
      room: zone.room,
      details: zone.details,
      items: zone.items,
      categories: zone.categories,
      expired: zone.expired,
      expiring: zone.expiring,
      low: zone.low
    });
  }

  return [...grouped.values()]
    .map((zone) => ({
      id: zone.id,
      name: zone.name,
      floor: zone.floor,
      room: zone.room,
      details: zone.details,
      items: [...zone.items].sort(comparePriorityItems),
      total: zone.items.length,
      categories: zone.categories.size,
      expired: zone.expired,
      expiring: zone.expiring,
      low: zone.low,
      tone: zone.expired ? "danger" : zone.expiring ? "warning" : zone.low ? "calm" : "fresh"
    }))
    .sort((left, right) => {
      const urgencyDelta =
        right.expired + right.expiring + right.low - (left.expired + left.expiring + left.low);
      if (urgencyDelta !== 0) {
        return urgencyDelta;
      }
      return left.name.localeCompare(right.name);
    });
}

export function buildItemAlertDetail(item: PantryItem): string {
  if (item.expiryState === "expired") {
    return `${item.name} is stored in ${item.storageZone} and is already past its date.`;
  }
  if (item.expiryState === "expiring") {
    return `${item.name} should be used ${
      item.daysUntilExpiry === 0
        ? "today"
        : `in ${item.daysUntilExpiry} day${item.daysUntilExpiry === 1 ? "" : "s"}`
    } from ${item.storageZone}.`;
  }
  return `${item.name} is at ${formatQuantity(item.quantity, item.unit)} with a reserve target of ${formatQuantity(
    item.minimumQuantity,
    item.unit
  )}.`;
}

export function buildRestockDetail(item: PantryItem): string {
  return `${formatQuantity(item.quantity, item.unit)} left in ${item.storageZone}; target is ${formatQuantity(
    item.minimumQuantity,
    item.unit
  )}.`;
}

export function buildExpiryDetail(item: PantryItem): string {
  if (item.expiryState === "expired") {
    return `${item.name} is expired and should be handled immediately.`;
  }

  const days = item.daysUntilExpiry ?? 0;
  return `${item.name} should be used ${
    days === 0 ? "today" : `in ${days} day${days === 1 ? "" : "s"}`
  }.`;
}

function normalizeText(value: string | null | undefined): string {
  return String(value || "").trim().toLowerCase();
}

function buildItemSearchIndex(item: PantryItem): string {
  return [
    item.name,
    item.category,
    item.storageZone,
    item.unit,
    item.notes || "",
    item.bestBefore || "",
    String(item.quantity ?? ""),
    String(item.minimumQuantity ?? "")
  ]
    .join(" ")
    .toLowerCase();
}

export function matchesItemSearch(item: PantryItem, value: string): boolean {
  const query = normalizeText(value);
  if (!query) {
    return true;
  }
  return buildItemSearchIndex(item).includes(query);
}

export function matchesItemStatus(item: PantryItem, status: string): boolean {
  const normalizedStatus = normalizeText(status) || "all";
  if (normalizedStatus === "all") {
    return true;
  }
  if (normalizedStatus === "low") {
    return item.isLowStock;
  }
  if (normalizedStatus === "expired") {
    return item.expiryState === "expired";
  }
  if (normalizedStatus === "expiring") {
    return item.expiryState === "expiring";
  }
  if (normalizedStatus === "fresh") {
    return item.expiryState === "fresh" && !item.isLowStock;
  }
  return true;
}

export function getItemsForLocation(items: PantryItem[], location: string): PantryItem[] {
  const normalizedLocation = normalizeText(location) || "all";
  if (normalizedLocation === "all") {
    return items;
  }
  return items.filter((item) => normalizeText(item.storageZone) === normalizedLocation);
}

export function filterPantryItems(
  items: PantryItem[],
  filters: {
    search: string;
    globalSearch: string;
    categorySearch: string;
    category: string;
    location: string;
    status: string;
  }
): PantryItem[] {
  const normalizedLocation = normalizeText(filters.location) || "all";
  const normalizedCategory = normalizeText(filters.category) || "all";
  const localSearch = filters.search || "";
  const globalSearch = filters.globalSearch || "";
  const categorySearch = filters.category !== "all" ? filters.categorySearch || "" : "";
  const ignoreLocation = Boolean(normalizeText(globalSearch)) || normalizedLocation === "all";

  return items.filter((item) => {
    if (!ignoreLocation && normalizeText(item.storageZone) !== normalizedLocation) {
      return false;
    }
    if (normalizedCategory !== "all" && normalizeText(item.category) !== normalizedCategory) {
      return false;
    }
    if (!matchesItemSearch(item, localSearch)) {
      return false;
    }
    if (!matchesItemSearch(item, globalSearch)) {
      return false;
    }
    if (!matchesItemSearch(item, categorySearch)) {
      return false;
    }
    if (!matchesItemStatus(item, filters.status)) {
      return false;
    }
    return true;
  });
}

export function buildPantryStats(items: PantryItem[]): OverviewStats {
  return {
    totalItems: items.length,
    expiredItems: items.filter((item) => item.expiryState === "expired").length,
    expiringSoon: items.filter((item) => item.expiryState === "expiring").length,
    lowStockItems: items.filter((item) => item.isLowStock).length,
    urgentItems: items.filter(
      (item) => item.expiryState === "expired" || item.expiryState === "expiring" || item.isLowStock
    ).length,
    storageZonesUsed: new Set(items.map((item) => item.storageZone)).size
  };
}
