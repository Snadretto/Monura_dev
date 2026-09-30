# Codex Context: Monura

Use this file as the first read for future Codex sessions. It is a compact map of the application, the primary code paths, and the places that usually matter for changes.

## Product Summary

Monura is a private household cockpit with three domains:

- Food storage: pantry inventory, storage zones, expiry pressure, reserve levels, and shopping lists.
- Personal budget: monthly plans, fixed and variable transactions, income, reserves, annual goals, creditors, exports, and confirmation-only receipt drafts.
- Private vehicles: vehicle identity, ownership, acquisition, technical records, mileage,
  fuel/charging history, service/events, tires, protected documents and reviewed invoice OCR,
  vignettes, leasing, and comprehensive cost-per-kilometre calculations.

Users sign in through permanent Keycloak/Core services and open each selectable workspace as a
module in the same application shell. Core is not a module or lifecycle target.
The active GUI is English-only. Additional interface languages are intentionally deferred.

## Active Runtime

The active application is the root `Next.js` + `TypeScript` app.

**Feature-branch checkpoint (#55/#58, 2026-09-30): not ready for deployment.** Login and household
selection are connected, but `/` currently renders a Core-only status screen and legacy domain APIs
are deliberately denied. The module implementations below remain in the repository for conversion;
they are not mounted on the live branch entry page. Read `docs/household-authentication.md` before
continuing. #58 now has a protected Core admin UI, directory search and explicit membership changes;
household activation/module-edit web operations await product approval. A new household may have
zero modules (confirmed); its members open Home with an empty-module hint. Read
`docs/household-administration-ui.md` and finish #58 before #59. Work #59–#64 is still required.

| Area | Files | Notes |
| --- | --- | --- |
| App entry | `app/layout.tsx`, `app/page.tsx`, `app/login/page.tsx`, `app/households/page.tsx`, `components/household-access.tsx` | Protected home, 0/1/multiple-household login, explicit selection/status UI without domain prefetch. Existing module shell is intentionally disconnected until conversion. |
| Retained module UI shell | `components/monura-app.tsx`, `components/modules/module-host.tsx`, `components/shell/module-error-boundary.tsx` | Manifest-driven navigation and per-module boundaries. Must be reconnected with household-bound requests and stale-state handling in #59–#62, not mounted as-is. |
| Module UIs | `components/modules/pantry/pantry-app.tsx`, `components/modules/planning/planning-app.tsx`, `components/modules/budget/budget-app.tsx`, `components/modules/vehicles/vehicles-app.tsx` | Independently mounted module clients. Vehicles provides fleet CRUD, aggregate fleet costs/distance/attention, and per-vehicle history. Each client owns its state, requests, loading/error handling, and mutations. |
| Pantry/Planning integration | `components/modules/pantry/pantry-planning-extension.tsx` | Optional Pantry-owned restock/expiry projection mounted inside Planning only when both modules and their integration are enabled. |
| Budget compatibility route | `app/budget/page.tsx` | Authenticates and redirects the old `/budget` URL to `/#budget`. Budget is not a separate application shell. |
| Login UI | `components/login-preview.tsx` | Client-side login preview that loads `/api/auth-config`, auto-redirects to `/auth/login`, and handles error/logout states. |
| Client shell/API helpers | `lib/client/shell-navigation.ts`, `lib/client/api-client.ts` | Module metadata and hash normalization plus the shared JSON request/401 redirect behavior. |
| Pantry client helpers | `lib/client/pantry-helpers.ts` | Pantry demo data, formatting, status labels, priority sorting, zone summaries, and client-side item filtering. |
| Budget transaction filters | `lib/client/budget-transaction-filters.ts` | Client-side monthly transaction filtering by primary category (including its subcategories), payment method, and exact date. |
| Pantry units | `lib/pantry-units.ts` | Standard unit options, unit-specific form/adjustment steps, legacy-unit detection, and shared three-decimal quantity rounding. |
| Pantry service | `lib/server/modules/pantry/service.ts` | Pantry validation, standardized-item catalog and zone-policy enforcement, normalization, module-bound DB reads/writes, row mapping, expiry/low-stock derivation, and overview stats. |
| Planning service | `lib/server/modules/planning/service.ts` | Shopping-list validation, CRUD, row mapping, and module-bound DB access without Pantry dependencies. |
| Budget service | `lib/server/modules/budget/service.ts` | Budget validation, CHF/Rappen conversion, recurrence generation, monthly and yearly dashboard calculations, category hierarchy enforcement, CRUD, goals, creditors, exports, and receipt parsing/confirmation. |
| Vehicles service | `lib/server/modules/vehicles/service.ts`, `lib/server/modules/vehicles/activity-service.ts`, `lib/server/modules/vehicles/event-service.ts`, `lib/server/modules/vehicles/technical-service.ts`, `lib/server/modules/vehicles/tire-service.ts`, `lib/server/modules/vehicles/document-service.ts`, `lib/server/modules/vehicles/ocr-service.ts`, `lib/server/modules/vehicles/ocr-adapter.ts`, `lib/server/modules/vehicles/lease-service.ts`, `lib/server/modules/vehicles/cost-service.ts` | Vehicle CRUD; mileage/fuel/charging; service and insurance events with schedules and invoice links; typed/flexible technical data; tire sets/mounting intervals; protected documents, reviewed invoice OCR drafts, and vignettes; leasing contracts, allowance forecasts, and cost summaries; Vehicles-bound DB access. |
| Auth service | `lib/server/auth.ts`, `lib/server/oidc.ts`, `lib/server/households/session-access.ts`, `lib/server/households/http.ts` | Signed OIDC identity, PKCE/browser-bound state/nonce, process-local sessions, current Core access, CSRF-protected selection, revisions and authenticated DB-context handoff. |
| Core admin UI/directory (#58 checkpoint) | `app/admin/page.tsx`, `app/api/admin/`, `components/household-administration.tsx`, `lib/server/core/household-administration.ts`, `lib/server/core/household-record.ts`, `lib/server/core/keycloak-directory.ts`, `lib/server/core/admin-http.ts` | Admin-only metadata management without household membership; empty-module creation, revision-protected rename and explicit pre-login membership assignment/revocation. Read-only Keycloak service credentials stay server-side; no password/account editing. |
| Database | `lib/server/db.ts`, `lib/server/core/`, `lib/server/modules/*/migrations.ts` | PostgreSQL pool with verified TLS by default, separately ledgered Core and module-owned locked migration chains, immutable payload checksums, schema postconditions, module-bound transaction helpers, and testing pool override. |
| Household Core/Auth (#56/#57 implemented; overall #55 incomplete) | `lib/server/core/`, `lib/server/households/`, `docs/household-tenancy-foundation.md`, `docs/household-access-boundary.md`, `docs/instance-administration.md`, `docs/household-authentication.md` | Schema, policy, restricted roles/RLS, audited administration and operator recovery, now connected to authenticated sessions. Admins need membership but may explicitly self-enrol. Legacy domain routes are blocked pending conversion. Next: #58. No automatic admin/household grant. |
| Route helpers | `lib/server/http.ts`, `lib/server/errors.ts` | JSON body parsing, id/number parsing, validated 4xx responses, and generic logged 500 responses. |
| Shared types | `lib/types.ts` | DTOs used by UI and route/service layers. |
| Styling/assets | `app/globals.css`, `app/workspace.css`, `public/assets/*` | Base styles plus compact, responsive workspace tokens/layouts imported in that order by the root layout. Browser hardening headers are configured in `next.config.mjs`. |
| Android client | `android-app/` | Stateless Android WebView shell. Uses the public Monura/Keycloak routes, keeps the selected instance URL in memory only, and clears WebView state between sessions. |
| Production installer | `installation/` | Interactive Linux/Docker deployment kit with production Compose files, selectable modules, proxy modes, Keycloak realm bootstrap, non-sensitive deployment info, serialized lifecycle maintenance, verified backup, and restore scripts. |
| Module configuration/guards | `lib/modules/index.ts`, `lib/modules/catalog.ts`, `lib/server/module-config.ts`, `lib/server/module-guard.ts`, `lib/server/module-backend-loader.ts`, `scripts/module-config.mjs` | Canonical enabled set and manifest, standalone prestart parser, auth-before-availability checks, generic disabled-route 404s, and lazy backend loading. Missing `MONURA_ENABLED_MODULES` retains the pre-Vehicles Pantry/Planning/Budget legacy set. |

Do not start with `backend/` or `frontend/` unless the task explicitly mentions the legacy implementation.

## Commands

| Task | Command |
| --- | --- |
| Install JS deps | `npm install` |
| Dev server | `npm run dev` |
| Production build | `npm run build` |
| Start built app | `npm run start` |
| TypeScript/Vitest tests | `npm test` |
| Docker stack | `docker compose up --build` |
| Legacy Python tests | `python -m unittest backend.tests.test_app` |
| Android debug APK | `cd android-app; .\gradlew.bat assembleDebug` (requires JDK 17 and Android SDK 35) |
| Production install | `bash installation/install.sh [--modules pantry,planning,budget,vehicles]` on the target Linux Docker server |
| Production status | `bash installation/status.sh` |
| Production modules | `bash installation/modules.sh list|enable|disable|purge ...` |
| Operator first-admin/recovery | After build: `node .next/standalone/scripts/instance-admin.mjs plan|apply bootstrap|recover ...`; see `docs/instance-administration.md` for required target/reason/confirmation and environment. Never expose through HTTP. |
| Production update | `bash installation/update.sh` (backs up before rebuilding) |
| Production backup | `bash installation/backup.sh` |
| Production restore | `bash installation/restore.sh <completed-backup-directory>` |

`package.json` uses Next `^15.5.20`, React `^19.0.0`, TypeScript `^5.7.2`, `pg`, `jose` `^6.2.12`, Vitest `^3.2.7`, and `pg-mem`. Overrides for `postcss`, `vite`, and `esbuild` remain pinned. The September 2026 audit reported existing vulnerable dependencies, including Next.js; do not assume this checkout is audit-clean. Docker uses Node `24-alpine` and Next standalone output.

## Request Flow

1. Browser opens `/`.
2. `app/page.tsx` calls `getServerSession()`.
3. If no valid session, Next redirects to `/login?next=/`.
4. `/login` renders `LoginPreview`, which fetches `/api/auth-config`.
5. If not authenticated and no error/logout query exists, login preview redirects to `/auth/login?next=...`.
6. `/auth/login` creates PKCE verifier/challenge, pending state and nonce, binds state to an HttpOnly browser cookie, then redirects to Keycloak.
7. Keycloak redirects to `/auth/callback`.
8. Callback verifies browser state and signed ID-token issuer/audience/expiry/nonce, registers the exact stable identity without granting rights, then creates a session with current memberships.
9. Zero/multiple active households lead to `/households`; exactly one is selected at login. Selection uses a CSRF/Origin-protected POST and matching context revision. Reload retains a valid selection; new multi-household login asks again.
10. Core status UI loads no domain data. `/api/modules` projects only the confirmed household with a matching revision. Existing global module APIs are denied until #59–#61 replace their services and guards; the hash-based module shell returns only with the safe client integration in #62.

Important auth constraint: sessions and pending auth state are stored in process memory in `lib/server/auth.ts`. They are lost on server restart and are not shared across multiple app instances.
In development, versioned state (including single-flight refreshes) is retained on `globalThis` so Next route recompilation does not
interrupt login or discard active sessions. `instrumentation.ts` imports the database inside the
Node.js runtime branch to keep PostgreSQL's Node-only dependencies out of the Edge bundle.

## API Map

All data APIs except `/api/health` and `/api/auth-config` require `requireApiSession(request)`.

| Route | Methods | Service functions |
| --- | --- | --- |
| `/api/health` | `GET` | Returns `{ status: "ok" }`. |
| `/api/auth-config` | `GET` | `getRequestSession`, `buildAuthConfig`; clears stale session cookie if needed. |
| `/api/session`, `/api/households` | `GET` | Current profile, own active households, active selection, context revision, CSRF token and admin flag. No OIDC tokens or foreign directory. |
| `/api/households/select` | `POST` | Explicit current membership selection, JSON `householdId`, matching `X-Monura-Context`, `X-Monura-CSRF` and configured external `Origin`. |
| `/api/modules` | `GET` | Confirmed household policy manifest and integrations, matching `X-Monura-Context` required; no global fallback or override of rollout block. |
| `/api/admin/households` | `GET`, `POST` | Current admin only; paged household list/installed inventory or atomic creation with explicit module IDs (empty allowed) and reason. |
| `/api/admin/households/[householdId]` | `GET`, `PATCH` | Admin metadata with current revision; guarded rename only. No domain data or implicit membership. |
| `/api/admin/directory/users` | `GET` | Admin-only bounded Keycloak search via read-only service client. No local user import on search. |
| `/api/admin/households/[householdId]/memberships` | `POST` | Exact provider-resolved subject + admin revision + reason; fresh admin authorization and atomic identity reference/grant/audit. |
| `/api/admin/households/[householdId]/memberships/[identityId]` | `DELETE` | Explicit revocation in that household only; independent of Keycloak availability, no provider account deletion. |
| `/api/overview` | `GET` | `computeOverview(await fetchItems())`. |
| `/api/items` | `GET`, `POST` | `fetchItems(filters)`, `createItem(body)`. Query filters: `search`, `category`, `location`, `status`. |
| `/api/items/[id]` | `PATCH`, `PUT`, `DELETE` | `updateItem(id, body)`, `deleteItem(id)`. |
| `/api/items/[id]/adjust` | `POST` | `adjustQuantity(id, delta)`. Clamps quantity at zero. |
| `/api/pantry-standard-items` | `GET`, `POST` | `fetchStandardItems()`, `createStandardItem(body)` for reusable Pantry definitions. |
| `/api/pantry-standard-items/[id]` | `PATCH`, `PUT`, `DELETE` | `updateStandardItem(id, body)`, `deleteStandardItem(id)`; updates propagate to linked inventory records and deletion is blocked while referenced. |
| `/api/zones` | `GET`, `POST` | `fetchZones()`, `createZone(body)`. |
| `/api/zones/[id]` | `PATCH`, `PUT`, `DELETE` | `updateZone(id, body)`, `deleteZone(id)`. |
| `/api/shopping-lists` | `GET`, `POST` | `fetchShoppingLists()`, `createShoppingList(body)`. |
| `/api/shopping-lists/[id]` | `PATCH`, `PUT`, `DELETE` | `updateShoppingList(id, body)`, `deleteShoppingList(id)`. |
| `/api/shopping-lists/[id]/items` | `POST` | `createShoppingListItem(listId, body)`. |
| `/api/shopping-items/[id]` | `PATCH`, `PUT`, `DELETE` | `updateShoppingListItem(id, body)`, `deleteShoppingListItem(id)`. |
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
| `/api/vehicles/[id]/mileage` | `GET`, `POST` | `getVehicleMileage(id)`, `createVehicleMileageEntry(id, body)`. Motorized vehicles reuse a complete acquisition/lease initial odometer unless a manual initial reading already exists; later progress comes from energy entries. The response includes `initialOdometer` (source/date/km, nullable for missing values) and `ownershipStartOn`. Non-energy vehicles retain distance-mode entries. |
| `/api/vehicles/[id]/mileage/analysis` | `GET` | `getVehicleMileageAnalysis(id, from?, to?)` derives distance and daily/monthly averages for an inclusive optional `YYYY-MM-DD` period, clamped to ownership/lease start. The response reports effective `from`/`to`, `ownershipStartOn`, and `emptyReason`; a wholly earlier period has null bounds/averages, zero days/distance, and `emptyReason=before_ownership`. |
| `/api/vehicles/[id]/mileage/[entryId]` | `PATCH`, `PUT`, `DELETE` | `updateVehicleMileageEntry(id, entryId, body)`, `deleteVehicleMileageEntry(id, entryId)`. |
| `/api/vehicles/[id]/energy` | `GET`, `POST` | `getVehicleEnergy(id)`, `createVehicleEnergyEntry(id, body)` for individual fuel/charging history and periodic vehicle electricity totals. |
| `/api/vehicles/[id]/energy/[entryId]` | `PATCH`, `PUT`, `DELETE` | `updateVehicleEnergyEntry(id, entryId, body)`, `deleteVehicleEnergyEntry(id, entryId)`. |
| `/api/vehicles/[id]/events` | `GET`, `POST` | `getVehicleEvents(id)`, `createVehicleEvent(id, body)` for service, repair, cleaning, modification, and insurance history. |
| `/api/vehicles/[id]/events/[eventId]` | `PATCH`, `PUT`, `DELETE` | `updateVehicleEvent(id, eventId, body)`, `deleteVehicleEvent(id, eventId)`. |
| `/api/vehicles/[id]/costs` | `GET` | `getVehicleCostSummary(id)` combines acquisition, energy, and event costs with tracked distance. |
| `/api/vehicles/[id]/tires` | `GET`, `POST` | `getVehicleTires(id)`, `createVehicleTireSet(id, body)`. |
| `/api/vehicles/[id]/tires/[tireSetId]` | `PATCH`, `PUT`, `DELETE` | Fully update a tire set or delete it together with its mounting history. |
| `/api/vehicles/[id]/tires/[tireSetId]/mount` | `POST` | Mount a tire set with date and odometer; only one set can be active per vehicle. |
| `/api/vehicles/[id]/tires/[tireSetId]/remove` | `POST` | End the active mounting with a date and odometer that do not precede its mounting values. |
| `/api/vehicles/[id]/documents` | `GET`, `POST` | List vehicle documents or upload authenticated multipart data. PDFs and JPEG/PNG/WebP images are limited to 10 MB, signature checked, hashed, and privately stored under a random name. |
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

Route handlers are intentionally thin. Put rules in the owning `lib/server/modules/<module>/service.ts`, not in `app/api/**/route.ts`. At this checkpoint the legacy module route guard always denies before backend loading. Converted routes must run all domain work inside `withHouseholdApiTransaction` and use context-bound services/files; do not merely remove the denial.

## Data Model

Core and enabled-module schemas are migrated at runtime by `ensureDatabase()` in `lib/server/db.ts`. Table ownership, lifecycle, purge, and recovery details are documented in `docs/module-backend-boundaries.md`.

| Table | Main columns | Notes |
| --- | --- | --- |
| `monura_module_migrations` | `module_id`, `version`, immutable name/checksum, timing/revision metadata | Core-owned forward-only migration ledger. It is never a module purge target; purge removes only rows for the selected disabled owner. |
| `monura_core_migrations` | `version`, immutable name/checksum, `applied_at` | Separately locked Core chain, currently v1 household foundation. Same Core transaction as module-ledger bootstrap. |
| `monura_identities` | UUID `id`, unique exact `issuer`/`subject`, active/admin flags | Verified login resolves/creates this reference and rechecks it on requests; admin defaults false. No credentials, implicit membership or first admin. |
| `monura_households` | UUID `id`, `name`, active flag | Household metadata only; does not yet scope domain tables. |
| `monura_household_memberships` | `household_id`, `identity_id`, active flag | Composite primary key; many households per identity. Core references restrict deletion. |
| `monura_household_modules` | `household_id`, `module_id`, enabled flag | Independent assignments intersect installed/global enablement in authenticated metadata and transaction checks. Legacy domain APIs remain rollout-blocked. |
| `monura_household_audit` | UUID `id`, optional household/actor references, action, JSON details, time | Core admin services and operator CLI write rights changes and audit atomically. Operator actor is null with explicit source; reasons must not contain credentials. |
| `monura_legacy_household` | singleton key `1`, `household_id`, confirmation time | Empty until an explicit privileged upgrade confirms legacy ownership; disabled modules must later use the same owner. |
| `items` | `id`, `name`, `category`, optional `standard_item_id`, `storage_zone`, `quantity`, `unit`, `minimum_quantity`, `best_before`, `notes`, timestamps | `storage_zone` is text, not a DB foreign key. Service validates it against `zones`; standardized rows inherit name/category/unit from their catalog definition. |
| `zones` | `id`, `name`, `floor`, `room`, `details`, `acceptance_mode`, timestamps | Unique index on `LOWER(name)`. Modes are `standardized_only`, `universal`, and `freeform_only`; existing zones migrate to `universal`. |
| `pantry_standard_items` | `id`, `name`, `category`, `unit`, timestamps | Reusable case-insensitively unique definitions that may be linked from inventory records in multiple compatible zones. |
| `shopping_lists` | `id`, `name`, `notes`, `created_at`, `updated_at` | Ordered by recent update/create/name. |
| `shopping_list_items` | `id`, `shopping_list_id`, `name`, `amount`, `unit`, `details`, `notes`, `is_checked`, `created_at`, `updated_at` | FK cascades on list delete. |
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
| `vehicle_mileage_entries` | vehicle/date, odometer-or-distance mode, optional odometer/distance in metres, notes, timestamps | Stores the one-time manual starting odometer for motorized vehicles or repeated distance entries for vehicles without energy tracking. Integer metres preserve kilometre inputs to three decimals; vehicle deletion cascades. |
| `vehicle_energy_entries` | vehicle/date, nullable inclusive `period_start`/`period_end`, optional odometer in metres, energy type, quantity in milliunits, unit, total cost in Rappen, full-fill flag, notes, timestamps | Individual fuel/charging entries advance motorized mileage. Periodic electricity entries have no odometer/full-charge flag and use period end as their history date. Both use the same cost source exactly once. Vehicle deletion cascades. Vehicles migration 9 adds periods without rewriting existing values. |
| `vehicle_events` | vehicle/date/type, optional odometer, provider, description, modification status, cleaning scope, timestamps | Histories for service, repair, cleaning, modifications, and insurance. Type-specific fields are normalized by the service; vehicle deletion cascades. |
| `vehicle_event_items` | event, description, cost in Rappen | Itemized labour, parts, material, or cleaning costs; event deletion cascades and totals are derived. |
| `vehicle_tire_sets` | identity/type, manufacturer/model/dimension, production date, expected distance, purchase cost, storage, notes | Vehicles-owned tire inventory; purchase costs contribute to cost/km. |
| `vehicle_tire_mounts` | tire set, mount/removal dates and odometers | Mounted distance is derived only from active/completed intervals; set deletion cascades. |
| `vehicle_documents` | type/title, original and random storage names, MIME type, byte size, SHA-256, notes | Metadata for files stored outside the public tree under the private Vehicles upload directory. Vehicle deletion cascades and removes the corresponding files. |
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
| `OverviewPayload` | Stats, categories, storage zones, up to 6 alerts. |
| `BudgetGoal` | `currentRappen` from initial value plus contribution rows. |
| `BudgetDashboard` | salary-cycle `periodStart`/`periodEnd`, current/target cost plan, planned/actual revenue, actual spending, expense-budget remainder, cash balance, category summaries, goals, creditors, and recent transactions. |
| `VehicleMileageSummary` | tracking mode, total travelled kilometres, current odometer, and chronological manual/energy-sourced entry deltas and cumulative distance. |
| `VehicleMileageAnalysis` | inclusive period bounds, summed distance, entry/recorded/calendar-day counts, average kilometres per day and average 30.4375-day month, plus date buckets. |
| `VehicleEnergySummary` | total cost, per-entry quantity/unit price, `entryKind` (`single`/`periodic`) and nullable period dates, plus consumption between compatible full fills. `hasPeriodicElectricity` flags incomplete electricity tracking and suppresses electricity consumption estimates; fuel estimates remain available. |
| `VehicleCostSummary` | acquisition/energy/event/tire/vignette/accrued-leasing cost breakdown, total cost, distance since the manual or acquisition/lease initial odometer, and Rappen per kilometre; price is null at zero distance. Non-energy distance mode uses its summed tracked distance. |
| `VehicleFleetSummary` | total cost and tracked distance across all vehicles, weighted fleet cost/km, per-vehicle cost/distance, and aggregated service/tire/vignette/lease attention counts. |
| `VehicleTireSummary` | tire purchase total plus sets with mounting intervals, mounted distance, active state, age, and distance/age warnings. |
| `VehicleDocumentsSummary` | protected document metadata, total vignette cost, validity status, due reminders, and optional document links. |
| `VehicleLeaseSummary` | Contract terms plus current distance, remaining and monthly allowance, pace projection, due/total payment counts and costs, linked document, and overrun warning. |
| `VehicleTechnicalProfile` | Type approval number, typed power/displacement/weight/seat values, flexible specifications, and notes. |
| `VehicleOcrSummary` | Adapter availability and editable/confirmed invoice drafts with itemized costs, confidence, document, and resulting event links. |

Date handling uses `YYYY-MM-DD` local dates for `best_before`. Items expiring within `EXPIRY_WARNING_DAYS = 7` are `"expiring"`; dates before today are `"expired"`; no date is `"none"`.

Budget dates also use `YYYY-MM-DD`; month selectors use `YYYY-MM`. Monetary persistence uses integer Rappen. API inputs and all Budget money fields accept CHF values to CHF 0.01 precision; DTOs return fields suffixed with `Rappen`.

## Validation Rules

Payload validators reject unexpected fields. Empty bodies are allowed by `readJsonBody`, but service update functions reject empty update payloads.

| Entity | Accepted fields |
| --- | --- |
| Item | `name`, `category`, optional `standard_item_id`, `storage_zone`, `quantity`, `unit`, `minimum_quantity`, `best_before`, `notes` |
| Standardized Pantry item | `name`, `category`, `unit` |
| Zone | `name`, `floor`, `room`, `details`, `acceptance_mode` |
| Shopping list | `name`, `notes` |
| Shopping item | `name`, `amount`, `unit`, `details`, `notes`, `is_checked` |
| Budget category | `name`, `parent_id`, `kind`, current/target budget amounts and billing frequencies, legacy current/target monthly/yearly budgets, `active`, `sort_order` |
| Budget item | `name`, `category_id`, `amount`, `frequency`, due/start/end dates, payment method, `auto_book`, active flag, notes |
| Budget transaction | `date`, `amount`, `category_id`, merchant, payment method, source, description, notes, status, budget/tax flags |
| Budget goal | name, target/initial amount, target date, priority, funding source, status, notes |
| Budget creditor | name/creditor, original/open/monthly amounts, budget flag, start date, status, notes |
| Receipt draft | `raw_text`, `file_name` |
| Receipt confirmation | date, amount, category, merchant, payment method, notes |
| Vehicle | `name`, `vehicle_type`, manufacturer/model/variant/year, VIN/frame number, registration number, ownership type, acquisition date/odometer/cost, energy type, notes |
| Vehicle mileage entry | `occurred_on`, `entry_type=odometer|distance`, the matching `odometer_km` or `distance_km`, notes |
| Vehicle energy entry | `occurred_on`, motorized vehicles' required `odometer_km`, `energy_type`, `quantity`, `unit`, optional `total_cost`, `is_full`, notes |
| Vehicle electricity period | `entry_kind=periodic`, inclusive `period_start`/`period_end`, positive `quantity` (vehicle kWh only), explicit non-negative `total_cost` (CHF), notes. Same energy CRUD endpoints; no odometer, carrier, unit or full-charge fields. |
| Vehicle lease | `contract_start`, `contract_end`, CHF `rate`, `payment_interval`, `distance_limit_type`, `distance_limit_km`, `start_odometer_km`, optional same-vehicle `document_id`, notes |
| Vehicle technical profile | Optional `type_approval_number`, power/displacement/weight/towing/seat fields, notes, and up to 30 unique `{name,value,unit}` attributes |
| Vehicle service event | Normal event fields plus optional same-vehicle `document_id`, `next_due_on`, `next_due_odometer_km`, and up to 100 cost positions |
| Vehicle event | `event_type`, `occurred_on`, optional `odometer_km`, provider, required description, type-specific `modification_status`/`cleaning_scope`, and `items[{description,cost}]` |
| Vehicle OCR draft creation | same-vehicle `document_id`, `target_event_type=service|repair|cleaning`, optional `raw_text`; raw text is required when no OCR adapter is configured |
| Vehicle OCR review | provider, required valid `occurred_on` before confirmation, optional `odometer_km`, required description, and up to 100 `items[{description,cost}]` |

Notable rules:

- `quantity` and `minimum_quantity` must be numeric and zero or greater.
- Pantry quantities are normalized to three decimal places. The item editor offers `pcs`, `g`, `kg`,
  `ml`, `l`, `pack`, `bag`, `bottle`, `can`, `jar`, `box`, and `carton`; existing non-standard
  values remain selectable as legacy units while editing.
- Quantity inputs use whole-unit steps for count, gram, and millilitre units and `0.001` steps for
  kilogram and litre units. Quick adjustments remain `100` for `g`/`ml`, `0.25` for `kg`/`l`, and
  `1` for other units.
- `storage_zone` must match an existing zone. Create a zone before creating items.
- Standardized inventory records reference `pantry_standard_items`; their catalog name, category, and unit override free-form values and one definition can be assigned to multiple zones.
- `standardized_only` zones reject free-form records, `freeform_only` zones reject standardized records, and `universal` zones accept both. Existing zones default to `universal`; policy changes are blocked while incompatible records remain.
- Editing a standardized definition propagates its name, category, and unit to every linked inventory record. Referenced definitions cannot be deleted.
- Zone names are unique case-insensitively.
- Renaming a zone updates assigned item `storage_zone` values in the same transaction.
- Deleting a zone fails if any pantry items still reference it.
- Shopping item optional metadata is intentionally flexible: `amount`, `unit`, `details`, and `notes` can be empty.
- Budget amounts must be non-negative where zero is meaningful and positive for transactions/contributions.
- Budget frequencies are `monthly`, `yearly`, `semiannual`, `quarterly`, and `one_time`.
- `due_day` is 1–31. Months with fewer days clamp the occurrence to their last calendar day.
- `auto_book=true` changes a due recurring occurrence from planned to paid once its date is today or earlier. Income categories count as received revenue; all other category kinds count as used costs.
- Budget period updates accept a custom `start_date` between the adjacent cycles' starts. The selected `YYYY-MM` names the cycle's ending month, and the end is derived dynamically from the following month's start.
- Subcategories can only be assigned to root categories, must use the same `kind` as their parent, and a category cannot be its own parent.
- Category setup accepts monthly, quarterly, semiannual, or yearly billing periods. The entered category amount is normalized into the monthly budget share, so CHF 300 yearly contributes CHF 25 per month to parent rollups and dashboards.
- Category deletion is blocked while child categories, transactions, or budget items reference it.
- A creditor payment must reference an existing category and cannot exceed its outstanding amount.
- Reserve accounts are optional links on manual transactions and recurring rules. Savings-category links are always credits; use an expense category for annual bills that debit the account. Planned and cancelled entries do not affect its balance.
- Receipt parsing alone never creates a transaction; only the confirmation endpoint does.
- Deleting a confirmed receipt transaction returns the receipt to `parsed`. Deleting a creditor-payment transaction restores the creditor’s open balance.
- A motorized vehicle reuses complete acquisition date/odometer values, or the lease contract's start date/odometer for leased vehicles. Existing manual initial readings take precedence and their stored histories are not rewritten. Missing start values remain manual (never assumed zero); known values are prefilled. Automatic baselines are derived without adding synthetic history entries or writing on GET. Every later individual fuel/charging entry requires a chronological, non-decreasing odometer and contributes its delta to mileage; periodic electricity totals do not. A manual initial reading cannot be deleted while such progress entries exist. Analysis excludes time before ownership/lease start; see `tests/vehicles-mileage-baseline.test.ts` for boundary and compatibility coverage.
- Mileage period analysis attributes each entry's derived distance delta to its recorded date. Optional `from`/`to` bounds are inclusive; reversed bounds are rejected. Daily and monthly averages divide the selected distance by the inclusive calendar span, including days without an entry.
- Vehicles with `none` or `human` energy retain repeatable odometer-or-distance tracking because they have no fuel/charging workflow. A history cannot mix those two manual modes.
- Energy units must match the carrier (`kwh` for electric, `kg` for CNG/hydrogen, and `l` for petrol/diesel/LPG); `other` accepts any supported unit.
- Plug-in hybrid/electric vehicles accept editable electricity totals with month, half-year, year or custom inclusive dates in `vehicle-periodic-energy-form.tsx`. Enter only the vehicle-attributed kWh/CHF, never household totals. These entries need no initial odometer, never advance mileage and contribute exactly once to vehicle/fleet costs and cost/km. Known zero cost is allowed; missing cost is rejected.
- Electricity periods cannot overlap other periods or any individual electricity entry (including zero-cost entries) of the same vehicle, on creation or correction. Fuel entries may coexist and adjacent non-overlapping periods are allowed. Per-vehicle transaction row locks serialize checks/writes/deletes; nothing is replaced automatically. Entry kind cannot be converted in place.
- Any periodic electricity entry suppresses electricity full-fill consumption estimates for that vehicle because unrecorded/free charging may make kWh totals incomplete; fuel consumption remains independent. The UI labels periods separately and explains this limit. Free charging need not be logged separately. Quantities remain exact recorded amounts, not a claimed complete electricity-consumption total.
- Vehicle event types are `service`, `repair`, `cleaning`, `modification`, and `insurance`. Cleaning scope is interior/exterior/both; modification status is active/replaced/reverted. Insurance premiums are itemized costs and therefore participate in the shared vehicle-cost basis. Event totals are always derived from their itemized Rappen costs.
- Creating or editing a vehicle event requires a non-blank cost-item description for every entered amount, including explicit zero. The shared form blocks submission, identifies and focuses the first invalid row, and preserves the draft; only completely unused rows are omitted. Named items with no amount retain the existing zero-cost behavior. Regression coverage is in `tests/vehicles-events-ui.test.tsx`.
- Any event may link one protected same-vehicle invoice or receipt. Only service events accept a next due date/odometer; the latest service is due when either threshold is reached. Event deletion cascades schedules and links, while document deletion leaves the event intact.
- Vehicle OCR output is untrusted input. Recognition creates only an editable draft; it never creates an event or cost. Only an explicit confirmation atomically creates one service/repair/cleaning event and its positions. Confirmed drafts are immutable and cannot be confirmed twice. `MONURA_VEHICLE_OCR_URL` may point to a self-hosted HTTP(S) multipart adapter returning `{text, confidence}`; pasted recognized text works without an adapter.
- Tire types are summer, winter, all-season, and offroad. Only one set may be mounted per vehicle; removal cannot precede its mounting date or odometer. Warnings trigger at the configured expected distance and at six years of age.
- Only `leased` vehicles accept a lease contract, and each vehicle has at most one. Due payments occur on the contract start and each selected calendar interval through the end date. Annual distance limits are prorated by contract days using 365.2425 days/year; projections compare average distance since contract start with the full term. Accrued payments participate in cost/km.
- Mileage and energy quantities accept at most three decimals and are stored as integer metres/milliunits. Vehicle money accepts two decimals and is stored as integer Rappen.
- Fleet cost/km is the sum of every vehicle's derived costs divided by the sum of their tracked distances. The fleet summary reads each source of truth and never persists a second copy of a cost.

## UI Architecture

`components/monura-app.tsx` is a small authenticated shell. It owns session/module metadata,
theme, launcher/navigation state, and hash canonicalization, then delegates the active workspace to
`components/modules/module-host.tsx`. Module entries are dynamically imported and only the active
entry is mounted, so an inactive module performs no data requests. Disabled or unknown hashes fall
back to Home; legacy `#alerts` and `#zones` hashes still resolve into Pantry when Pantry is enabled.

Each module owns its server snapshots, forms, loading/error/retry state, mutations, and toast state.
Changing the active module unmounts the previous entry. `ModuleErrorBoundary` contains unexpected
render failures to that module rather than replacing the shell or another module.

Modules:

| Module | Behavior |
| --- | --- |
| `home` | Launcher cards for the other workspaces. |
| `pantry` | Inventory and Zones subviews. Inventory contains stats, filters, the prioritized expired/expiring/low-stock alert rail, item cards, a zone-policy-aware add/edit drawer, and consume/restock actions. Zones contains zone create/edit/delete, summary cards, acceptance-mode controls, and the standardized item catalog. |
| `planning` | Standalone shopping-list and item CRUD. It only requests Planning APIs. When both Pantry and Planning plus `pantry-planning` are enabled, its optional extension slot mounts the Pantry-owned restock pressure and expiry timeline. |
| `budget` | Standalone `BudgetApp`: monthly current/target plan, category setup, separate cost/revenue entry, dated automatic rules, category progress, goals, creditors, exports, and receipt drafts. |

`lib/client/api-client.ts` provides the shared JSON fetch behavior: a `401` redirects to
`/login?next=<current path + search + hash>`. Successful mutations refresh only data owned by the
same module. The Pantry/Planning extension similarly refreshes only its Pantry projection.

- The pantry item editor disables credential autofill and marks all fields as non-credential data so
  password managers do not mistake pantry item names for usernames.
- The Zones subview places the reusable standardized-item catalog directly below the Storage zones banner, before the zone editor/registry, and manages each zone's accepted item type. The item drawer switches between catalog selection and free-form fields, constraining the choice for standardized-only and free-form-only zones.
- The compact shared top bar uses inline module navigation on wide screens and a 3x3 launcher
  menu below `900px`; it is in normal document flow on small screens. Account, sign-out, and theme
  controls are grouped in a profile menu. The optional shell Pantry action appears only in Pantry.
- `components/ui/editor-drawer.tsx` provides native modal dialogs for Pantry, Vehicles, and Budget
  entry/salary/receipt forms, including focus management, Escape, focus restoration, and scroll locking.
  Vehicle identity/acquisition details are optional expandable groups; save/cancel actions stay reachable.
- Pantry uses one inventory search with zone/category filters, compact statistics, and expandable
  priority details after the stock list. An unconfigured pantry prioritizes creating its first zone.
- `app/workspace.css` owns the current compact presentation and light/dark surface/action tokens.
  Space-separated RGB variables must use slash alpha (`rgb(var(--ink-rgb) / 0.3)`), never mixed commas.
  The actual Keycloak login additionally loads `css/compact.css` and shows only the sign-in task.

### Budget Module Details

- Budget is organised into Overview, Transactions, Recurring rules, Reserves, Annual overview,
  and Settings using keyboard-accessible `components/ui/workspace-tabs.tsx`. Switching these views
  preserves local form state and does not load another module. Remaining budget leads the summary;
  period start/category setup/exports live in Settings, and annual controls in Annual overview.
- Add transaction, Record salary, and Import receipt open modal editors from the module header.
  The selected ending-month salary-cycle calculation is unchanged, with previous/next month controls
  and a human-readable exact date range.
- `lib/client/shell-navigation.ts` registers the top-level Pantry, Planning, Budget, and Vehicles workspaces. Alerts and Zones are Pantry-owned views, so they do not appear in the launcher or top module pills.
- `components/modules/module-host.tsx` only mounts `BudgetApp` while Budget is active, avoiding budget fetches in every other workspace.
- `/budget` is compatibility-only and redirects to `/#budget`.
- Budget initialization is serialized per database pool with a `WeakMap` promise so parallel first-load API requests only run the one-time legacy cleanup and rule migration once.
- The dashboard displays the selected `YYYY-MM` month and either the `current` or `target` category plan. The collapsible annual overview uses a separate `YYYY` selector plus a persisted, application-wide start-month setting and covers the same salary-cycle month calculations from that start month through December of the selected year. Yearly category plans retain their full annual target in annual totals and category rollups even when the overview starts mid-year, while monthly rows and category copy keep the normalized monthly allocation. Its monthly rows retain credits into linked reserve accounts and show budget balance as the planned monthly expense budget minus paid expenses, independent of actual income. Its annual totals and category rollups exclude reserve-account credits.
- The monthly summary's remaining budget is the expense plan minus paid expenses. Extra income affects received income and cash balance data, but never increases the displayed expense budget remaining.
- A paid annual invoice in a category with a `yearly` plan is an annual-reserve settlement. It remains in the dated transaction ledger but does not increase that month's paid expenses, category actuals, or actual balance; the annual overview adds the full settlement back to the matching category and totals so it shows the annual budget variance. Credits into linked reserve accounts remain visible in the monthly Budget vs. Actual view, the annual overview's per-month rows, and the account balance, but are excluded from annual totals and category rollups; the eventual linked debit for the bill is counted instead. The annual overview header uses this budget variance, not cash balance.
- Budget copy, notifications, form options, generated transaction metadata, month names, and CHF
  formatting use English with the `en-CH` locale. Known German payment-method values from existing
  records are displayed with English labels.
- The budget starts empty and offers an optional inline setup card on Overview, without opening a browser confirmation on module entry. Newly imported recommended categories use English labels and zero-value current/target plans, never add transactions, recurring rules, goals, or creditors. The manual "Add recommended categories" action remains inside Budget structure in Settings while no categories exist. Updates do not rename existing user categories.
- Budget setup groups all categories into Income and Expense sections; savings and liabilities are shown with expenses. Each primary/root category has a collapsed box whose header shows its type and subcategory count. Opening it reveals a compact primary-category editor followed by the existing full-size cards for its assigned subcategories.
- Root categories drive dashboard summaries; transactions booked into subcategories roll up into their parent budget line. The Budget vs. Actual panel keeps root categories visible by default and exposes each root's subcategory budget/actual status through an expandable detail section.
- Root category budgets are derived from the sum of their subcategory plans for both current and target scenarios. Roots remain directly editable only while they have no subcategories.
- Subcategory budgets can be entered with a billing period. Category rollups and dashboards use the normalized monthly share of each subcategory.
- Budget mutations re-read the monthly dashboard, annual overview, categories, rules, and transactions without toggling the blocking Budget loading state. The initial month/scenario/year load still uses the loading state, but saves use `refreshAfterMutation()` so open setup groups and adjacent category inputs stay usable during batch edits.
- A selected month names the ending month of a salary cycle, defaulting to the prior month's 25th through the selected month's 24th. Each month can override its exact start date; changing the next month also adjusts the prior month's end.
- The salary card can optionally use the entered salary receipt date as the selected budget month’s start.
- Reserve accounts appear beside annual goals. Link a recurring transfer as a credit and an annual bill as a debit to track the money held for annual expenses.
- Each reserve-account card shows the planned transfer for the selected salary-cycle month, summed from its due recurring credit rules. Its opening balance can be edited after creation; manual movements and linked debits affect the current balance but not this planned-transfer target.
- `ensureBudgetMonth()` lazily creates due recurring transactions. The unique occurrence key `<budget_item_id>:<YYYY-MM>` makes generation idempotent. Automatic posting is evaluated whenever that month is loaded; there is no background scheduler.
- Rules can target a day of month. Automatic cost rules become paid/used on or after that date; automatic income rules become received revenue. Non-automatic rules remain planned until manually marked paid/received.
- Active recurring rules are shown as compact, transaction-style cards with distinct income/expense accents and a maximum of 10 rules per page. Pagination controls appear below the cards when more than 10 rules exist. Pressing `Edit` expands the selected card into a responsive editor for name, category, amount, frequency, payment method, due day, start/end dates, reserve-account linkage, and automatic posting without requiring horizontal scrolling.
- Monthly transactions use the same compact card and 10-entry pagination ceiling as recurring rules, keeping both side-by-side panels at the same bounded height. Category reassignment stays collapsed until requested, then expands inside the selected card without widening the panel.
- Monthly transactions can be filtered together by primary/root category, payment method, and exact transaction date. Selecting a primary category includes bookings assigned directly to it and to any of its subcategories; changing or clearing filters resets transaction pagination and closes the category editor.
- Manual entry has an explicit Costs/Revenue switch and only offers categories of the corresponding kind. Salary is therefore revenue and never contributes to `spentRappen`.
- The salary card records income against the currently selected active income category and shows how much has already been received in that category during the selected month.
- Recurring rules can be reassigned to a different category, and visible transactions can be re-linked to another compatible category from the UI.
- Every visible booking has an `Entfernen` action. Manual/receipt bookings are deleted; recurring bookings are cancelled for that occurrence so their rule can continue in later periods.
- Receipt support currently parses pasted or uploaded `.txt` OCR output. Image/PDF OCR execution and binary receipt persistence are not implemented. The UI states this limitation and still enforces manual confirmation.
- Exports are authenticated downloads from `/api/budget/export` as JSON or CSV.

## Auth And Keycloak

Config lives in `lib/server/config.ts` and environment variables.
`instrumentation.ts` validates the same HTTPS requirements inside Next, while
`scripts/validate-runtime-config.mjs` is the fail-fast guard used by `npm start` and the standalone
Docker entry point.

| Variable | Default |
| --- | --- |
| `MONURA_KEYCLOAK_URL` | `https://keycloak.snadro.ddns.net` |
| `MONURA_KEYCLOAK_INTERNAL_URL` | Same as external URL unless set |
| `MONURA_KEYCLOAK_REALM` | `monura` |
| `MONURA_KEYCLOAK_CLIENT_ID` | `monura-web` |
| `MONURA_KEYCLOAK_REDIRECT_URI` | `https://monura.snadro.ddns.net/auth/callback` |
| `MONURA_KEYCLOAK_DIRECTORY_CLIENT_ID`, `MONURA_KEYCLOAK_DIRECTORY_CLIENT_SECRET` | Empty; optional separate server-only read client for `/admin`. Never reuse browser credentials or commit real values. Setup: `docs/household-administration-ui.md`. |

Keycloak realm and theme:

| Area | Files | Notes |
| --- | --- | --- |
| Realm import | `keycloak/realm/monura-realm.json` | HTTPS-only realm `monura`, public client `monura-web`, PKCE S256, and no bundled users or passwords. |
| Theme | `keycloak/themes/monura/login/*` | Custom login FTL, CSS, theme toggle JS, and icons. Mounted by Docker Compose. |

The app cookie is `monura_session`, `httpOnly`, and `sameSite=lax`. It is always `Secure` in
production and is also secure whenever the configured redirect URI is HTTPS. Server startup rejects
non-HTTPS public Keycloak or callback URLs in production.
The custom Keycloak form explicitly marks the form and username/password controls as credential fields,
keeping password-manager semantics limited to the actual login UI.

## Android Client

The native client under `android-app/` intentionally contains no duplicate pantry or budget logic. It
hosts the responsive Next.js application in a secured `WebView`, including the normal Keycloak
redirect flow.

- The documented public URL is pre-filled, and the user can enter another Monura instance.
- The URL is held in activity memory only; there are no preferences, native databases, analytics, or
  offline data.
- Authentication cookies exist only while the in-app WebView session is active. Cookies, cache, form
  data, and WebView storage are cleared at startup, when changing servers, and during normal teardown.
- All instances must use HTTPS. The Android network policy rejects cleartext traffic for every host.
- Non-web URL schemes, mixed content, file access, popups, untrusted TLS certificates, backups, and
  screenshots are blocked.
- Receipt files use Android's document picker. Explicit budget exports stream to a user-selected
  external document and are not retained in app storage.
- The Android APK contains only the WebView shell. Responsive UI changes come from the deployed
  Next.js service; rebuild/restart `monura` with `docker compose up -d --build monura`, then relaunch
  or clear the Android WebView data if an old stylesheet remains cached.

The default Android endpoint and the public Monura/Keycloak configuration use HTTPS.

## Database And Docker

Database config in `lib/server/config.ts`:

| Variable | Default |
| --- | --- |
| `MONURA_DB_HOST` | `localhost` |
| `MONURA_DB_PORT` | `5432` |
| `MONURA_DB_NAME` | `monura` |
| `MONURA_DB_USER` | `monura` |
| `MONURA_DB_PASSWORD` | `monura` |
| `MONURA_DB_SSLMODE` | `verify-full` by default, `disable` in isolated Compose networks |
| `MONURA_DB_CONNECT_TIMEOUT` | `10` |
| `MONURA_DB_DSN` | Empty; if set, overrides host/port/name/user/password |
| `MONURA_VEHICLE_OCR_URL` | Empty; optional self-hosted invoice OCR endpoint |
| `MONURA_VEHICLE_OCR_TOKEN` | Empty; optional Bearer token for the OCR endpoint |
| `MONURA_VEHICLE_OCR_TIMEOUT_MS` | `20000` |

Remote database TLS accepts only `verify-full`; certificate validation is never bypassed. A DSN may
use `sslrootcert` for a private CA. `disable` must be explicit and is reserved for local or isolated
container networks.

`docker-compose.yml` starts:

| Service | Purpose |
| --- | --- |
| `monura` | Next standalone server on container port `8000`. |
| `monura-db` | PostgreSQL 16 app database. |
| `keycloak` | Keycloak 25.0.6, realm import, mounted Monura theme. |
| `keycloak-db` | PostgreSQL 16 Keycloak database. |

The root `docker-compose.yml` is the development/local configuration and must not be exposed as-is
on a public server. It requires non-empty database and Keycloak administrator credentials from a
gitignored `.env`, uses HTTPS public endpoints, and imports no demo application user. Production
deployment is created by `installation/install.sh` as a standalone Compose project. By default the
installer asks for `/srv/docker` as the Docker base directory and writes the deployment to
`/srv/docker/compose/monura`:

- `compose.yml` is generated there as the complete production stack.
- `.env` stores runtime configuration and generated secrets, mode `0600`.
- `deployment-info.txt` stores URLs, domains, proxy targets, paths, and commands without usernames
  or passwords.
- `initial-credentials.txt` stores the generated initial credentials, mode `0600`.
- `installation/.runtime/deployment.env` is only a pointer back to the active compose directory so
  status, module lifecycle, update, backup, and restore scripts can find the deployment.

First installation accepts an interactive module selection or `--modules <csv>`. The authoritative
`MONURA_ENABLED_MODULES` value is a canonical non-empty subset of `pantry,planning,budget,vehicles` stored in
the private deployment `.env`; missing legacy configuration means the pre-Vehicles three-module set. `installation/modules.sh`
lists, enables, disables, re-enables, and explicitly purges one disabled module. Enable/disable
atomically persist the selection and recreate only the `monura` service; disable preserves schema,
ledger entries, and rows. The Pantry/Planning extension is recomputed from the effective set and is
present only when both owners are enabled. Core and Keycloak are never lifecycle targets.

Purge requires a disabled target, prints the allowlisted owned-table/existence/row-count/migration
plan, stops only the app, creates a fresh verified full backup, replans, and requires either exact
`PURGE <module>` input or the exact automation flag
`--confirm-purge-module-data=<same-module>`. The hashed backend plan prevents stale execution and
drops no Core/Keycloak data. Maintenance scripts share an atomic-directory PID/token lock and an
atomic stage journal; `status.sh` reports the journal and configured/running module mismatch.

Current-format backups are atomically published only after custom-archive checks and strict SHA-256
verification; they contain a manifest with the canonical module selection and a `COMPLETE` marker.
Restore validates checksums and both archives plus current-format metadata before stopping app
services, then persists the backed-up selection before startup. Legacy backups default to all
modules. Update holds the same lock, creates a verified backup, and preserves the configured
selection across `git pull` and rebuild. See `installation/README.md` for exit codes, interruption
recovery, rollback, and the required Planning-only through all-modules acceptance sequence.

The installer supports three proxy layouts: Nginx installed directly on the Docker host, Nginx on
another host connecting to published Docker-host ports, or Nginx/Nginx Proxy Manager running in
Docker on this host. Host/external Nginx mode uses `MONURA_BIND_ADDRESS` plus the selected Monura
and Keycloak ports; Docker proxy mode publishes no host ports and joins Monura and Keycloak to the
existing proxy network. Backups are stored under the active compose directory's `backups/` folder.

The Dockerfile copies the active Next source plus startup instrumentation into the build and adds
the runtime-validation scripts to the standalone image. It does not include legacy `backend/` or
`frontend/`.

## Tests

Use this routing map before changing module lifecycle behavior:

| Concern | Primary tests |
| --- | --- |
| Configuration, manifests, all 15 selections | `tests/module-config.test.ts`, `tests/modules-route.test.ts`, `tests/module-shell.test.tsx` |
| Browser navigation, hashes, request isolation, integrations, both Pantry/Planning orders | `tests/module-ui-network.test.tsx`, `tests/planning-ui-crud.test.tsx`, `tests/pantry-planning-extension.test.tsx` |
| API ownership, auth-first guards, disabled 404s, lazy backends | `tests/module-route-enforcement.test.ts`, `tests/module-route-guards.test.ts`, `tests/module-backend-boundaries.test.ts` |
| Owned schemas, idempotence, disabled data, pending re-enable migrations, purge | `tests/module-migrations.test.ts`, `tests/postgres-module-migrations.test.ts`, `tests/module-migration-checksums.test.ts` |
| Core household foundation, identity/module policies and authorized DB contexts (not integrated application tenancy) | `tests/core-household-migrations.test.ts`, `tests/household-policy.test.ts`, `tests/household-context.test.ts`, `tests/postgres-core-household-migrations.test.ts`, `tests/postgres-household-context.test.ts` |
| Admin/domain separation, explicit self-enrolment, last-admin protection, operator recovery and atomic auditing | `tests/core-administration.test.ts`, `tests/instance-admin-cli.test.ts`, `tests/postgres-core-administration.test.ts`, plus `tests/postgres-household-context.test.ts` |
| Signed OIDC, browser-bound login, household selection, session revisions/refresh/logout, no domain prefetch | `tests/oidc-household-login.test.ts`, `tests/household-sessions.test.ts`, `tests/auth-development-state.test.ts`, `tests/household-access-ui.test.tsx`, `tests/api-client.test.ts`, plus `tests/postgres-household-context.test.ts` |
| Admin UI/API, empty households, read-only directory, pre-login assignments, stale forms, atomic rollback and concurrent edits | `tests/household-administration-api.test.ts`, `tests/keycloak-directory.test.ts`, `tests/household-administration-ui.test.tsx`, `tests/household-access-ui.test.tsx`, `tests/postgres-core-administration.test.ts` |
| Real installer orchestration through a deterministic Docker/Git boundary | `tests/installer-module-lifecycle.test.ts`, `tests/installer-operations.test.ts`, `tests/module-maintenance-cli.test.ts` |
| HTTPS, Keycloak, cookies, headers, authenticated errors, credentials | `tests/security-regressions.test.ts`, run explicitly in Planning-only and all-module modes |
| Module business rules and CRUD | `tests/monura-service.test.ts`, `tests/planning-ui-crud.test.tsx`, `tests/budget-service.test.ts` |
| Vehicles CRUD, mileage period analysis, correction flows, fuel/charging, technical data, scheduled/itemized service/event history with document links, tires, protected documents/vignettes, review-only invoice OCR, leasing, and cost/km | `tests/vehicles-service.test.ts`, `tests/vehicles-activity-ui.test.tsx`, `tests/vehicles-events-ui.test.tsx`, `tests/vehicles-technical-ui.test.tsx`, `tests/vehicles-tires-ui.test.tsx`, `tests/vehicles-documents-service.test.ts`, `tests/vehicles-documents-ui.test.tsx`, `tests/vehicles-ocr-ui.test.tsx`, `tests/vehicles-leasing-service.test.ts`, `tests/vehicles-leasing-ui.test.tsx`, plus the shared module migration, route-guard, boundary, installer, and UI-network suites |

Coverage includes:

- Core household-schema restarts, no automatic identity/admin/household grants, separate assignments,
  migration checksum/schema drift detection, real PostgreSQL atomic rollback/concurrent startup and
  preservation during module purge. This does not yet cover tenant-isolated module access.
- Runtime schema creation via `pg-mem`.
- Exact owned-schema and authenticated manifest coverage for all 15 non-empty module combinations,
  including idempotent PostgreSQL restarts and pending migration application only on re-enable.
- Executed installer lifecycle, invalid-config recovery, target rollback, update selection retention,
  verified backup/restore of disabled data, and backup-confirmed single-module purge.
- Exact enabled/disabled navigation, direct hashes, browser request ownership, server-side 404s, and
  both Pantry/Planning activation orders while Planning data remains usable.
- Item creation, update, filtering, expiry/low-stock derivation.
- Standard pantry unit options, unit-specific input/adjustment steps, and three-decimal quantity preservation.
- Zone existence requirement, rename propagation, delete guard.
- Standardized Pantry item reuse across zones, zone acceptance-mode enforcement, definition propagation/delete guards, and incompatible zone-policy transition guards.
- Shopping list and item creation/update/delete/counts.
- Auth config, PKCE/state/nonce, signed OIDC claims, stable identity, 0/1/multiple households, selection/revision/CSRF and refresh/logout/restart behavior.
- Production HTTPS enforcement, secure-cookie behavior, verified PostgreSQL TLS, generic 500
  responses, hardened browser headers, and demo-credential regression checks.
- Empty-budget bootstrap without legacy seeded demo data.
- User-defined category hierarchy, roll-up behavior, and recurring-rule relinking.
- Idempotent recurring-month generation and paid-spending aggregation.
- Due-day generation, automatic posting, and separation of manual/automatic revenue from costs.
- Creditor payments with explicit category assignment and balance restoration when the generated booking is deleted.
- Default and overridden salary-cycle boundaries, including derived end dates.
- Annual reserve settlements: a CHF 2,000 paid yearly invoice against a CHF 1,860 plan leaves July's monthly spending unchanged and reports a CHF 140 annual overrun.
- Reserve-account credits remain visible in monthly Budget vs. Actual and the annual overview's per-month rows, whose budget balance uses planned expenses rather than actual income. Annual totals and category rollups exclude those deposits and include the final linked bill debit.
- Receipt draft isolation, explicit confirmation before transaction creation, and restoration to draft when its booking is deleted.
- One-time motor-vehicle odometer baselines, Energy-derived chronological mileage progress, non-energy distance-mode isolation, recalculated mileage summaries and selectable-period averages, correction flows, exact energy costs, unit validation, and full-fill consumption.
- Periodic electricity validation, exact cost integration, unchanged mileage, overlap boundaries and corrections, v8 data preservation, and UI presets/CRUD/draft retention (`tests/vehicles-periodic-energy.test.ts`, `tests/vehicles-activity-ui.test.tsx`). `tests/postgres-vehicles-periodic-energy.test.ts` uses an isolated schema to verify migration/restart constraints and concurrent overlap prevention when `MONURA_TEST_DATABASE_URL` is set.
- English-only Budget UI/locale regression coverage, including the empty-budget prompt, collapsed
  Income/Expense and primary/subcategory setup hierarchy, paginated recurring-rule cards, transaction filtering, non-blocking mutation refreshes, and password-manager form-semantics checks.

Run `npm test` after service, auth, DB, route, or type changes. If subprocesses are sandbox-blocked, obtain permission and rerun rather than removing assertions. Run `npm audit` after dependency changes and report existing findings; a passing build does not establish dependency safety. Run `npm run build`. Update the local Docker test instance only when deployment is explicitly requested and the branch is deployable; the #57 checkpoint is deliberately not ready for that.

Legacy Python tests mirror many service behaviors under `backend/tests/test_app.py`. They are not run by `npm test`.

## Legacy Implementation

The repository still contains an older Python/static implementation:

| Area | Files | Notes |
| --- | --- | --- |
| Python backend | `backend/app.py`, `backend/db.py` | Threading HTTP server, duplicated auth/session/service/API logic, PostgreSQL via `psycopg`, SQLite path for tests. |
| Static frontend | `frontend/index.html`, `frontend/main-app.js`, `frontend/renderers.js`, `frontend/helpers.js`, `frontend/styles.css`, `frontend/login.*` | DOM-rendered version of the same modules and API usage. |
| Python deps | `requirements.txt` | `psycopg[binary]>=3.1,<4`. |

Treat this as legacy unless requested. If a task explicitly requires parity across both runtimes, update the TypeScript path first, then mirror the relevant behavior into `backend/` and `frontend/`, and run both JS and Python tests.

## High-Value Editing Guidance

- For pantry business rules, edit `lib/server/modules/pantry/service.ts` and update `tests/monura-service.test.ts`.
- For planning business rules, edit `lib/server/modules/planning/service.ts` and the relevant module/service tests.
- For budget business rules, edit `lib/server/modules/budget/service.ts` and update `tests/budget-service.test.ts`.
- For API shape, update `lib/types.ts`, service functions, route handlers, and UI fetch/mapping code together.
- For auth behavior, follow `docs/household-authentication.md` and edit the auth/OIDC/Core session helpers; sessions are process-local maps.
- For shared shell/module navigation, edit `components/monura-app.tsx`, `components/modules/module-host.tsx`, and `lib/client/shell-navigation.ts`. Module-only UI belongs below `components/modules/<module>/`; keep cross-module projections in an explicitly gated integration component.
- For visual changes, use `app/globals.css`; Keycloak theme has separate CSS under `keycloak/themes/monura/login/resources/css/monura-login.css`.
- For new persistent fields, append an immutable migration to the owning module, then update row mappers, validators, shared types, tests, and any form state.
- For budget schema additions, preserve Rappen storage, salary-cycle period boundaries, lazy/idempotent month generation, and current/target scenario separation.
- Do not edit generated `.next/`, `node_modules/`, or Docker volumes.

## Common Pitfalls

- Household Core/Auth is a foundation checkpoint. Sessions are household-aware; existing modules and
  files are not converted and their legacy HTTP access is blocked. Do not treat pure policies as authenticated guards. The transaction
  path requires a trusted server session snapshot and an explicit `MONURA_HOUSEHOLD_DB_ROLE`, rejects
  unconverted schemas and blocks ordinary privileged pool access within domain callbacks. Follow
  `docs/household-access-boundary.md`, `docs/instance-administration.md` and `docs/household-authentication.md`;
  #56/#57 are implemented, but #58–#64 and dependency remediation precede release.
- On Node 26, the full jsdom suite needs `NODE_OPTIONS=--no-experimental-webstorage` to avoid the
  native WebStorage conflict. Optional PostgreSQL suites require a disposable `MONURA_TEST_DATABASE_URL`;
  use serial files and a 30-second test timeout when sharing that database's migration advisory locks.
- `items.storage_zone` is denormalized text. A zone rename has explicit code to propagate the new name to items.
- Deleting a zone is intentionally blocked while items reference it.
- Pantry fetches all items and filters them locally, even though `/api/items` also supports query filters.
- Auth callbacks depend on in-memory pending state. Restarting the server during login invalidates the callback.
- Multi-instance deployment would need external shared session storage before scaling.
- `GET /api/auth-config` is public so `/login` can render and redirect.
- `PUT` handlers are aliases of `PATCH` for item, zone, shopping list, and shopping item updates.
- Budget data is currently application-wide, matching the existing single-household design; tables do not contain a Keycloak user/owner column.
- Budget readiness is cached for the lifetime of a database pool. After an out-of-band SQL reset or manual edits to `budget_settings`, restart the app process before relying on the one-time cleanup or rule migration again.
- The current budget flow assumes user-managed setup. Without at least one active income category, the salary entry flow cannot post; without at least one active non-income category, receipt confirmation and creditor-payment posting cannot proceed.
- Recurring rows are planned by default. Marking them paid moves costs into actual spending or income into actual revenue.
- Exception: recurring rules with `auto_book=true` become paid automatically when their due date is reached and the month is processed.
- Automatic posting is request-driven, not cron-driven. A transaction is advanced when the dashboard or transaction list loads that month.
- Revenue is determined by `budget_categories.kind = 'income'`; do not infer it from a rule or transaction name.
- Budget month filters use `budget_periods`, not calendar-month boundaries. A July period may include transactions from late June through late July.
- Do not hard-delete recurring occurrences from the UI: they would be regenerated from their rule. Set their status to `cancelled` for that period instead.
- Annual, semiannual, and quarterly items generate their full cash amount in the due month, while category plans use normalized monthly budget amounts.
- Budget money DTOs use integer `*Rappen` fields. Do not perform financial persistence with floating-point CHF values.
- Vehicle types are `car`, `motorcycle`, `bicycle`, `motorhome`, `expedition_vehicle`, `caravan`, and `trailer`; ownership is `owned` or `leased`. Acquisition cost input is CHF to two decimals and persistence/DTO output uses Rappen.
- `/budget` redirects to `/#budget`; the actual Budget UI is mounted by the active-module host within `MonuraApp`.
- The receipt parser is not an image/PDF OCR engine. It requires OCR text and must not create expenses before explicit confirmation.
- PowerShell treats `[id]` as a wildcard pattern. Use `-LiteralPath` when reading files in bracketed route directories.
