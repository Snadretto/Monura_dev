import type { BaseQuantityUnit, QuantityUnit } from "@/lib/quantities";

export type PlanningIngredient = {
  id: string;
  name: string;
  unit: QuantityUnit;
  revision: number;
  pantryStandardItemId: number | null;
  pantryReferenceId: string | null;
  createdAt: string;
  updatedAt: string;
};

export type RecipeIngredient = {
  id: string;
  ingredientId: string;
  ingredientName: string;
  quantity: string | null;
  unit: QuantityUnit | null;
  note: string;
};

export type Recipe = {
  id: string;
  title: string;
  baseServings: string;
  instructions: string;
  sourceUrl: string | null;
  archived: boolean;
  revision: number;
  ingredients: RecipeIngredient[];
  createdAt: string;
  updatedAt: string;
};

export type RecipeSnapshot = Readonly<{
  schemaVersion: 1;
  recipeId: string;
  recipeRevision: number;
  title: string;
  baseServings: string;
  instructions: string;
  sourceUrl: string | null;
  ingredients: readonly Readonly<RecipeIngredient>[];
}>;

export type PlannedMeal = {
  id: string;
  scheduledOn: string;
  targetServings: string;
  revision: number;
  recipeSnapshot: RecipeSnapshot;
  createdAt: string;
  updatedAt: string;
};

export type ProcurementRun = {
  id: string;
  startOn: string;
  endOn: string;
  shoppingListId: number | null;
  status: "active" | "closed" | "cancelled";
  revision: number;
  createdAt: string;
  updatedAt: string;
};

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

export type HouseholdSummary = { id: string; name: string };

export type HouseholdSessionPayload = SessionPayload & {
  households: HouseholdSummary[];
  activeHousehold: HouseholdSummary | null;
  contextRevision: string;
  csrfToken: string;
  isInstanceAdmin: boolean;
};

export type ExpiryState = "none" | "expired" | "expiring" | "fresh";
export type ZoneAcceptanceMode = "standardized_only" | "universal" | "freeform_only";

export type PantryStandardItem = {
  id: number;
  referenceId: string;
  name: string;
  category: string;
  unit: string;
  createdAt: string;
  updatedAt: string;
};

export type StockReviewIssue = "unmapped" | "missing_reference" | "incompatible_unit" | "invalid_stock_quantity" | "invalid_best_before" | "expiry_review" | "unassigned";
export type PantryStockPositionInput = Readonly<{ id: number; standardItemId: number | null; name: string; storageZone: string; quantity: string; unit: string; bestBefore: string | null }>;
export type PantryStockPosition = PantryStockPositionInput & { issues: StockReviewIssue[]; baseQuantity: { numerator: string; denominator: string } | null };
export type IngredientStock = {
  ingredient: PlanningIngredient;
  baseUnit: "g" | "ml" | "pcs";
  eligibleQuantity: string | null;
  exactEligibleQuantity: { numerator: string; denominator: string } | null;
  issues: StockReviewIssue[];
  positions: PantryStockPosition[];
};
export type PlanningStockSnapshot = {
  schemaVersion: 1;
  readAt: string;
  scheduledOn: string;
  contextRevision: string;
  catalog: readonly PantryStandardItem[];
  ingredients: IngredientStock[];
  unassignedItems: PantryStockPosition[];
};

export type PlanningDemandQuantity = {
  exact: { numerator: string; denominator: string };
  display: string;
};

