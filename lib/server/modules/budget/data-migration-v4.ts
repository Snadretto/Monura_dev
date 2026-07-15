import type {
  DatabaseExecutor,
  DatabaseRow
} from "@/lib/server/db";
import { canonicalMigrationPayload } from "@/lib/server/module-migration";
import type { BudgetCategoryFrequency } from "@/lib/types";

type LegacyRecommendedCategory = {
  name: string;
  legacyCurrentMonthlyRappen: number;
  legacyTargetMonthlyRappen: number;
  children: readonly string[];
};

type CategoryPlanValues = {
  budgetAmountRappen: number;
  budgetFrequency: BudgetCategoryFrequency;
  monthlyBudgetRappen: number;
  yearlyBudgetRappen: number;
};

const LEGACY_RECOMMENDED_CATEGORIES: readonly LegacyRecommendedCategory[] = [
  {
    name: "Income",
    legacyCurrentMonthlyRappen: 720_000,
    legacyTargetMonthlyRappen: 720_000,
    children: ["Base monthly salary", "On-call duty", "Weekend and night work", "13th salary", "Fire service compensation"]
  },
  {
    name: "Housing",
    legacyCurrentMonthlyRappen: 255_940,
    legacyTargetMonthlyRappen: 255_940,
    children: ["Rent incl. service charges", "Electricity", "Internet", "TV", "Serafe", "Parking space"]
  },
  {
    name: "Insurance & Pension",
    legacyCurrentMonthlyRappen: 137_340,
    legacyTargetMonthlyRappen: 147_825,
    children: ["KVG basic insurance", "Supplementary health insurance", "Health deductible costs", "Household contents insurance", "Legal protection insurance", "Car insurance", "Motorcycle insurance", "Pillar 3a", "Pillar 3b"]
  },
  {
    name: "Mobility",
    legacyCurrentMonthlyRappen: 71_140,
    legacyTargetMonthlyRappen: 71_140,
    children: ["Car leasing", "Fuel", "Car servicing", "Motorcycle servicing", "Tyres", "Motorway vignette", "Road tax - car", "Road tax - motorcycle", "Half Fare Travelcard", "External parking fees", "Car wash / care"]
  },
  {
    name: "Communication & Subscriptions",
    legacyCurrentMonthlyRappen: 19_820,
    legacyTargetMonthlyRappen: 15_150,
    children: ["Mobile phone plan", "Streaming subscriptions", "Microsoft 365 Family", "Gym", "Club memberships", "Bank and credit card fees"]
  },
  {
    name: "Groceries & Household",
    legacyCurrentMonthlyRappen: 59_300,
    legacyTargetMonthlyRappen: 59_300,
    children: ["Supermarket", "SodaStream gas", "Drugstore", "Cleaning supplies / household", "Vegetables & fruit", "Drinks"]
  },
  {
    name: "Dining Out & Leisure",
    legacyCurrentMonthlyRappen: 25_000,
    legacyTargetMonthlyRappen: 25_000,
    children: ["Canteen", "Lunch out", "General leisure"]
  },
  {
    name: "Personal & Health",
    legacyCurrentMonthlyRappen: 23_000,
    legacyTargetMonthlyRappen: 23_000,
    children: ["Clothing / shoes", "Hairdresser", "Medicine", "Donations"]
  },
  {
    name: "Taxes",
    legacyCurrentMonthlyRappen: 100_000,
    legacyTargetMonthlyRappen: 100_000,
    children: ["Tax provision"]
  },
  {
    name: "Savings & Reserves",
    legacyCurrentMonthlyRappen: 25_000,
    legacyTargetMonthlyRappen: 25_000,
    children: ["Emergency fund"]
  },
  {
    name: "Annual Goals",
    legacyCurrentMonthlyRappen: 0,
    legacyTargetMonthlyRappen: 0,
    children: ["Vacation", "Gifts", "Dentist / glasses / additional costs"]
  },
  {
    name: "Creditors",
    legacyCurrentMonthlyRappen: 0,
    legacyTargetMonthlyRappen: 0,
    children: ["Family loan"]
  }
] as const;

