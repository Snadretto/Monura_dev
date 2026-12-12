# Data model reference

[#81's physical stock bookings](../planning/stock-booking-contract.md) append Pantry
v5: `pantry_stock_bookings` contains frozen source occurrences and
`pantry_stock_booking_events` contains immutable revisioned receipts. Both use
household-scoped primary keys, forced Pantry RLS and append-only triggers; source
occurrence/revision uniqueness and composite event-to-root references are verified.
Item changes and receipts commit atomically. Existing item/catalog/Planning/Recipes
rows and historical migration checksums remain unchanged. No stock is backfilled.

[#93 runtime acceptance](../planning/recipes-module-acceptance.md) describes fresh owning initialization, explicit legacy transfer, verified resume and independent lifecycle. The production catalog now admits Recipes only with explicit effective access; prior rollout restrictions are historical.

[#92's stock/procurement integration](../planning/recipes-module-integrations.md) uses
separate owning contexts and live lease-bound proofs, full source/stock fingerprints
and one atomic Planning list/run/receipt commit. No schema or migration payload changed;
fresh owning startup and explicit legacy-transfer admission follow #93.

Core v2 registers `recipes` in the household-module CHECK and retains all Core-v1
schema/security checks. It creates no Recipes tables, assignments or memberships.
Fresh selected owners initialize Recipes v1's seven canonical `recipes_*` tables
and Planning v7's four retained shopping/run/preview tables independently. Existing
Planning v6 or compatible unledgered legacy tables retain their historical contract
until the [explicit offline transfer](../planning/recipes-module-operator.md). Its
prepared journal blocks admission until completion; the owning runtime verifies
completed history and end schemas. Every source column/original ledger row, Pantry
link, archived recipe and frozen meal is preserved. Planning keeps external ingredient
UUIDs, saved labels/provenance, generated purchase generations and immutable receipts.
Core remains v2 and retains the prepared/completed journal and audited explicit grants.

[#90's owning API](../planning/recipes-module-api.md) queries canonical Recipes
tables within its Recipes transaction. The [#92 integration](../planning/recipes-module-integrations.md)
separately authorizes Planning's active-run proof for meal creation/moves; Recipes
does not query or update Planning tables through its own context. Source changes
invalidate procurement input fingerprints without a second write to Planning.
Ingredient mutation checks Recipes recipe/meal references; retained shopping
provenance is external. No migration payload/checksum or schema changed for the
API extraction.

Reviewed [URL imports](../planning-recipe-url-import.md) reuse existing recipe and
ingredient tables. Source attribution is preparation text; original ingredient
lines start as editable notes. Preview drafts remain in browser memory. No table
or migration is added by #79.

The Planning recipe/meal/procurement schema and stable Pantry reference IDs
for #68 are specified in the
[RP-01 contract](../planning/recipe-meal-planning-contract.md#8-persistenzvertrag-für-die-folgenden-issues).
The [recipe/ingredient subset](../planning-recipes.md) is implemented by Planning v3;
[meals/run foundation](../planning-meals.md) is implemented by Planning v4. Stock
integration and stable Pantry reference IDs are implemented by
[Pantry v4/#75](../planning-pantry-stock.md). [Demand/allocation result types (#76)](../planning-demand.md)
are derived JSON-safe values with exact fractions and display strings, meal/position provenance,
candidate purchases and explicit reviews; they add no persisted fields or tables.
[Planning v5/#77](../planning-procurement.md) adds stored immutable previews/receipts and
generated shopping origin/quantity fields; historical/manual rows are preserved.

Read only the reference needed for the task. Paths are repository-relative.
The [household feature checkpoint](../feature-checkpoint.md) describes the connected
runtime. All domain ownership and module Home integration are connected; [operator rollout](../household-operations.md) is implemented; household acceptance #64 was completed and merged via PR #67. Current recipe-planning
acceptance and additive upgrade requirements are in [#78](../planning-acceptance.md). See [Pantry/Planning households](../pantry-planning-households.md) and
[Budget households](../budget-households.md) and [Vehicles households](../vehicles-households.md).


Core and enabled-module schemas are migrated at runtime by `ensureDatabase()` in `lib/server/db.ts`. Table ownership, lifecycle, purge, and recovery details are documented in `docs/module-backend-boundaries.md`.

The [Pantry unit conversion change](../pantry-quantity-conversion.md) adds no schema
or backfill. It converts stored quantities/minimums atomically when units change,
preserving existing DTOs and historical migration chains.

| Table | Main columns | Notes |
| --- | --- | --- |
| `monura_module_migrations` | `module_id`, `version`, immutable name/checksum, timing/revision metadata | Core-owned forward-only migration ledger. It is never a module purge target; purge removes only rows for the selected disabled owner. |
| `monura_core_migrations` | `version`, immutable name/checksum, `applied_at` | Separately locked Core chain, currently v1 household foundation. Same Core transaction as module-ledger bootstrap. |
| `monura_identities` | UUID `id`, unique exact `issuer`/`subject`, active/admin flags | Verified login resolves/creates this reference and rechecks it on requests; admin defaults false. No credentials, implicit membership or first admin. |
| `monura_households` | UUID `id`, `name`, active flag | Household metadata; referenced by converted domain ownership columns. |
| `monura_household_memberships` | `household_id`, `identity_id`, active flag | Composite primary key; many households per identity. Core references restrict deletion. |
| `monura_household_modules` | `household_id`, `module_id`, enabled flag | Independent assignments intersect installed/global enablement in authenticated metadata and transaction checks. Domain requests verify this assignment inside the restricted transaction. |
| `monura_household_audit` | UUID `id`, optional household/actor references, action, JSON details, time | Core admin services and operator CLI write rights changes and audit atomically. Operator actor is null with explicit source; reasons must not contain credentials. |
| `monura_legacy_household` | singleton key `1`, `household_id`, confirmation time | Empty until an explicit privileged upgrade confirms legacy ownership; disabled modules must later use the same owner. |
| `items` | `household_id`, `id`, `name`, `category`, optional `standard_item_id`, `storage_zone`, `quantity`, `unit`, `minimum_quantity`, `best_before`, `notes`, timestamps | `storage_zone` is text, not a DB foreign key. Service validates it against the household's `zones`; standardized rows inherit name/category/unit from their catalog definition. |
| `zones` | `household_id`, `id`, `name`, `floor`, `room`, `details`, `acceptance_mode`, timestamps | Unique index on `(household_id, LOWER(name))`. Modes are `standardized_only`, `universal`, and `freeform_only`; existing zones migrate to `universal`. |
| `pantry_standard_items` | `household_id`, `id`, immutable UUID `reference_id`, `name`, `category`, `unit`, timestamps | Reusable case-insensitively unique definitions; UUID backfill/default/unique index and immutable trigger preserve stable identity across rename/unit conversion and archive restore. Purge/recreation generates new identities. |
| `shopping_lists` | `household_id`, `id`, `name`, `notes`, `created_at`, `updated_at` | Ordered by recent update/create/name. |
| `shopping_list_items` | Existing text/checked fields plus `source`, nullable `run_id`, `ingredient_id`, `structured_quantity NUMERIC(16,3)`, `provenance JSONB`, nullable `purchase_generation UUID` | Existing rows become manual. Generated run/ingredient FKs are household-composite/RESTRICT; one open generated row per household/run/ingredient. Checked generations remain frozen through recalculation. |
| `planning_ingredients` | `household_id`, UUID `id`, name/unit/dimension, revision, nullable Pantry ID/UUID pair, timestamps | Forced RLS; case-insensitive names and confirmed Pantry UUIDs unique within household; links use authorized stock reads, no Pantry FK or required Pantry initialization. |
| `planning_recipes` | `household_id`, UUID `id`, title, decimal `base_servings`, instructions, nullable source URL, archived flag, revision, timestamps | Forced RLS; positive servings bounded at 1000; archive preserves rows. |
| `planning_recipe_ingredients` | `household_id`, UUID `id`, recipe/ingredient IDs, dimension, saved ingredient name, order, nullable quantity/unit pair, note | Composite household/recipe FK cascades; household/ingredient/dimension FK restricts deletion/dimension change. Ordered rows and note/quantity limits are checked. |
| `planning_meals` | `household_id`, UUID `id`, recipe ID/revision, local date, target servings, saved recipe header/base servings, own revision/timestamps | Forced RLS and composite household/recipe RESTRICT reference. Recipe edits/archive preserve snapshots. |
| `planning_meal_ingredients` | `household_id`, UUID `id`, meal/ingredient IDs, historical recipe-row ID, dimension, saved name, order, nullable amount/unit pair, note | Meal cascade; live household/ingredient/dimension RESTRICT reference; historical recipe-row ID has no FK. |
| `planning_procurement_runs` | `household_id`, UUID `id`, start/end dates, optional target list, status/revision/timestamps | Forced RLS, 1–366-day range, target required while active, unique active household index. Meal changes inside old/new range increase revision. |
| `planning_procurement_previews` | UUID, household/run references, historical identity/context revision, contract/run versions, complete input/stock/decision/result JSON, SHA-256 fingerprints, server creation/expiry times, nullable confirmation payload/receipt/time | Forced RLS, composite household/run RESTRICT FK, exact checks and immutable trigger. Only one confirmation fill is allowed; JSON origins survive later meal/list changes. |
| `budget_settings` | `key`, `value`, timestamps | `budget_overview_start_month` stores the application-wide annual overview start. Version markers cover removal of legacy demo data, automatic-rule and period-label migrations, recommended-category defaults, category rollups, and reserve-account directions. |
| `budget_categories` | hierarchy, kind, entered budget amount/frequency, normalized monthly/yearly budget, active/order fields | Kinds: `income`, `expense`, `saving`, `liability`. Parent-child hierarchy is self-referencing, but only root categories may have children and subcategories must keep the parent's kind. |
| `budget_category_plans` | `category_id`, `scenario`, entered budget amount/frequency, normalized monthly/yearly Rappen | Unique per category/scenario. Scenarios are `current` and `target`. |
| `budget_periods` | `month_key`, `start_date`, timestamps | Optional salary-cycle override keyed by the cycle's ending month. The default July cycle starts June 25; its end is the day before August's start. |
| `budget_items` | category, amount Rappen, frequency, due/start/end dates, payment method, `auto_book`, active flag | Recurrence templates for both revenue and costs. Category kind determines which side of the budget they affect. |
| `budget_transactions` | date, amount Rappen, category/template/receipt links, source, status, budget/tax flags | Sources: `manual`, `recurring`, `receipt_ocr`, `import`. Statuses: `planned`, `paid`, `cancelled`. `occurrence_key` prevents duplicate generated entries. |
| `budget_accounts` | name, opening balance, notes | Deposit/reserve account balance is opening balance plus paid linked credits minus paid linked debits. Dashboard account DTOs also derive the selected budget month's planned transfer from non-cancelled recurring credits. |
| `budget_goals` / `budget_goal_contributions` | targets, initial amount, funding source, status; dated contributions | Current goal value is derived from initial amount plus contributions. |
| `budget_creditors` / `budget_creditor_payments` | original/open amounts, optional payment, budget flag, status; dated payments | Payments reduce the open balance and create paid budget transactions in an explicitly selected category. |
| `budget_receipts` / `budget_receipt_line_items` | parsed receipt header/raw text/status; extracted line details and category suggestions | A parsed receipt is a draft until the user explicitly confirms it. |
| `vehicles` | identity, type, manufacturer/model/variant/year, VIN/frame number, registration, ownership, acquisition date/odometer/cost, energy type, notes, timestamps | Vehicles-owned master table. Acquisition costs use integer Rappen. |
| `vehicle_mileage_entries` | vehicle/date, odometer-or-distance mode, optional odometer/distance in metres, notes, timestamps | Stores manual odometer readings independently of energy entries, or repeated distance entries for vehicles without energy tracking. `is_initial` distinguishes a manual baseline from later progress. Integer metres preserve kilometre inputs to three decimals; vehicle deletion cascades. |
| `vehicle_energy_entries` | vehicle/date, nullable inclusive `period_start`/`period_end`, optional odometer in metres, energy type, nullable quantity in milliunits, unit, nullable total cost in Rappen, full-fill flag, notes, timestamps | Individual fuel/charging entries advance motorized mileage. Periodic electricity entries have no odometer/full-charge flag and use period end as their history date. Both use the same cost source exactly once. Vehicle deletion cascades. Vehicles migration 9 adds periods without rewriting existing values. |
| `vehicle_events` | vehicle/date/type, optional odometer, provider, description, modification status, cleaning scope, timestamps | Histories for service, repair, cleaning, modifications, and insurance. Type-specific fields are normalized by the service; vehicle deletion cascades. |
| `vehicle_event_items` | event, description, cost in Rappen | Itemized labour, parts, material, or cleaning costs; event deletion cascades and totals are derived. |
| `vehicle_tire_sets` | identity/type, manufacturer/model/dimension, production date, expected distance, purchase cost, storage, notes | Vehicles-owned tire inventory; purchase costs contribute to cost/km. |
| `vehicle_tire_mounts` | tire set, mount/removal dates and odometers | Mounted distance is derived only from active/completed intervals; set deletion cascades. |
| `vehicle_documents` | `household_id`, internal `storage_layout`, type/title, original and random storage names, MIME type, byte size, SHA-256, notes | Metadata for files stored outside the public tree under the private Vehicles upload directory. Vehicle deletion cascades and removes the corresponding files. |
| `vehicle_vignettes` | country/region/type/reference, validity, cost, reminder, optional document, notes | Generic motorway vignettes, low-emission permits, and similar authorizations; document deletion clears only the optional link. |
| `vehicle_leases` | vehicle, contract dates, rate/interval, total-or-annual distance limit, start odometer, optional document, notes | One contract per leased vehicle. Deleting its protected document clears only the link; deleting the vehicle cascades. |
| `vehicle_technical_profiles` | vehicle, type approval, power, displacement, weights, towing capacity, seats, notes | One optional typed technical profile per vehicle; decimal kW/kg values use scaled integers. |
| `vehicle_technical_attributes` | vehicle, name, value, unit | Up to 30 additional, case-insensitively unique type-specific specifications per vehicle. |
| `vehicle_service_schedules` | service event, optional due date and odometer | The latest service event drives the next-service reminder; deletion follows its event. |
| `vehicle_event_documents` | event, protected document | Optional same-vehicle invoice/receipt link; deleting either side removes only the link or event-owned relation. |
| `vehicle_ocr_drafts` | vehicle/document, target event type, raw text, parsed/reviewed header, confidence, status, confirmed event | Review boundary between OCR and accounting. A draft is editable and cost-neutral; confirmation links it to the atomically created event. |
| `vehicle_ocr_draft_items` | draft, raw text, reviewed description, cost in Rappen, confidence | Parsed line items remain isolated from event costs until explicit draft confirmation. |

Derived DTO fields:

| DTO | Derived fields |
| --- | --- |
| `PantryItem` | `expiryState`, `daysUntilExpiry`, `isLowStock`, `isTrackedCategory`. |
| `ShoppingList` | `totalItems`, `checkedItems`, `pendingItems`, embedded `items`. |
| `ShoppingListItem` | Additive `source`, `runId`, `ingredientId`, canonical `structuredQuantity`, `purchaseGenerationId`, `runStatus` and `provenance`. Manual text fields retain their meanings. |
| `OverviewPayload` | Stats, categories, storage zones, up to 6 alerts. |
| `BudgetGoal` | `currentRappen` from initial value plus contribution rows. |
| `BudgetDashboard` | salary-cycle `periodStart`/`periodEnd`, current/target cost plan, planned/actual revenue, actual spending, expense-budget remainder, cash balance, category summaries, goals, creditors, and recent transactions. |
| `VehicleMileageSummary` | tracking mode, total travelled kilometres, current odometer, and chronological manual/energy-sourced entry deltas and cumulative distance. |
| `VehicleMileageAnalysis` | inclusive period bounds, summed distance, entry/recorded/calendar-day counts, average kilometres per day and average 30.4375-day month, plus date buckets. |
| `VehicleEnergySummary` | total cost, per-entry quantity/unit price, `entryKind` (`single`/`periodic`) and nullable period dates, plus consumption between compatible full fills. `hasPeriodicElectricity` flags incomplete electricity tracking and suppresses electricity consumption estimates; fuel estimates remain available. |
| `VehicleCostSummary` | acquisition/energy/event/tire/vignette/accrued-leasing cost breakdown, total cost, distance since the manual or acquisition/lease initial odometer, and Rappen per kilometre; price is null at zero distance or while energy costs are unknown. `unknownEnergyCostCount` marks a sum of known costs only. Non-energy distance mode uses its summed tracked distance. |
| `VehicleFleetSummary` | total cost and tracked distance across all vehicles, weighted fleet cost/km, per-vehicle cost/distance, and aggregated service/tire/vignette/lease attention counts. |
| `VehicleTireSummary` | tire purchase total plus sets with mounting intervals, mounted distance, active state, age, and distance/age warnings. |
| `VehicleDocumentsSummary` | protected document metadata, total vignette cost, validity status, due reminders, and optional document links. |
| `VehicleLeaseSummary` | Contract terms plus current distance, remaining and monthly allowance, pace projection, due/total payment counts and costs, linked document, and overrun warning. |
| `VehicleTechnicalProfile` | Type approval number, typed power/displacement/weight/seat values, flexible specifications, and notes. |
| `VehicleOcrSummary` | Adapter availability and editable/confirmed invoice drafts with itemized costs, confidence, document, and resulting event links. |

Date handling uses `YYYY-MM-DD` local dates for `best_before`. Items expiring within `EXPIRY_WARNING_DAYS = 7` are `"expiring"`; dates before today are `"expired"`; no date is `"none"`.

Budget dates also use `YYYY-MM-DD`; month selectors use `YYYY-MM`. Monetary persistence uses integer Rappen. API inputs and all Budget money fields accept CHF values to CHF 0.01 precision; DTOs return fields suffixed with `Rappen`.

Budget v5 adds non-null `household_id` and forced RLS to every `budget_*` table.
Settings use the primary key `(household_id, key)`; unique periods, plans and occurrences
include household ownership. All Budget relationships use `(household_id, id)` references,
including both directions of the receipt/transaction association. Optional deletion
clears only the referenced ID; required ownership remains.

Vehicles v10 adds non-null `household_id` and forced RLS to all sixteen tables. Domain
references pair household IDs, and vehicle/event primary keys in the three singleton/link
tables also include the owner. Legacy document metadata retains flat storage (`storage_layout=legacy`);
new documents use private household directories (`household`). See [the file/migration contract](../vehicles-households.md).

Vehicles v11 makes energy quantity/cost nullable and removes the zero-cost default. Existing
values, including zero, remain unchanged because historical empty costs cannot be distinguished
from free energy. It marks each existing first manual odometer as `is_initial`, preserving
legacy baselines. Later manual readings do not replace acquisition/lease start metadata.
The latest migration continues to verify all household RLS policies and composite references.

## Swiss starter provenance (Planning v6)

`planning_starter_recipe_imports` records `(household_id, template_id)` as its primary key,
plus the imported positive `template_version` and a composite household/recipe reference.
`planning_starter_ingredient_links` maps the same household/template key to a composite
household/ingredient reference. Both force Planning household RLS and purge before their
parents. No existing table or migration payload changes. See
[Swiss starter recipes](../planning-swiss-starter-recipes.md) for import/version semantics.
