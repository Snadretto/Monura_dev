# Application-wide observability: architecture and coverage (#98)

Status: inventory and measurement contract, based on `main` at `dfdd795` after
#118/#119 (2026-12-12). This delivers OBS-01 of Epic #97. It does **not** install
collectors, expose endpoints, change application behavior, start a benchmark or
activate monitoring on an existing instance. Every measurement profile is planned.

The active system is the root Next.js App Router/TypeScript app on Node 24, with
React, PostgreSQL and Keycloak. Core and all five modules (Pantry, Planning,
Recipes, Budget, Vehicles) are included. `backend/` and `frontend/` are retained
legacy, not additional runtime services. Android is the existing Java WebView
shell, not a Flutter client.

## Reviewable deliverables

- [Coverage manifest](coverage.json): explicit owners and stable action IDs for
  every exported HTTP method, plus pages, module workspaces, dependencies, storage,
  lazy work, installer/operator commands and development/CI tooling.
- [Coverage matrix](coverage.md): generated view with source measurement points,
  signal profiles, future dashboards, implementation issue and existing evidence.
- [Measurement contract](measurement-contract.md): definitions, units, measurement
  boundaries, privacy, correlation, proposed cardinality budgets and evidence limits.
- [Operating decision draft (#99)](decisions.md), with a [versioned register](decisions.json):
  alternatives, proposed bounded settings, pending user choices and per-step handoffs.
  Its proposed values are not runtime configuration or activation approval.
- `npm run check:observability`: statically compares actual route exports, pages,
  operational/tooling entries and the production module catalog with the manifest;
  also rejects missing signal/evidence references and stale matrix output. It
  imports no application backend and connects to no service.

Evidence links identify existing application/ownership/recovery tests. They do not
establish that a metric, trace, dashboard or privacy filter has been implemented.
Live telemetry delivery and failure/redaction tests belong to #103–#115.

## Current runtime and intended measurement boundaries

```mermaid
flowchart LR
  B[Browser or Android WebView] --> P[External TLS reverse proxy]
  P --> A[Next.js / Node 24: Core + five modules]
  B --> K[Keycloak]
  A --> K
  A --> D[Application PostgreSQL]
  K --> KD[Keycloak PostgreSQL]
  A --> F[Private upload volume]
  A --> E[Bounded recipe URL fetch / optional OCR]
  O[Installer and operator CLIs] --> D
  O --> KD
  O --> F
  A -. planned signals .-> T[Future independent telemetry stack]
  D -. planned signals .-> T
  KD -. planned signals .-> T
  K -. planned signals .-> T
```

The diagram shows logical ownership, not a newly deployed topology. The reverse
proxy is externally managed: `compose.docker-proxy.yml` attaches to an existing
network; `compose.host-proxy.yml` publishes loopback ports for a host proxy. The
repository neither supplies a proxy container nor proves which proxy currently
serves an instance. Production Compose has four services: `monura`, `monura-db`,
`keycloak`, `keycloak-db`, plus application/auth database and private-upload volumes.
The external proxy, host OS/storage and other co-located workloads require #99
operator confirmation. N150/16 GB is a hypothesis, not measured hardware evidence.

| Layer | Current behavior / measurement insertion point | Follow-up |
| --- | --- | --- |
| Core/auth | `auth.ts`/`oidc.ts`, login/callback/logout/session, household selection, administration, token refresh, directory/user creation | #103/#104 |
| API | Actual explicit exports in `app/**/route.*`, including auth routes, local PUT aliases and the exact legacy Recipes aliases | #103/#105 |
| Browser | Server pages, Core-owned Home/login/selection, module workspaces, dialogs, navigation, fetch/cancellation and WebView bridges | #106 |
| Admission/DB | Pool acquire, household admission/context SQL, shared coordination mutex, driver execution and commit/rollback; keep these timings distinct | #103/#107 |
| Modules/integrations | Actual owning service actions, procurement snapshots/confirmation and explicit physical stock booking/correction/reversal | #105 |
| External calls | Keycloak discovery/JWKS/token/directory/admin, recipe URL transport, configured Vehicles OCR | #104/#105 |
| Files/operations | Protected uploads/downloads, deferred cleanup, startup/migrations, backup/restore, module lifecycle and offline owner handover | #107/#108 |
| Host/runtime | Node CPU/RSS/heap/GC/event loop, cgroups/containers/restarts, filesystems/I/O/network, both DBs, auth and proxy availability | #102/#104/#107 |
| Telemetry itself | Separate monitoring CPU/RAM/storage/network, queue/drop/scrape/export health; never hidden in application consumption | #101/#102/#115 |

## Functional coverage and significant distinctions

The matrix lists every API handler individually. Module workspace rows additionally
inventory UI-only search/filter/navigation, editor and draft behaviors that do not
always trigger a new API call. Current coverage includes:

- **Core:** login, callback, logout, session refresh/selection, 0/1/multiple household
  entry, Home/module metadata, directory, user creation, household/module/membership
  administration and audited access. An instance admin has no implicit domain access.
- **Pantry:** item/standard-definition/zone CRUD, search/reserve/expiry overview,
  restock/consume/adjust, exact unit changes and immutable booking history/corrections.
- **Planning:** shopping lists/items/purchase checkmarks, procurement run changes,
  preview/confirm/cancel/close and explicitly confirmed purchase put-away.
- **Recipes:** recipes/ingredients, starter copies, reviewed URL import, servings,
  week meals/snapshot refresh, explicit Pantry identity/stock and cooking confirmation.
- **Budget:** accounts, categories/recommendations/demo, items, periods/yearly settings,
  income/expenses/transactions, creditors/payments, goals/contributions, receipt
  parsing/review/confirmation, dashboard/year overview and actual JSON/CSV exports.
- **Vehicles:** vehicle/technical/lease data, costs, odometer/mileage analysis,
  fuel/charge, events, tires/mount/remove, vignettes, documents/downloads and OCR drafts.

Legacy `app/api/planning/` recipe aliases belong to **Recipes**, not Planning.
PUT re-exports of PATCH are inventoried separately as HTTP methods while sharing
their logical update action. Neither creates another owning module or business action.

Budget transaction/dashboard/year reads can materialize recurring rows through
`ensureBudgetPeriodTransactions`/`ensureBudgetMonth`. Measure that as a child
`budget.lazy-recurrence` phase, with cold/warm cohorts distinguished; do not describe
all GETs as storage-neutral. Schema readiness can also do initialization/verification
on startup or first access. Telemetry must not initiate this work by loading a
disabled module. There is no application cron/queue worker declared in the repository;
installer commands and the CI runner are explicit invocations, not inferred daemons.

Recipe procurement and physical bookings cross owners through the existing shared
mutex, leases and owner proofs. A user interaction may produce multiple separately
authorized transactions. Only Pantry commits physical stock and its immutable receipt.
Count successful bookings after commit and distinguish a replay from a new movement.
Shopping checkmarks alone remain unrelated to physical stock changes.

## Existing signals, gaps and release risks

| Finding | Evidence and consequence | Responsible follow-up |
| --- | --- | --- |
| No installed application telemetry | `instrumentation.ts` validates runtime/security/schema/role readiness only; package dependencies contain no OTel SDK; no monitoring Compose exists | #101/#103 |
| Liveness is limited | `/api/health` returns a constant `status: ok`; it does not test DB, Keycloak, ownership readiness or a full authenticated action | #104/#110; preserve current public health contract |
| Sessions are process-local | `auth.ts` stores pending auth, active sessions and refreshes in Maps; restarts lose app sessions, multiple replicas are not automatically session-safe | #98 records; #99 chooses operating constraints; any session-store redesign needs a separate implementation issue |
| Local dev and production differ | Prior local handover records a dev-based test runtime; current host process/hardware was not inspected by #98. Dev compilation and memory restarts cannot be cloud capacity evidence | #99/#111; use fresh production-mode synthetic lab |
| Admission can dominate short actions | Membership/revision/RLS/schema checks, pool admission and coordination locks are distinct from owning business SQL | #103/#107; measure before optimizing |
| Shared resources cannot be assigned exactly | CPU/RAM/page allocation/WAL, cache/GC/checkpoints and shared DB work can overlap between requests | #112/#113, controlled cohorts and uncertainty |
| Error output is not centrally sanitized | `http.ts` and household cleanup currently use `console.error` with error objects. Importing these logs wholesale can leak details | #108; sanitized allowlist before any central export |
| TCP readiness fix is partial scope of #100 | #118 supplies `pg_isready -h 127.0.0.1`; authenticated SQL readiness, bounded failure diagnosis and delayed-init regression remain #100 work | #100; no retry/timeout workaround in #98 |
| Device/TLS evidence is separate | Browser fixtures use synthetic loopback environments; mobile Chromium is not a physical Android device or production TLS/proxy proof | Release acceptance and #115/#116 |

No performance limits, safe user counts or cost forecasts were measured by #98.
No schema, RLS, SQL, auth/session lifetime, deployment or running-container setting
has been changed. Proposed budgets and tools are design inputs, not operator approval.

## Not currently active / not yet implemented

Public recipe search #80 was removed and deferred; extra providers #117 are backlog.
Portfolio #48, shared OCR engine #40, Google/Microsoft federation #66, Flutter,
general self-signup and future PDF exports are not assumed present. Budget's
OCR-text parser and optional Vehicles OCR transport are present; a shared image/PDF
engine is not. Existing JSON/CSV exports and protected document downloads are covered.
Keycloak email transport or other site-specific integrations are conditional and
unverified until #99 confirms actual configuration; do not send probe emails.

Future OTel/collector/Prometheus/Grafana/Loki/Tempo/exporters, benchmarks and capacity
calculators are not active surfaces. Their planned measurement profiles appear in
the contract to establish signal definitions, not to pretend that those services run.
Any actual deployment-specific job, external service or new module discovered in
#99 must extend this inventory before instrumentation/activation is accepted.

## Extension and review procedure

1. Review source and owner before adding/changing an API, alias, page, action,
   integration, operational entry or module. Add explicit stable action IDs and
   profile/evidence references in `coverage.json`; never derive labels from requests.
2. Run `npm run check:observability`. Unknown routes, changed methods/canonical
   alias targets, stale routes, new pages/operational files, catalog mismatches,
   missing references, identity labels and oversized proposed series fail the gate.
3. Run `npm run observability:matrix` **after** updating the reviewed manifest.
   It validates first and only regenerates Markdown; it cannot adopt unknown routes.
4. Commit manifest and matrix together. The gate runs in `npm run check` and CI.
   Behavior tests cover additions, removals, method/alias drift, unsafe labels and
   syntax-aware discovery without executing route code.
5. For UI-only or internal service changes, review the corresponding surface row:
   the static route gate cannot infer a new button, conditional branch, SQL query or
   externally configured job. No claim of complete semantic auto-discovery is made.
6. In #103 onward add real synthetic signal-delivery/redaction/failure tests. Once
   telemetry is implemented, evolve `planned` state/evidence deliberately rather
   than silently treating this structural inventory as runtime coverage.

Next: #99 records operator choices; #100 hardens test readiness; #101 supplies the
independent stack; #102–#108 instrument the listed layers. #109/#110 deliver dashboards
and alarms. #111–#114 measure isolated workloads/storage/cost. #115 verifies complete
coverage, privacy, failure isolation and overhead. #116 requires a concrete activation
plan, separate deployment approval and human walkthrough. Epic #97 keeps its full
application-wide scope throughout.

## Verification (2026-12-12)

- `npm run check:observability`: 111 route files / 199 explicit HTTP handlers,
  53 other surfaces, 52 signal definitions and 13 planned profiles verified.
- `npm run check`: inventory/matrix gate, TypeScript and all 919 non-PostgreSQL
  tests in 76 files passed, including 13 new inventory-gate regressions.
- `npm run build`: production app and all four operator CLI bundles passed.
- No new PostgreSQL/full-browser/collector run is claimed: this change does not
  alter SQL, runtime behavior, instrumentation or deployment. Existing evidence
  is linked in the matrix; real signal tests remain the named follow-up work.

The PR/issue records the published commit and remote CI status separately. Local
checks are not operator decisions, human runtime acceptance or deployment approval.
