# Working in Monura

## Runtime and starting point

- The active app is the root Next.js App Router + TypeScript application, backed by
  PostgreSQL and Keycloak. The UI is English; money is stored as integer Rappen.
- Start with the task's row below. Read detailed references only for the affected
  contract; `CODEX_CONTEXT.md` is an optional index, not a required full-repository read.
- Read `docs/feature-checkpoint.md` before household/module integration or deployment:
  all five domain modules use validated household contexts; login/selection and Home
  remain Core-owned. See `docs/planning-acceptance.md` for the recipe-planning release.
- `backend/` and `frontend/` are retained legacy implementations. Work in the root
  application unless a task explicitly asks for legacy parity. Android is a WebView client.

## Task map

| Task | Start here | Focused checks / documentation |
| --- | --- | --- |
| Household login/session/access | `lib/server/auth.ts`, `oidc.ts`, `households/`, `components/household-access.tsx` | `npm run test:core`; `docs/household-authentication.md`, `docs/household-access-boundary.md` |
| Instance/household administration | `lib/server/core/`, `app/api/admin/`, `components/household-administration.tsx` | `npm run test:core`; `docs/instance-administration.md`, `docs/household-administration-ui.md` |
| Pantry | `lib/server/modules/pantry/`, `components/modules/pantry/`, `lib/client/pantry-helpers.ts` | `npm run test:pantry` |
| Planning / procurement | `lib/server/modules/planning/`, `components/modules/planning/`, `lib/quantities.ts` | `npm run test:planning`; `docs/planning/recipe-meal-planning-contract.md`, `docs/planning-acceptance.md`; Recipes UI/services have their own rows below |
| Recipes registration / extraction | `lib/server/modules/recipes/`, `app/api/recipes/`, `lib/server/core/operator-recipes-handover.ts` | `npm run test:recipes`; `docs/planning/recipes-module-api.md`, `docs/planning/recipes-module-contract.md`, `docs/planning/recipes-module-handover.md`; real PostgreSQL for owning schema/access changes |
| Recipes stock / procurement integration | `lib/server/households/coordination.ts`, `lib/server/integrations/recipes*.ts`, owning module integration services | `docs/planning/recipes-module-integrations.md`; real PostgreSQL/HTTP concurrency tests, module-network and browser checks |
| Recipes UI / week plan | `components/modules/recipes/`, `components/modules/module-host.tsx` | `npm run test:recipes`, `npm run test:recipes:browser`; `docs/planning/recipes-module-ui.md`; shared module network/workspace tests |
| Budget | `lib/server/modules/budget/`, `components/modules/budget/` | `npm run test:budget`; `docs/reference/budget.md` |
| Vehicles | `lib/server/modules/vehicles/`, `components/modules/vehicles/` | `npm run test:vehicles` |
| Shared module shell/configuration | `lib/modules/`, `scripts/module-config.mjs`, `components/modules/module-host.tsx`, `components/monura-app.tsx` | Module boundary/network tests; `docs/module-frontend-boundaries.md`, `docs/module-backend-boundaries.md` |
| API/DTO/schema contract | Owning `app/api/` route, module service, `lib/types.ts`, owning migrations | `docs/reference/api.md`, `docs/reference/data-model.md`, `docs/reference/validation.md`; `npm run test:postgres` |
| Styling and editors | `app/globals.css`, then `app/workspace.css`, `components/ui/` | Workspace/autofill/UI tests; `docs/workspace-design.md` |
| Deployment/module lifecycle | `installation/`, `scripts/module-maintenance.ts` | `npm run check:installer`; installer tests; `installation/README.md` |
| Observability coverage / measurement contract / operating decisions | `docs/observability/`, `scripts/check-observability.mjs` | `npm run check:observability`; update route/action/owner and non-HTTP surfaces, then `npm run observability:matrix`; #99 choices live in `decisions.md` / `decisions.json`, not runtime configuration |
| Android or Keycloak theme | `android-app/README.md` or `keycloak/themes/monura/login/` | Owner's README and security/UI regression tests |

## Commands

- Use Node 24 (`.nvmrc`, Docker and CI); `npm ci` installs locked dependencies.
- `npm run dev` starts Next on port 3000; PostgreSQL/Keycloak configuration is in README.
- `npm run check` verifies observability inventory/matrix, TypeScript and every non-PostgreSQL Vitest test.
- `npm run test:<owner>` is a focused iteration check, not replacement for shared boundary tests.
- `npm run test:postgres` requires an explicitly configured disposable
  `MONURA_TEST_DATABASE_URL`; never point it at application data. See `docs/development.md`.