const BUDGET_DATA_MIGRATION_V4_PROGRAM = {
  format: "monura/budget-data-migration/v4",
  operationOrder: [
    "adopt-legacy-seed-without-deletion",
    "budget-rules-v2",
    "budget-period-labels-v2",
    "recommended-category-defaults-v2",
    "budget-category-rollups-v1",
    "reserve-account-directions-v1"
  ],
  markers: {
    legacySeed: { key: "seed_version", version: 1 },
    legacySeedAdoption: { key: "budget_reset_version", version: 1 },
    budgetRules: { key: "budget_rules_version", version: 2 },
    periodLabels: { key: "budget_period_label_version", version: 2 },
    recommendedDefaults: { key: "budget_recommended_category_defaults_version", version: 2 },
    categoryRollups: { key: "budget_category_rollups_version", version: 1 },
    reserveAccountDirections: { key: "budget_reserve_account_direction_version", version: 1 }
  },
  algorithms: {
    timestamp: "utc-iso-8601-seconds",
    periodShiftMonths: 1,
    categoryFrequencies: ["monthly", "quarterly", "semiannual", "yearly"],
    rollupScenarios: ["current", "target"],
    yearlyMonthlyDivisor: 12
  },
  legacyRecommendedCategories: LEGACY_RECOMMENDED_CATEGORIES,
  sql: {
    readSetting: "SELECT value FROM budget_settings WHERE key = $1",
    writeSetting: `INSERT INTO budget_settings (key, value, created_at, updated_at)
      VALUES ($1, $2, $3, $3)
      ON CONFLICT (key) DO UPDATE SET value = $2, updated_at = $3`,
    enableAutoBook: `UPDATE budget_items
      SET auto_book = TRUE
      WHERE category_id IN (
        SELECT id FROM budget_categories WHERE kind <> 'income'
      )`,
    selectPeriods: "SELECT id, month_key FROM budget_periods ORDER BY month_key DESC",
    updatePeriod: "UPDATE budget_periods SET month_key = $1 WHERE id = $2",
    selectRecommendedRoot: `SELECT id
      FROM budget_categories
      WHERE parent_id IS NULL AND LOWER(name) = LOWER($1)
      ORDER BY id ASC
      LIMIT 1`,
    selectChildNames: "SELECT name FROM budget_categories WHERE parent_id = $1",
    resetRecommendedCategory: `UPDATE budget_categories
      SET monthly_budget_rappen = 0, updated_at = $1
      WHERE id = $2 AND monthly_budget_rappen = $3`,
    resetRecommendedPlan: `UPDATE budget_category_plans
      SET monthly_budget_rappen = 0, updated_at = $1
      WHERE category_id = $2 AND scenario = $3 AND monthly_budget_rappen = $4`,
    selectRollupRoots: `SELECT DISTINCT root.id
      FROM budget_categories root
      JOIN budget_categories child ON child.parent_id = root.id
      WHERE root.parent_id IS NULL
      ORDER BY root.id ASC`,
    lockCategory: "SELECT id FROM budget_categories WHERE id = $1 FOR UPDATE",
    selectRollupChildren: `SELECT
        c.id,
        c.budget_amount_rappen,
        c.budget_frequency,
        c.monthly_budget_rappen,
        c.yearly_budget_rappen,
        p.scenario,
        p.budget_amount_rappen AS plan_budget_amount_rappen,
        p.budget_frequency AS plan_budget_frequency,
        p.monthly_budget_rappen AS plan_monthly_rappen,
        p.yearly_budget_rappen AS plan_yearly_rappen
      FROM budget_categories c
      LEFT JOIN budget_category_plans p ON p.category_id = c.id
      WHERE c.parent_id = $1`,
    updateRollupCategory: `UPDATE budget_categories
      SET budget_amount_rappen = $1,
          budget_frequency = 'monthly',
          monthly_budget_rappen = $1,
          yearly_budget_rappen = 0,
          updated_at = $2
      WHERE id = $3`,
    writeRollupPlan: `INSERT INTO budget_category_plans
        (category_id, scenario, budget_amount_rappen, budget_frequency, monthly_budget_rappen, yearly_budget_rappen, created_at, updated_at)
      VALUES ($1, $2, $3, 'monthly', $3, 0, $4, $4)
      ON CONFLICT (category_id, scenario)
      DO UPDATE SET
        budget_amount_rappen = $3,
        budget_frequency = 'monthly',
        monthly_budget_rappen = $3,
        yearly_budget_rappen = 0,
        updated_at = $4`,
    creditSavingItems: `UPDATE budget_items
      SET account_entry_type = 'credit'
      WHERE account_id IS NOT NULL
        AND category_id IN (SELECT id FROM budget_categories WHERE kind = 'saving')`,
    creditSavingTransactions: `UPDATE budget_transactions
      SET account_entry_type = 'credit'
      WHERE account_id IS NOT NULL
        AND category_id IN (SELECT id FROM budget_categories WHERE kind = 'saving')`
  }
} as const;

