# API reference

Read only the reference needed for the task. Paths are repository-relative.
The [household feature checkpoint](../feature-checkpoint.md) describes the connected
runtime. Pantry/Planning routes use the [household contract](../pantry-planning-households.md);
Budget routes use the [Budget household contract](../budget-households.md).
Vehicles routes use the [Vehicles household contract](../vehicles-households.md).
Module Home and switching use the [household navigation controller](../household-navigation.md).

[#93's integrated Recipes runtime](../planning/recipes-module-acceptance.md) admits
canonical book, ingredient, meal, starter/source and authorized stock/procurement
APIs only with explicit global configuration, household assignment and membership.
The twelve corresponding historical `/api/planning` route pairs are exact Recipes
aliases with unchanged DTOs; their prefix never provides Planning authorization.
The production catalog is used by real HTTP/PostgreSQL/browser acceptance.

All domain requests require `X-Monura-Context` matching the selected session. Writes
require `X-Monura-CSRF` and the configured external Origin. Household IDs are not domain DTO fields.

[#81's stock-booking API](../planning/stock-booking-contract.md#user-interface-and-api)
adds Planning + Pantry purchase confirmation, Recipes + Pantry cooking confirmation
and Pantry-only history, corrections and compensating reversals. It uses explicit
operation UUIDs, reviewed source/position fingerprints and one atomic Pantry commit.
The new routes have no legacy aliases and do not change shopping-checkbox semantics.

[#89's ownership operator](../planning/recipes-module-handover.md) remains an offline
CLI, not HTTP. Fresh owning schemas use Recipes v1 / Planning v7. Existing v6 data
requires its explicit reviewed handover; incomplete preparation stays blocked.
Completed ownership is verified by the integrated runtime and the installer's
separate `recipes-handover.sh resume` command, without clearing immutable history.

The recipe/meal/procurement APIs for #68 are specified in the
[RP-01 contract](../planning/recipe-meal-planning-contract.md#9-api-vertrag).
[Recipe/ingredient APIs](../planning-recipes.md) are implemented by #72;
[Meal and run APIs](../planning-meals.md) are implemented by #74;
[authorized stock reads and ingredient links](../planning-pantry-stock.md) by #75.
[Whole-run calculation](../planning-demand.md) is implemented by #76 as pure code;
[stored shortage previews and confirmation endpoints](../planning-procurement.md) are implemented by #77.
The table lists current owning contracts and their required effective modules.

All data APIs except `/api/health` and `/api/auth-config` require `requireApiSession(request)`.

| Route | Methods | Service functions |
| --- | --- | --- |
| `/api/recipes`, `/api/recipes/[id]` | `GET`, collection `POST`, item `PATCH` | Recipes-owned book and archive/revision behavior; explicit Recipes access required. Exact old `/api/planning/recipes` aliases. |
| `/api/recipes/ingredients`, `/api/recipes/ingredients/[id]` | `GET`, collection `POST`, item `PATCH`, `DELETE` | Recipes-owned ingredient definitions; exact old ingredient aliases. |
| `/api/recipes/meals`, `/api/recipes/meals/[id]`, `/api/recipes/meals/[id]/refresh-recipe` | `GET`, collection `POST`, item `PATCH`/`DELETE`, refresh `POST` | Recipes-owned frozen snapshots and explicit refresh; exact old meal aliases. |
| `/api/recipes/starter-recipes` | `GET`, `POST` | Catalog and atomic template import; exact old starter alias. |
| `/api/recipes/pantry-stock` | `GET` | Recipes + Pantry, authorized dated stock snapshot; exact old `/api/planning/pantry-stock` alias. |
| `/api/recipes/ingredients/[id]/pantry-link` | `PUT`, `DELETE` | Recipes + Pantry, explicit stable UUID/integer pair and expected revision; exact old Planning alias. |
| `/api/recipes/import`, `/api/recipes/import/confirm` | `POST` | Read-only bounded preview, reviewed atomic save; exact old recipe-import aliases. |
| `/api/planning/recipe-import` | `POST` | Recipes-owned alias. Public Recipe JSON-LD → editable preview, no writes. See [URL import contract](../planning-recipe-url-import.md). |
| `/api/planning/recipe-import/confirm` | `POST` | Recipes-owned alias. Reviewed recipe and explicit ingredient choices → atomic 201 `{ recipe }`; no provider fetch/stock/list changes. |
| `/api/health` | `GET` | Returns `{ status: "ok" }`. |
| `/api/auth-config` | `GET` | `getRequestSession`, `buildAuthConfig`; clears stale session cookie if needed. |
| `/api/session`, `/api/households` | `GET` | Current profile, own active households, active selection, context revision, CSRF token and admin flag. No OIDC tokens or foreign directory. |
| `/api/households/select` | `POST` | Explicit current membership selection, JSON `householdId`, matching `X-Monura-Context`, `X-Monura-CSRF` and configured external `Origin`. |
| `/api/modules` | `GET` | Confirmed household policy manifest and integrations, matching `X-Monura-Context` required; no global fallback or ownership override. |
| `/api/admin/households` | `GET`, `POST` | Current admin only; paged household list/installed inventory or atomic creation with explicit module IDs (empty allowed) and reason. |
| `/api/admin/households/[householdId]` | `GET`, `PATCH` | Admin metadata with current revision; guarded rename only. No domain data or implicit membership. |
| `/api/admin/households/[householdId]/modules` | `PUT` | Explicit installed `moduleIds` (empty allowed), administrative revision and reason; audited assignment updates preserve stored data and other households. |
| `/api/admin/households/[householdId]/activation` | `PATCH` | Explicit boolean `active`, administrative revision and reason; audited deactivation/reactivation preserves memberships, assignments and stored data. |
| `/api/admin/directory/users` | `GET` | Admin-only bounded Keycloak search via read-only service client. No local user import on search. |
| `/api/admin/users` | `POST` | Current admin, Origin/CSRF and strict profile/temporary-password/reason fields; dedicated account service creates a login with mandatory password change, audited intent/outcome and no implicit local rights. See [account creation](../user-administration.md). |
| `/api/admin/households/[householdId]/memberships` | `POST` | Exact provider-resolved subject + admin revision + reason; fresh admin authorization and atomic identity reference/grant/audit. |
| `/api/admin/households/[householdId]/memberships/[identityId]` | `DELETE` | Explicit revocation in that household only; independent of Keycloak availability, no provider account deletion. |
| `/api/overview` | `GET` | `computeOverview(await fetchItems())`. |
| `/api/items` | `GET`, `POST` | `fetchItems(filters)`, `createItem(body)`. Query filters: `search`, `category`, `location`, `status`. |
| `/api/items/[id]` | `PATCH`, `PUT`, `DELETE` | `updateItem(id, body)`, `deleteItem(id)`; unit changes convert quantities/minimums, explicit replacements require `confirm_unit_change=true` and both target amounts. See [unit conversion](../pantry-quantity-conversion.md). |
| `/api/items/[id]/adjust` | `POST` | `adjustQuantity(id, delta, expected_unit?)`. Clamps quantity at zero; an optional stale unit hint rejects the adjustment with 400. Pantry and its Planning extension send the displayed unit. |
| `/api/pantry-standard-items` | `GET`, `POST` | `fetchStandardItems()`, `createStandardItem(body)` for reusable Pantry definitions; server-generated immutable `referenceId` is additive in DTOs. |
| `/api/pantry-standard-items/[id]` | `PATCH`, `PUT`, `DELETE` | `updateStandardItem(id, body)`, `deleteStandardItem(id)`; compatible unit changes atomically convert linked quantities/minimums, incompatible/lossy changes fail. Deletion is blocked while referenced. |
| `/api/zones` | `GET`, `POST` | `fetchZones()`, `createZone(body)`. |
| `/api/zones/[id]` | `PATCH`, `PUT`, `DELETE` | `updateZone(id, body)`, `deleteZone(id)`. |
| `/api/shopping-lists` | `GET`, `POST` | `fetchShoppingLists()`, `createShoppingList(body)`. |
| `/api/shopping-lists/[id]` | `PATCH`, `PUT`, `DELETE` | `updateShoppingList(id, body)`, `deleteShoppingList(id)`. |
| `/api/planning/meals` | `GET`, `POST` | Recipes-owned alias. `fetchPlannedMeals(from,to)`, `createPlannedMeal(body)`; local dates, decimal target servings, server-copied recipe snapshot. |
| `/api/planning/meals/[id]` | `GET`, `PATCH`, `DELETE` | Recipes-owned alias. `getPlannedMeal`, `updatePlannedMeal`, `deletePlannedMeal`; writes require `expected_revision`. |
| `/api/planning/meals/[id]/refresh-recipe` | `POST` | Recipes-owned alias. `refreshPlannedMeal`; requires `expected_revision` and reviewed `expected_recipe_revision`. |
| `/api/planning/procurement-runs` | `GET`, `POST` | Planning-only reads; POST requires Recipes + Planning, attested meal count and one Planning write. |
| `/api/planning/procurement-runs/[id]` | `PATCH` | Recipes + Planning; active only, expected revision and attested range count. |
| `/api/planning/procurement-runs/[id]/preview` | `POST` | Separately authorized Planning/Recipes/Pantry reads under one Core mutex; `{expected_revision,expiry_decisions?,purchase_decisions?}` → 201 `{preview}` with immutable inputs, choices and 15-minute expiry. |
| `/api/planning/procurement-runs/[id]/confirm` | `POST` | Preview ID/revision, complete acknowledgements and saved decisions; fresh reads, atomic generated-position updates and immutable receipt, idempotent replay. |
| `/api/planning/procurement-runs/[id]/close`, `/cancel` | `POST` | `finishProcurementRun`; expected revision and explicit `inventory_reconciled` / `remove_open_generated` confirmation. |
| `/api/shopping-lists/[id]/items` | `POST` | `createShoppingListItem(listId, body)`. |
| `/api/shopping-items/[id]` | `PATCH`, `PUT`, `DELETE` | `updateShoppingListItem(id, body)`, `deleteShoppingListItem(id)`. |
| `/api/planning/ingredients` | `GET`, `POST` | Recipes-owned alias. `fetchPlanningIngredients(search?)`, `createPlanningIngredient(body)`; household-scoped reusable ingredient identities. |
| `/api/planning/ingredients/[id]` | `GET`, `PATCH`, `DELETE` | Recipes-owned alias. Read/update/delete an ingredient UUID; mutations require `expected_revision`, deletion requires no recipe references. |
| `/api/planning/ingredients/[id]/pantry-link` | `PUT`, `DELETE` | Recipes-owned alias; both methods require Recipes + Pantry. Confirm `{expected_revision,standard_item_id,reference_id}` using separate authorized owner transactions; DELETE requires the same two modules and `{expected_revision}`. |
| `/api/planning/pantry-stock` | `GET` | Recipes-owned alias requiring Recipes + Pantry. Required `scheduled_on=YYYY-MM-DD`; fresh server stock snapshot with exact eligible totals, zone/MHD/legacy review rows; both effective modules required. |
| `/api/planning/recipes` | `GET`, `POST` | Recipes-owned alias. `fetchRecipes({search, archived})`, `createRecipe(body)`; archive filter `false` (default), `true` or `all`. |
| `/api/planning/recipes/[id]` | `GET`, `PATCH` | Recipes-owned alias. Read/update a recipe UUID with `expected_revision`; ingredients replace the complete ordered array, `archived` archives/restores. |
| `/api/planning/starter-recipes` | `GET`, `POST` | Recipes-owned alias. Read `{ catalog }` with 50 offline Swiss templates and household provenance; explicitly import `{ catalog_version, template_ids, resolutions }` → `{ result: { added, skipped, recipeIds } }`. Ingredient choices reuse a household UUID with `expected_revision`, or create a distinct name. Atomic, household-scoped and idempotent, including archived copies; see [starter recipes](../planning-swiss-starter-recipes.md). |
| `/api/budget/dashboard` | `GET` | `getBudgetDashboard(month, scenario)`. Query: `month=YYYY-MM`, `scenario=current|target`. |
| `/api/budget/yearly` | `GET`, `PATCH`, `PUT` | `getBudgetYearOverview(year, scenario, startMonth)` returns annual salary-cycle month summaries and category rollups. Query: `year=YYYY`, `scenario=current|target`, optional `startMonth=1..12`; without the query override it uses the persisted overview start and includes through December of the selected year. `updateBudgetOverviewStartMonth(body)` persists `start_month`. |
| `/api/budget/period` | `GET`, `PATCH`, `PUT` | `getBudgetPeriod(month)`, `updateBudgetPeriod(month, body)` for salary-cycle month boundaries. |
| `/api/budget/categories` | `GET`, `POST` | `fetchBudgetCategories()`, `createBudgetCategory(body)`. |
| `/api/budget/categories/recommended` | `POST` | `addRecommendedBudgetCategories()` adds missing recommended categories with zero-value plans without replacing matching user categories. |
| `/api/budget/categories/[id]` | `PATCH`, `PUT`, `DELETE` | `updateBudgetCategory(id, body)`, `deleteBudgetCategory(id)`. |
| `/api/budget/items` | `GET`, `POST` | `fetchBudgetItems()`, `createBudgetItem(body)` for recurring/fixed-cost templates. |
| `/api/budget/items/[id]` | `PATCH`, `PUT`, `DELETE` | `updateBudgetItem(id, body)`, `deleteBudgetItem(id)`. |
| `/api/budget/transactions` | `GET`, `POST` | `fetchBudgetTransactions({ month, status })`, `createBudgetTransaction(body)`. |
| `/api/budget/transactions/[id]` | `PATCH`, `PUT`, `DELETE` | `updateBudgetTransaction(id, body)`, `deleteBudgetTransaction(id)`. |
| `/api/budget/accounts` | `GET`, `POST` | `fetchBudgetAccounts()`, `createBudgetAccount(body)` for reserve/deposit balances. |
| `/api/budget/accounts/[id]` | `PATCH`, `PUT`, `DELETE` | `updateBudgetAccount(id, body)`, `deleteBudgetAccount(id)`. |
| `/api/budget/goals` | `GET`, `POST` | `fetchBudgetGoals()`, `createBudgetGoal(body)`. |
| `/api/budget/goals/[id]` | `PATCH`, `PUT` | `updateBudgetGoal(id, body)`. |
| `/api/budget/goals/[id]/contributions` | `POST` | `contributeToBudgetGoal(id, body)`. |
| `/api/budget/creditors` | `GET`, `POST` | `fetchBudgetCreditors()`, `createBudgetCreditor(body)`. |
| `/api/budget/creditors/[id]` | `PATCH`, `PUT` | `updateBudgetCreditor(id, body)`. |
| `/api/budget/creditors/[id]/payments` | `POST` | `recordBudgetCreditorPayment(id, body)`; also creates a paid transaction. |
| `/api/budget/receipts/draft` | `POST` | `createBudgetReceiptDraft(body)` from supplied OCR text; does not create a transaction. |
| `/api/budget/receipts/[id]/confirm` | `POST` | `confirmBudgetReceipt(id, body)`; explicit confirmation creates one paid transaction. |
| `/api/budget/export` | `GET` | `buildBudgetExport()` as JSON; `?format=csv` exports transactions as CSV. |
| `/api/vehicles` | `GET`, `POST` | `fetchVehicles()`, `createVehicle(body)` for Vehicles-owned fleet records. |
| `/api/vehicles/summary` | `GET` | `getVehicleFleetSummary()` derives fleet-wide total costs, tracked distance, cost/km, per-vehicle figures, and service/tire/vignette/lease attention counts without duplicating source costs. |
| `/api/vehicles/[id]` | `GET`, `PATCH`, `PUT`, `DELETE` | `getVehicle(id)`, `updateVehicle(id, body)`, `deleteVehicle(id)`. |
| `/api/vehicles/[id]/mileage` | `GET`, `POST` | `getVehicleMileage(id)`, `createVehicleMileageEntry(id, body)`. Motorized vehicles reuse a complete acquisition/lease initial odometer unless a manual initial reading already exists; later progress can be recorded independently through manual odometer readings or energy entries, without double-counting distance. Mileage entries include `isInitial` to distinguish a protected manual start from later progress. The response includes `initialOdometer` (source/date/km, nullable for missing values) and `ownershipStartOn`. Non-energy vehicles retain distance-mode entries. |
| `/api/vehicles/[id]/mileage/analysis` | `GET` | `getVehicleMileageAnalysis(id, from?, to?)` derives distance and daily/monthly averages for an inclusive optional `YYYY-MM-DD` period, clamped to ownership/lease start. The response reports effective `from`/`to`, `ownershipStartOn`, and `emptyReason`; a wholly earlier period has null bounds/averages, zero days/distance, and `emptyReason=before_ownership`. |
| `/api/vehicles/[id]/mileage/[entryId]` | `PATCH`, `PUT`, `DELETE` | `updateVehicleMileageEntry(id, entryId, body)`, `deleteVehicleMileageEntry(id, entryId)`. |
| `/api/vehicles/[id]/energy` | `GET`, `POST` | `getVehicleEnergy(id)`, `createVehicleEnergyEntry(id, body)` for individual fuel/charging history and periodic vehicle electricity totals. `quantity` and `total_cost` may be omitted, null or blank when unknown; entry DTO `quantity`, `totalCostRappen` and `unitPriceRappen` can be null. Summary `unknownCostCount` counts missing energy costs. |
| `/api/vehicles/[id]/energy/[entryId]` | `PATCH`, `PUT`, `DELETE` | `updateVehicleEnergyEntry(id, entryId, body)`, `deleteVehicleEnergyEntry(id, entryId)`. |
| `/api/vehicles/[id]/events` | `GET`, `POST` | `getVehicleEvents(id)`, `createVehicleEvent(id, body)` for service, repair, cleaning, modification, and insurance history. |
| `/api/vehicles/[id]/events/[eventId]` | `PATCH`, `PUT`, `DELETE` | `updateVehicleEvent(id, eventId, body)`, `deleteVehicleEvent(id, eventId)`. |
| `/api/vehicles/[id]/costs` | `GET` | `getVehicleCostSummary(id)` combines recorded acquisition, energy, and event costs with tracked distance. `unknownEnergyCostCount` marks incomplete sums; vehicle/fleet cost per km is null while energy costs are unknown. |
| `/api/vehicles/[id]/tires` | `GET`, `POST` | `getVehicleTires(id)`, `createVehicleTireSet(id, body)`. |
| `/api/vehicles/[id]/tires/[tireSetId]` | `PATCH`, `PUT`, `DELETE` | Fully update a tire set or delete it together with its mounting history. |
| `/api/vehicles/[id]/tires/[tireSetId]/mount` | `POST` | Mount a tire set with date and odometer; only one set can be active per vehicle. |
| `/api/vehicles/[id]/tires/[tireSetId]/remove` | `POST` | End the active mounting with a date and odometer that do not precede its mounting values. |
| `/api/vehicles/[id]/documents` | `GET`, `POST` | List vehicle documents or upload authenticated multipart data. PDFs and JPEG/PNG/WebP images are limited to 10 MB, signature checked, hashed, and privately stored under a household directory and random name. |
| `/api/vehicles/[id]/documents/[documentId]` | `PATCH`, `PUT`, `DELETE` | Update document metadata or delete its database row and private file. |
| `/api/vehicles/[id]/documents/[documentId]/file` | `GET` | Integrity-check and download a protected document with private/no-store and `nosniff` headers. |
| `/api/vehicles/[id]/vignettes` | `GET`, `POST` | List the document/vignette summary or create a generic country/region permit with validity, reminder, cost, and optional same-vehicle document. |
| `/api/vehicles/[id]/vignettes/[vignetteId]` | `PATCH`, `PUT`, `DELETE` | Fully update or delete a vignette/permit. |
| `/api/vehicles/[id]/lease` | `GET`, `PUT`, `DELETE` | Read, upsert, or delete the single contract of a leased vehicle. Optional `as_of=YYYY-MM-DD` makes GET calculations reproducible. |
| `/api/vehicles/[id]/technical` | `GET`, `PUT` | Read or replace the vehicle's typed type-approval profile and additional validated specifications. |
| `/api/vehicles/[id]/ocr-drafts` | `GET`, `POST` | List OCR reviews or parse an uploaded same-vehicle document into an editable draft from supplied text or the optional adapter. This never creates costs. |
| `/api/vehicles/[id]/ocr-drafts/[draftId]` | `PATCH`, `PUT`, `DELETE` | Replace or delete an unconfirmed OCR review and its itemized CHF positions. |
| `/api/vehicles/[id]/ocr-drafts/[draftId]/confirm` | `POST` | Atomically create the reviewed service/repair/cleaning event, its costs and document link, then make the draft immutable. |
| `/auth/login` | `GET` | `handleLogin`. |
| `/auth/callback` | `GET` | `handleCallback`. |
| `/auth/logout` | `GET` | `handleLogout`. |

Route handlers are intentionally thin. Put rules in the owning `lib/server/modules/<module>/service.ts`, not in `app/api/**/route.ts`. The retired preliminary module guard remains fail-closed. All domain routes run their work inside `withHouseholdApiTransaction` and use context-bound services/files; do not merely remove the denial.