// These are calculation inputs, not authorization tokens. The server integration
// must supply a fresh, authorized read and validate any preview-bound decisions.
export type PlanningDemandStock = Readonly<{
  readAt: string;
  catalog: readonly Readonly<PantryStandardItem>[];
  positions: readonly PantryStockPositionInput[];
}>;
export type PlanningExpiryApproval = Readonly<{
  positionId: number;
  standardItemId: number;
  referenceId: string;
  quantity: string;
  unit: string;
  bestBefore: string;
  scheduledOn: string;
}>;
export type PlanningDemandReview = {
  id: string;
  code: StockReviewIssue | "unquantified" | "stock_unavailable";
  ingredientId: string | null;
  mealId: string | null;
  recipeLineId: string | null;
  positionId: number | null;
  scheduledOn: string | null;
  expiryApproved?: boolean;
};
export type PlanningDemandSource = {
  mealId: string;
  mealRevision: number;
  scheduledOn: string;
  recipeId: string;
  recipeRevision: number;
  recipeTitle: string;
  recipeLineId: string;
  ingredientName: string;
  note: string;
  baseServings: string;
  targetServings: string;
  demand: PlanningDemandQuantity | null;
  allocatedStock: PlanningDemandQuantity | null;
  shortage: PlanningDemandQuantity | null;
  allocations: { positionId: number; quantity: PlanningDemandQuantity; expiryApproved: boolean }[];
};
export type PlanningDemandIngredient = {
  ingredientId: string;
  ingredientName: string;
  baseUnit: BaseQuantityUnit;
  totalDemand: PlanningDemandQuantity | null;
  // Valid, compatible stock only. Invalid legacy rows remain explicit reviews.
  readStock: PlanningDemandQuantity | null;
  eligibleStock: PlanningDemandQuantity | null;
  allocatedStock: PlanningDemandQuantity | null;
  remainingStock: PlanningDemandQuantity | null;
  remainingEligibleStock: PlanningDemandQuantity | null;
  shortage: PlanningDemandQuantity | null;
  purchase: PlanningDemandQuantity | null;
  roundingExtra: PlanningDemandQuantity | null;
  sources: PlanningDemandSource[];
  positions: {
    position: PantryStockPositionInput;
    readQuantity: PlanningDemandQuantity | null;
    eligibleQuantity: PlanningDemandQuantity | null;
    allocatedQuantity: PlanningDemandQuantity | null;
    remainingQuantity: PlanningDemandQuantity | null;
  }[];
  reviewIds: string[];
};
export type PlanningDemandResult = {
  schemaVersion: 1;
  run: Pick<ProcurementRun, "id" | "revision" | "startOn" | "endOn">;
  stockReadAt: string | null;
  stockUnavailable: boolean;
  ingredients: PlanningDemandIngredient[];
  reviews: PlanningDemandReview[];
};

export type ProcurementExpiryDecision = { item_id: number; scheduled_on: string; expected_item_fingerprint: string; include: boolean };
export type ProcurementPurchaseDecision = { shopping_item_id: number; decision: "recorded_in_pantry" | "purchased_not_stocked"; quantity?: string; accept_surplus?: boolean };
export type ProcurementDecisions = { expiryDecisions: ProcurementExpiryDecision[]; purchaseDecisions: ProcurementPurchaseDecision[] };
export type ProcurementPurchase = { itemId: number; generationId: string; ingredientId: string; name: string; quantity: string; unit: BaseQuantityUnit; provenance: PlanningDemandSource[] };
export type ProcurementPreviewResult = {
  demand: PlanningDemandResult;
  changes: { kind: "create" | "update" | "remove" | "keep"; itemId: number | null; ingredientId: string;
    name: string; previousQuantity: string | null; quantity: string | null; unit: BaseQuantityUnit }[];
  lines: { ingredientId: string; name: string; unit: BaseQuantityUnit; shortage: PlanningDemandQuantity | null;
    purchased: PlanningDemandQuantity; surplus: PlanningDemandQuantity | null; openNeed: PlanningDemandQuantity | null;
    purchase: string | null; roundingExtra: PlanningDemandQuantity | null }[];
  purchases: ProcurementPurchase[];
  expiryOptions: { itemId: number; scheduledOn: string; fingerprint: string; storageZone: string; quantity: string; unit: string; bestBefore: string; ingredientName: string }[];
  reviews: { id: string; code: PlanningDemandReview["code"] | "checked_purchase_review" | "purchase_surplus"; detail: string; blocking: boolean }[];
  requiredAcknowledgements: string[];
  blocked: boolean;
};
export type ProcurementPreview = {
  id: string; runId: string; runRevision: number; contextRevision: string; contractVersion: 1;
  shoppingList: { id: number; name: string };
  createdAt: string; expiresAt: string; decisions: ProcurementDecisions; result: ProcurementPreviewResult;
};
export type ProcurementConfirmation = {
  previewId: string; runId: string; runRevision: number; shoppingListId: number; confirmedAt: string;
  stockReadAt: string; stockFingerprint: string; inputFingerprint: string;
  createdItemIds: number[]; updatedItemIds: number[]; removedItemIds: number[];
  result: ProcurementPreviewResult; decisions: ProcurementDecisions;
};