export const BUDGET_DATA_MIGRATION_V4_PAYLOAD = canonicalMigrationPayload(
  BUDGET_DATA_MIGRATION_V4_PROGRAM
);

function timestamp(): string {
  return new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
}

function asNumber(value: unknown): number {
  return typeof value === "number" ? value : Number(value);
}

function shiftMonth(month: string, offset: number): string {
  const [year, monthPart] = month.split("-").map(Number);
  const shifted = new Date(year!, monthPart! - 1 + offset, 1);
  return `${shifted.getFullYear()}-${String(shifted.getMonth() + 1).padStart(2, "0")}`;
}

function categoryFrequencyMonths(frequency: BudgetCategoryFrequency): number {
  if (frequency === "quarterly") return 3;
  if (frequency === "semiannual") return 6;
  if (frequency === "yearly") return 12;
  return 1;
}

function rowToCategoryPlan(row: DatabaseRow): CategoryPlanValues {
  const allowedFrequencies = BUDGET_DATA_MIGRATION_V4_PROGRAM.algorithms.categoryFrequencies;
  const budgetFrequency = allowedFrequencies.includes(
    String(row.budget_frequency) as BudgetCategoryFrequency
  )
    ? (String(row.budget_frequency) as BudgetCategoryFrequency)
    : "monthly";
  const monthlyBudgetRappen = asNumber(row.monthly_budget_rappen);
  const yearlyBudgetRappen = asNumber(row.yearly_budget_rappen);
  const storedBudgetAmountRappen = asNumber(row.budget_amount_rappen ?? 0);
  const budgetAmountRappen =
    storedBudgetAmountRappen > 0 || (monthlyBudgetRappen === 0 && yearlyBudgetRappen === 0)
      ? storedBudgetAmountRappen
      : (monthlyBudgetRappen +
          Math.round(
            yearlyBudgetRappen /
              BUDGET_DATA_MIGRATION_V4_PROGRAM.algorithms.yearlyMonthlyDivisor
          )) * categoryFrequencyMonths(budgetFrequency);

  return {
    budgetAmountRappen,
    budgetFrequency,
    monthlyBudgetRappen,
    yearlyBudgetRappen
  };
}

async function markerAtLeast(
  database: DatabaseExecutor,
  marker: { readonly key: string; readonly version: number }
): Promise<boolean> {
  const result = await database.query<{ value: string }>(
    BUDGET_DATA_MIGRATION_V4_PROGRAM.sql.readSetting,
    [marker.key]
  );
  return Boolean(result.rows[0] && Number(result.rows[0].value) >= marker.version);
}

async function markerExists(
  database: DatabaseExecutor,
  marker: { readonly key: string }
): Promise<boolean> {
  const result = await database.query(
    BUDGET_DATA_MIGRATION_V4_PROGRAM.sql.readSetting,
    [marker.key]
  );
  return Boolean(result.rows[0]);
}

async function writeMarker(
  database: DatabaseExecutor,
  marker: { readonly key: string; readonly version: number },
  now: string
): Promise<void> {
  await database.query(BUDGET_DATA_MIGRATION_V4_PROGRAM.sql.writeSetting, [
    marker.key,
    String(marker.version),
    now
  ]);
}