- `npm test -- <file/filter> <Vitest flags>` remains supported. `npm run build` validates
  the production app and builds the maintenance/operator CLIs.

## Invariants

- Keep module table, route, file and request ownership explicit. Disabled modules must
  fail before backend loading. Core is permanent and cannot be purged as a module.
- An instance admin has no implicit domain-data access; explicit membership is required,
  including audited self-enrolment. Authorization changes and audit writes are atomic.
- Converted domain work must use `withHouseholdApiTransaction` and context-bound DB/file
  access. Never unblock global services or bypass RLS/session revision/CSRF checks.
- Existing migration names, payloads and checksums are immutable. Append an owning
  migration for persistence changes; retain prior schema-verification contracts in
  the latest verifier and keep compatibility routes and DTOs stable.
- Planning quantities use exact decimal/rational arithmetic. Aggregate the complete
  procurement run before purchase rounding. Pantry stock needs an explicit identity
  link; names, singular/plural and matching labels never establish one automatically.
- Physical stock bookings (#81) follow `docs/planning/stock-booking-contract.md`:
  purchase requires Planning + Pantry; cooking requires Recipes + Pantry. Only
  Pantry writes stock and immutable receipts, atomically. Preserve operation/source
  idempotence, explicit actual quantities/omissions and Pantry-only compensating
  corrections. Shopping checkmarks must never trigger automatic stock movements.
- Recipe URL imports follow `docs/planning-recipe-url-import.md`: bounded public-only
  pinned-DNS transport, text-only output and explicit review before atomic saving.
- Recipes extraction (#86) is runtime-ready through #93. Read
  `docs/planning/recipes-module-operator.md` and `docs/planning/recipes-module-review.md`
  before initialization, upgrade, lifecycle or release handover. Technical evidence
  remains in `docs/planning/recipes-module-acceptance.md`. Fresh selected owners initialize Recipes v1 / Planning v7;
  all fresh Planning intermediates and v7 commit together. Existing Planning v6
  remains historical until the explicitly reviewed offline handover. Never infer
  transfer or household access from data, names or global configuration.
- Keep the durable prepared-handover barrier and immutable owner history. A
  completed transfer admits verified owning schemas; `recipes-handover.sh resume`
  verifies before startup and preserves original backups/Core journal. Do not
  clear unrelated maintenance journals or bypass pending/inconsistent ownership.
- Canonical Recipes routes and exact legacy aliases use Recipes authorization.
  Every Planning/Recipes writer takes the shared mutex before held Core row locks;
  final generated-list/run/receipt writes remain one Planning commit. Read
  `docs/planning/recipes-module-integrations.md`. Source changes invalidate full
  input fingerprints without a second cross-owner write to bump run revision.
  No Planning authorization fallback or environment/request ownership override.
- Browser component fixtures use synthetic APIs and the real production catalog;
  full Keycloak/PostgreSQL/browser recovery runs separately. Run production builds
  and the Next development acceptance server sequentially (shared `.next` output).
  Full desktop/mobile acceptance uses fresh app processes against the same fixture
  DB/realm and rejects memory restarts; never mask a lost session with retries.
- The user explicitly accepted Recipes extraction and authorized closure of #94 / Epic
  #86 on 2026-11-10, after PR #95 and the separately requested local Docker update.
  See `docs/planning/recipes-module-review.md`. Shopping-list design concerns are a
  separate future user issue/order. Never infer new human approval, merge or deployment
  from green tests; keep device/content evidence distinct from functional acceptance.
- Real credentials, tokens and local tester accounts belong outside tracked files.
  Tests use synthetic identities and disposable fixtures.
- New/changed routes, exported HTTP aliases, pages, actions, integrations and operator
  entries need a reviewed mapping in `docs/observability/coverage.json`. The matrix
  records planned signals, not installed telemetry. Keep raw URLs/SQL/payloads and
  identity data out of future labels/logs/traces; see the measurement contract.
- Observability decision proposals never imply selected values or activation rights.
  Record the exact user choice/delegation and evidence; block only its listed steps.
  Concrete host/privilege/notification/run/paid-resource/activation choices remain
  with their named follow-up owners before any effect on an existing instance.
- Preserve request cancellation, draft state, accessible editors and module error isolation.
  Do not change financial/date rules as a side effect of structural refactoring.
- Do not edit generated `.next/`, `node_modules/`, build outputs or Docker data volumes.

## Verification

Run focused checks during iteration, then `npm run check` for runtime/type/test changes.
Add PostgreSQL verification for SQL, migrations, locks, audit or RLS changes; in-memory
tests do not verify those properties. Run the build for runtime/bundling changes.
Report what ran and what remains unverified. Deployment is a separate requested operation.