export type PantryItem = {
  id: number;
  name: string;
  category: string;
  standardItemId: number | null;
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
  acceptanceMode: ZoneAcceptanceMode;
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
  source?: "manual" | "recipe_run";
  runId?: string | null;
  ingredientId?: string | null;
  structuredQuantity?: string | null;
  provenance?: PlanningDemandSource[];
  purchaseGenerationId?: string | null;
  runStatus?: ProcurementRun["status"] | null;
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

export type BudgetCategoryKind = "income" | "expense" | "saving" | "liability";
export type BudgetCategoryFrequency = "monthly" | "quarterly" | "semiannual" | "yearly";
export type BudgetFrequency = "monthly" | "yearly" | "semiannual" | "quarterly" | "one_time";
export type BudgetTransactionStatus = "planned" | "paid" | "cancelled";
export type BudgetTransactionSource = "manual" | "recurring" | "receipt_ocr" | "import";
export type BudgetScenario = "current" | "target";
export type BudgetAccountEntryType = "credit" | "debit";

export type BudgetPeriod = {
  month: string;
  startDate: string;
  endDate: string;
};

export type BudgetCategory = {
  id: number;
  name: string;
  parentId: number | null;
  kind: BudgetCategoryKind;
  budgetAmountRappen: number;
  budgetFrequency: BudgetCategoryFrequency;
  monthlyBudgetRappen: number;
  yearlyBudgetRappen: number;
  active: boolean;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
};

export type BudgetItem = {
  id: number;
  name: string;
  categoryId: number;
  categoryName: string;
  categoryKind: BudgetCategoryKind;
  accountId: number | null;
  accountEntryType: BudgetAccountEntryType | null;
  amountRappen: number;
  frequency: BudgetFrequency;
  dueDay: number | null;
  dueMonth: number | null;
  startDate: string;
  endDate: string | null;
  paymentMethod: string;
  autoBook: boolean;
  isActive: boolean;
  notes: string;
  createdAt: string;
  updatedAt: string;
};

export type BudgetTransaction = {
  id: number;
  occurredOn: string;
  amountRappen: number;
  categoryId: number;
  categoryName: string;
  categoryKind: BudgetCategoryKind;
  accountId: number | null;
  accountEntryType: BudgetAccountEntryType | null;
  budgetItemId: number | null;
  merchant: string;
  paymentMethod: string;
  source: BudgetTransactionSource;
  description: string;
  notes: string;
  status: BudgetTransactionStatus;
  isBudgetRelevant: boolean;
  isTaxRelevant: boolean;
  receiptId: number | null;
  createdAt: string;
  updatedAt: string;
};

export type BudgetGoal = {
  id: number;
  name: string;
  targetRappen: number;
  initialRappen: number;
  currentRappen: number;
  targetDate: string | null;
  priority: number;
  fundingSource: string;
  status: "active" | "paused" | "completed";
  notes: string;
  createdAt: string;
  updatedAt: string;
};

export type BudgetAccount = {
  id: number;
  name: string;
  initialRappen: number;
  currentRappen: number;
  plannedTransferRappen: number;
  notes: string;
  createdAt: string;
  updatedAt: string;
};

export type BudgetCreditor = {
  id: number;
  name: string;
  creditorName: string;
  originalRappen: number;
  openRappen: number;
  monthlyPaymentRappen: number | null;
  isBudgeted: boolean;
  startDate: string | null;
  status: "open" | "partial" | "settled";
  notes: string;
  createdAt: string;
  updatedAt: string;
};

export type BudgetReceiptLineItem = {
  id: number;
  receiptId: number;
  rawText: string;
  name: string;
  quantity: number | null;
  unitPriceRappen: number | null;
  totalPriceRappen: number | null;
  suggestedCategoryId: number | null;
  confirmedCategoryId: number | null;
  confidence: number;
  isFood: boolean;
  isHousehold: boolean;
  isHealth: boolean;
  notes: string;
};

export type BudgetReceipt = {
  id: number;
  merchant: string;
  receiptDate: string | null;
  totalRappen: number | null;
  paymentMethod: string;
  rawText: string;
  fileName: string;
  ocrConfidence: number;
  status: "uploaded" | "parsed" | "confirmed";
  transactionId: number | null;
  createdAt: string;
  lines: BudgetReceiptLineItem[];
};

export type BudgetCategorySummary = {
  categoryId: number;
  categoryName: string;
  budgetRappen: number;
  monthlyBudgetRappen: number;
  plannedRappen: number;
  actualRappen: number;
  remainingRappen: number;
  progressPercent: number;
  tone: "green" | "yellow" | "red" | "neutral";
  subcategories: BudgetCategorySummary[];
};

export type BudgetDashboard = {
  month: string;
  periodStart: string;
  periodEnd: string;
  scenario: BudgetScenario;
  currency: "CHF";
  safeIncomeRappen: number;
  plannedBudgetRappen: number;
  fixedPlannedRappen: number;
  spentRappen: number;
  budgetRemainingRappen: number;
  unallocatedRappen: number;
  budgetProgressPercent: number;
  plannedRevenueRappen: number;
  actualRevenueRappen: number;
  actualBalanceRappen: number;
  categories: BudgetCategorySummary[];
  goals: BudgetGoal[];
  accounts: BudgetAccount[];
  creditors: BudgetCreditor[];
  recentTransactions: BudgetTransaction[];
};

export type BudgetYearMonthSummary = {
  month: string;
  periodStart: string;
  periodEnd: string;
  safeIncomeRappen: number;
  plannedRevenueRappen: number;
  actualRevenueRappen: number;
  plannedBudgetRappen: number;
  fixedPlannedRappen: number;
  spentRappen: number;
  budgetRemainingRappen: number;
  unallocatedRappen: number;
  budgetProgressPercent: number;
  actualBalanceRappen: number;
};

export type BudgetYearOverview = {
  year: number;
  startMonth: number;
  endMonth: number;
  scenario: BudgetScenario;
  currency: "CHF";
  periodStart: string;
  periodEnd: string;
  safeIncomeRappen: number;
  plannedRevenueRappen: number;
  actualRevenueRappen: number;
  plannedBudgetRappen: number;
  fixedPlannedRappen: number;
  spentRappen: number;
  budgetRemainingRappen: number;
  unallocatedRappen: number;
  budgetProgressPercent: number;
  actualBalanceRappen: number;
  months: BudgetYearMonthSummary[];
  categories: BudgetCategorySummary[];
};

export type VehicleType =
  | "car"
  | "motorcycle"
  | "bicycle"
  | "motorhome"
  | "expedition_vehicle"
  | "caravan"
  | "trailer";

export type VehicleOwnershipType = "owned" | "leased";

export type VehicleEnergyType =
  | "petrol"
  | "diesel"
  | "electric"
  | "hybrid"
  | "plug_in_hybrid"
  | "lpg"
  | "cng"
  | "hydrogen"
  | "human"
  | "none"
  | "other";

export type Vehicle = {
  id: number;
  name: string;
  vehicleType: VehicleType;
  manufacturer: string;
  model: string;
  variant: string;
  modelYear: number | null;
  vin: string;
  registrationNumber: string;
  ownershipType: VehicleOwnershipType;
  acquisitionDate: string | null;
  acquisitionOdometerKm: number | null;
  acquisitionCostRappen: number;
  energyType: VehicleEnergyType;
  notes: string;
  createdAt: string;
  updatedAt: string;
};

export type VehicleMileageMode = "odometer" | "distance";

export type VehicleMileageEntry = {
  id: number;
  vehicleId: number;
  source: "manual" | "energy";
  isInitial?: boolean;
  occurredOn: string;
  entryType: VehicleMileageMode;
  odometerKm: number | null;
  distanceKm: number | null;
  deltaKm: number;
  cumulativeDistanceKm: number;
  notes: string;
  createdAt: string;
  updatedAt: string;
};

export type VehicleMileageSummary = {
  vehicleId: number;
  ownershipStartOn: string | null;
  initialOdometer: {
    source: "manual" | "acquisition" | "lease";
    occurredOn: string | null;
    odometerKm: number | null;
  };
  mode: VehicleMileageMode | null;
  currentOdometerKm: number | null;
  trackedDistanceKm: number;
  latestEntryOn: string | null;
  entries: VehicleMileageEntry[];
};

export type VehicleMileageAnalysis = {
  vehicleId: number;
  ownershipStartOn: string | null;
  emptyReason: "before_ownership" | "no_period" | null;
  from: string | null;
  to: string | null;
  distanceKm: number;
  entryCount: number;
  recordedDays: number;
  calendarDays: number;
  averageKmPerDay: number | null;
  averageKmPerMonth: number | null;
  daily: Array<{ date: string; distanceKm: number }>;
};

export type VehicleEnergyEntryType =
  | "petrol"
  | "diesel"
  | "electric"
  | "lpg"
  | "cng"
  | "hydrogen"
  | "other";

export type VehicleEnergyUnit = "l" | "kwh" | "kg";
export type VehicleEnergyEntryKind = "single" | "periodic";

export type VehicleEnergyEntry = {
  id: number;
  vehicleId: number;
  entryKind: VehicleEnergyEntryKind;
  periodStart: string | null;
  periodEnd: string | null;
  occurredOn: string;
  odometerKm: number | null;
  energyType: VehicleEnergyEntryType;
  quantity: number | null;
  unit: VehicleEnergyUnit;
  totalCostRappen: number | null;
  unitPriceRappen: number | null;
  isFull: boolean;
  consumptionPer100Km: number | null;
  notes: string;
  createdAt: string;
  updatedAt: string;
};

export type VehicleEnergySummary = {
  vehicleId: number;
  hasPeriodicElectricity: boolean;
  unknownCostCount?: number;
  totalCostRappen: number;
  latestConsumptionPer100Km: number | null;
  entries: VehicleEnergyEntry[];
};

export type VehicleEventType = "service" | "repair" | "cleaning" | "modification" | "insurance";
export type VehicleModificationStatus = "active" | "replaced" | "reverted";
export type VehicleCleaningScope = "interior" | "exterior" | "both";

export type VehicleEventItem = {
  id: number;
  description: string;
  costRappen: number;
};

export type VehicleEvent = {
  id: number;
  vehicleId: number;
  eventType: VehicleEventType;
  occurredOn: string;
  odometerKm: number | null;
  provider: string;
  description: string;
  modificationStatus: VehicleModificationStatus | null;
  cleaningScope: VehicleCleaningScope | null;
  totalCostRappen: number;
  documentId: number | null;
  documentTitle: string | null;
  nextDueOn: string | null;
  nextDueOdometerKm: number | null;
  serviceDue: boolean;
  items: VehicleEventItem[];
  createdAt: string;
  updatedAt: string;
};

export type VehicleEventSummary = {
  vehicleId: number;
  totalCostRappen: number;
  latestService: VehicleEvent | null;
  serviceReminderDue: boolean;
  entries: VehicleEvent[];
};

export type VehicleTechnicalAttribute = {
  id: number;
  name: string;
  value: string;
  unit: string;
};

export type VehicleTechnicalProfile = {
  vehicleId: number;
  typeApprovalNumber: string;
  powerKw: number | null;
  displacementCc: number | null;
  curbWeightKg: number | null;
  grossWeightKg: number | null;
  payloadKg: number | null;
  towingCapacityKg: number | null;
  seats: number | null;
  notes: string;
  attributes: VehicleTechnicalAttribute[];
  createdAt: string | null;
  updatedAt: string | null;
};

export type VehicleOcrDraftStatus = "draft" | "confirmed";
export type VehicleOcrTargetEventType = "service" | "repair" | "cleaning";

export type VehicleOcrDraftItem = {
  id: number;
  rawText: string;
  description: string;
  costRappen: number;
  confidence: number;
};

export type VehicleOcrDraft = {
  id: number;
  vehicleId: number;
  documentId: number;
  documentTitle: string;
  targetEventType: VehicleOcrTargetEventType;
  rawText: string;
  provider: string;
  occurredOn: string | null;
  odometerKm: number | null;
  description: string;
  totalCostRappen: number;
  confidence: number;
  status: VehicleOcrDraftStatus;
  confirmedEventId: number | null;
  items: VehicleOcrDraftItem[];
  createdAt: string;
  updatedAt: string;
};

export type VehicleOcrSummary = {
  vehicleId: number;
  adapterConfigured: boolean;
  drafts: VehicleOcrDraft[];
};

export type VehicleCostSummary = {
  vehicleId: number;
  acquisitionCostRappen: number;
  energyCostRappen: number;
  eventCostRappen: number;
  tireCostRappen: number;
  vignetteCostRappen: number;
  leaseCostRappen: number;
  totalCostRappen: number;
  unknownEnergyCostCount?: number;
  trackedDistanceKm: number;
  costPerKmRappen: number | null;
};

export type VehicleFleetEntrySummary = {
  vehicleId: number;
  name: string;
  totalCostRappen: number;
  unknownEnergyCostCount?: number;
  trackedDistanceKm: number;
  costPerKmRappen: number | null;
  serviceDue: boolean;
  tireWarningCount: number;
  vignetteReminderCount: number;
  leaseWarning: boolean;
  attentionCount: number;
};

export type VehicleFleetSummary = {
  vehicleCount: number;
  totalCostRappen: number;
  unknownEnergyCostCount?: number;
  totalTrackedDistanceKm: number;
  costPerKmRappen: number | null;
  serviceDueCount: number;
  tireWarningCount: number;
  vignetteReminderCount: number;
  leaseWarningCount: number;
  attentionCount: number;
  entries: VehicleFleetEntrySummary[];
};

export type VehicleLeasePaymentInterval = "monthly" | "quarterly" | "yearly";
export type VehicleLeaseDistanceLimitType = "total" | "annual";

export type VehicleLeaseSummary = {
  id: number;
  vehicleId: number;
  contractStart: string;
  contractEnd: string;
  rateRappen: number;
  paymentInterval: VehicleLeasePaymentInterval;
  distanceLimitType: VehicleLeaseDistanceLimitType;
  distanceLimitKm: number;
  startOdometerKm: number;
  documentId: number | null;
  documentTitle: string | null;
  notes: string;
  currentOdometerKm: number | null;
  distanceDrivenKm: number;
  includedDistanceKm: number;
  remainingDistanceKm: number;
  remainingContractMonths: number;
  availableDistancePerMonthKm: number;
  projectedTotalDistanceKm: number;
  projectedExcessDistanceKm: number;
  accruedCostRappen: number;
  totalContractCostRappen: number;
  paymentCount: number;
  totalPaymentCount: number;
  warning: boolean;
  createdAt: string;
  updatedAt: string;
};

export type VehicleTireType = "summer" | "winter" | "all_season" | "offroad";

export type VehicleTireMount = {
  id: number;
  mountedOn: string;
  mountedOdometerKm: number;
  removedOn: string | null;
  removedOdometerKm: number | null;
  distanceKm: number;
};

export type VehicleTireSet = {
  id: number;
  vehicleId: number;
  name: string;
  tireType: VehicleTireType;
  manufacturer: string;
  model: string;
  dimension: string;
  manufacturedOn: string | null;
  expectedDistanceKm: number | null;
  purchaseCostRappen: number;
  storageLocation: string;
  notes: string;
  isMounted: boolean;
  mountedDistanceKm: number;
  ageMonths: number | null;
  distanceWarning: boolean;
  ageWarning: boolean;
  createdAt: string;
  updatedAt: string;
  mounts: VehicleTireMount[];
};

export type VehicleTireSummary = {
  vehicleId: number;
  totalCostRappen: number;
  sets: VehicleTireSet[];
};

export type VehicleDocumentType =
  | "registration"
  | "insurance"
  | "invoice"
  | "receipt"
  | "contract"
  | "vignette"
  | "service"
  | "other";

export type VehicleDocument = {
  id: number;
  vehicleId: number;
  documentType: VehicleDocumentType;
  title: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  sha256: string;
  notes: string;
  createdAt: string;
  updatedAt: string;
};

export type VehicleVignetteStatus = "upcoming" | "valid" | "expired";

export type VehicleVignette = {
  id: number;
  vehicleId: number;
  country: string;
  region: string;
  vignetteType: string;
  registrationReference: string;
  validFrom: string;
  validUntil: string | null;
  costRappen: number;
  remindOn: string | null;
  reminderDue: boolean;
  status: VehicleVignetteStatus;
  documentId: number | null;
  documentTitle: string | null;
  notes: string;
  createdAt: string;
  updatedAt: string;
};

export type VehicleDocumentsSummary = {
  vehicleId: number;
  documents: VehicleDocument[];
  vignetteCostRappen: number;
  vignettes: VehicleVignette[];
};