async function adoptLegacyBudgetSeedWithoutDeletion(database: DatabaseExecutor): Promise<void> {
  const markers = BUDGET_DATA_MIGRATION_V4_PROGRAM.markers;
  if (await markerAtLeast(database, markers.legacySeedAdoption)) return;
  if (!(await markerExists(database, markers.legacySeed))) return;

  await writeMarker(database, markers.legacySeedAdoption, timestamp());
}

async function migrateBudgetRulesV2(database: DatabaseExecutor): Promise<void> {
  const marker = BUDGET_DATA_MIGRATION_V4_PROGRAM.markers.budgetRules;
  if (await markerAtLeast(database, marker)) return;

  await database.query(BUDGET_DATA_MIGRATION_V4_PROGRAM.sql.enableAutoBook);
  await writeMarker(database, marker, timestamp());
}

async function migrateBudgetPeriodLabelsV2(database: DatabaseExecutor): Promise<void> {
  const marker = BUDGET_DATA_MIGRATION_V4_PROGRAM.markers.periodLabels;
  if (await markerAtLeast(database, marker)) return;

  const periods = await database.query<{ id: number; month_key: string }>(
    BUDGET_DATA_MIGRATION_V4_PROGRAM.sql.selectPeriods
  );
  for (const period of periods.rows) {
    await database.query(BUDGET_DATA_MIGRATION_V4_PROGRAM.sql.updatePeriod, [
      shiftMonth(
        String(period.month_key),
        BUDGET_DATA_MIGRATION_V4_PROGRAM.algorithms.periodShiftMonths
      ),
      asNumber(period.id)
    ]);
  }

  await writeMarker(database, marker, timestamp());
}

async function migrateRecommendedCategoryDefaultsV2(
  database: DatabaseExecutor
): Promise<void> {
  const program = BUDGET_DATA_MIGRATION_V4_PROGRAM;
  const marker = program.markers.recommendedDefaults;
  if (await markerAtLeast(database, marker)) return;

  const now = timestamp();
  for (const definition of program.legacyRecommendedCategories) {
    if (
      definition.legacyCurrentMonthlyRappen === 0 &&
      definition.legacyTargetMonthlyRappen === 0
    ) {
      continue;
    }
    const roots = await database.query<{ id: number }>(program.sql.selectRecommendedRoot, [
      definition.name
    ]);
    const root = roots.rows[0];
    if (!root) continue;

    const categoryId = asNumber(root.id);
    const children = await database.query<{ name: string }>(program.sql.selectChildNames, [
      categoryId
    ]);
    const childNames = new Set(children.rows.map((row) => String(row.name).toLowerCase()));
    const hasCompleteImportedHierarchy = definition.children.every((name) =>
      childNames.has(name.toLowerCase())
    );
    if (!hasCompleteImportedHierarchy) continue;

    await database.query(program.sql.resetRecommendedCategory, [
      now,
      categoryId,
      definition.legacyCurrentMonthlyRappen
    ]);
    await database.query(program.sql.resetRecommendedPlan, [
      now,
      categoryId,
      "current",
      definition.legacyCurrentMonthlyRappen
    ]);
    await database.query(program.sql.resetRecommendedPlan, [
      now,
      categoryId,
      "target",
      definition.legacyTargetMonthlyRappen
    ]);
  }

  await writeMarker(database, marker, now);
}

