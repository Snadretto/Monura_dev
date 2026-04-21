export type UserProfile = {
  username: string;
  displayName: string;
  email: string;
};

export type SessionPayload = {
  authenticated: true;
  user: UserProfile;
  logoutUrl: string;
};

export type ExpiryState = "none" | "expired" | "expiring" | "fresh";

export type PantryItem = {
  id: number;
  name: string;
  category: string;
  storageZone: string;
  quantity: number;
  unit: string;
  minimumQuantity: number;
  bestBefore: string | null;
  notes: string;
  createdAt: string;
  updatedAt: string;
  expiryState: ExpiryState;
  daysUntilExpiry: number | null;
  isLowStock: boolean;
  isTrackedCategory: boolean;
};

export type Zone = {
  id: number;
  name: string;
  floor: string;
  room: string;
  details: string;
  createdAt: string;
  updatedAt: string;
};

export type ShoppingListItem = {
  id: number;
  shoppingListId: number;
  name: string;
  amount: string;
  unit: string;
  details: string;
  notes: string;
  isChecked: boolean;
  createdAt: string;
  updatedAt: string;
};

export type ShoppingList = {
  id: number;
  name: string;
  notes: string;
  createdAt: string;
  updatedAt: string;
  totalItems: number;
  checkedItems: number;
  pendingItems: number;
  items: ShoppingListItem[];
};

export type OverviewStats = {
  totalItems: number;
  expiredItems: number;
  expiringSoon: number;
  lowStockItems: number;
  urgentItems: number;
  storageZonesUsed: number;
};

export type OverviewAlert = {
  tone: "danger" | "warning" | "calm";
  title: string;
  detail: string;
};

export type OverviewPayload = {
  stats: OverviewStats;
  categories: string[];
  storageZones: string[];
  alerts: OverviewAlert[];
};

export type AuthConfigPayload = {
  enabled: boolean;
  authenticated: boolean;
  keycloakUrl: string;
  realm: string;
  clientId: string;
  redirectUri: string;
  realmUrl: string;
  loginUrl: string;
  logoutUrl: string;
  appUrl: string;
  user: UserProfile | null;
};