async function synchronizeParentCategoryBudgets(
  database: DatabaseExecutor,
  parentIds: readonly number[],
  now: string
): Promise<void> {
  const program = BUDGET_DATA_MIGRATION_V4_PROGRAM;
  const uniqueParentIds = [...new Set(parentIds)].sort((left, right) => left - right);

  for (const parentId of uniqueParentIds) {
    await database.query(program.sql.lockCategory, [parentId]);
    const result = await database.query<{
      id: number;
      budget_amount_rappen: number;
      budget_frequency: string;
      monthly_budget_rappen: number;
      yearly_budget_rappen: number;
      scenario: string | null;
      plan_budget_amount_rappen: number | null;
      plan_budget_frequency: string | null;
      plan_monthly_rappen: number | null;
      plan_yearly_rappen: number | null;
    }>(program.sql.selectRollupChildren, [parentId]);
    const children = new Map<number, {
      budgetAmountRappen: number;
      budgetFrequency: BudgetCategoryFrequency;
      monthlyBudgetRappen: number;
      yearlyBudgetRappen: number;
      plans: Map<string, CategoryPlanValues>;
    }>();

    for (const row of result.rows) {
      const childId = asNumber(row.id);
      const categoryPlan = rowToCategoryPlan(row);
      const child = children.get(childId) || {
        budgetAmountRappen: categoryPlan.budgetAmountRappen,
        budgetFrequency: categoryPlan.budgetFrequency,
        monthlyBudgetRappen: categoryPlan.monthlyBudgetRappen,
        yearlyBudgetRappen: categoryPlan.yearlyBudgetRappen,
        plans: new Map<string, CategoryPlanValues>()
      };
      if (row.scenario) {
        child.plans.set(String(row.scenario), rowToCategoryPlan({
          budget_amount_rappen: row.plan_budget_amount_rappen,
          budget_frequency: row.plan_budget_frequency,
          monthly_budget_rappen: row.plan_monthly_rappen,
          yearly_budget_rappen: row.plan_yearly_rappen
        }));
      }
      children.set(childId, child);
    }

    const totals: Record<string, { monthlyRappen: number; yearlyRappen: number }> = {};
    for (const scenario of program.algorithms.rollupScenarios) {
      totals[scenario] = { monthlyRappen: 0, yearlyRappen: 0 };
    }
    for (const child of children.values()) {
      for (const scenario of program.algorithms.rollupScenarios) {
        const plan = child.plans.get(scenario) || child;
        totals[scenario]!.monthlyRappen += plan.monthlyBudgetRappen;
        totals[scenario]!.yearlyRappen += plan.yearlyBudgetRappen;
      }
    }

    const current = totals.current!;
    await database.query(program.sql.updateRollupCategory, [
      current.monthlyRappen +
        Math.round(current.yearlyRappen / program.algorithms.yearlyMonthlyDivisor),
      now,
      parentId
    ]);
    for (const scenario of program.algorithms.rollupScenarios) {
      const total = totals[scenario]!;
      await database.query(program.sql.writeRollupPlan, [
        parentId,
        scenario,
        total.monthlyRappen +
          Math.round(total.yearlyRappen / program.algorithms.yearlyMonthlyDivisor),
        now
      ]);
    }
  }
}

async function migrateBudgetCategoryRollupsV1(database: DatabaseExecutor): Promise<void> {
  const program = BUDGET_DATA_MIGRATION_V4_PROGRAM;
  const marker = program.markers.categoryRollups;
  if (await markerAtLeast(database, marker)) return;

  const roots = await database.query<{ id: number }>(program.sql.selectRollupRoots);
  const now = timestamp();
  await synchronizeParentCategoryBudgets(
    database,
    roots.rows.map((row) => asNumber(row.id)),
    now
  );
  await writeMarker(database, marker, now);
}

async function migrateReserveAccountDirectionsV1(database: DatabaseExecutor): Promise<void> {
  const program = BUDGET_DATA_MIGRATION_V4_PROGRAM;
  const marker = program.markers.reserveAccountDirections;
  if (await markerAtLeast(database, marker)) return;

  await database.query(program.sql.creditSavingItems);
  await database.query(program.sql.creditSavingTransactions);
  await writeMarker(database, marker, timestamp());
}

export async function applyBudgetDataMigrationV4(database: DatabaseExecutor): Promise<void> {
  for (const operation of BUDGET_DATA_MIGRATION_V4_PROGRAM.operationOrder) {
    switch (operation) {
      case "adopt-legacy-seed-without-deletion":
        await adoptLegacyBudgetSeedWithoutDeletion(database);
        break;
      case "budget-rules-v2":
        await migrateBudgetRulesV2(database);
        break;
      case "budget-period-labels-v2":
        await migrateBudgetPeriodLabelsV2(database);
        break;
      case "recommended-category-defaults-v2":
        await migrateRecommendedCategoryDefaultsV2(database);
        break;
      case "budget-category-rollups-v1":
        await migrateBudgetCategoryRollupsV1(database);
        break;
      case "reserve-account-directions-v1":
        await migrateReserveAccountDirectionsV1(database);
        break;
    }
  }
}
