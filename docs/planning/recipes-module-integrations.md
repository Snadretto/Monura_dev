# Recipes stock and procurement integrations (#92)

Follow-up [#81 adds explicit physical stock bookings](stock-booking-contract.md):
Planning + Pantry purchase put-away, Recipes + Pantry cooking confirmation and
Pantry-only immutable history/correction/reversal. These are separate confirmed
actions. The #92 stock views and procurement-list confirmation described below
retain their existing behavior and never move stock automatically.

Current runtime: [#93 integrated initialization, lifecycle and technical acceptance](recipes-module-acceptance.md) supersedes the staged rollout/initializer restrictions below. Existing data still requires explicit offline handover; the dated implementation and verification record remains historical.

Checkpoint: 2026-11-09 · [Epic #86](https://github.com/Snadretto/Monura_dev/issues/86)
· [Issue #92](https://github.com/Snadretto/Monura_dev/issues/92).

Recipes, Planning and Pantry now collaborate through separate authorized owning
transactions. The production Recipes rollout gate remains closed. The explicit
[#89 handover](recipes-module-handover.md) and its durable admission barrier are
unchanged: normal pre-preparation startup stays at Planning v6; prepared deployments
must remain stopped until #93 integrates and verifies startup/release. There is no
environment/header/query override, automatic migration, ownership promotion or new grant.

## Availability and owning routes

| Effective modules | Integration and UI | Owning API |
| --- | --- | --- |
| Recipes | Book, ingredients, imports, meals and snapshots | Canonical Recipes routes from #90 |
| Recipes + Pantry | `recipes-pantry`: explicit stable ingredient identities, stock/zones/MHD review | `/api/recipes/pantry-stock` GET; `/api/recipes/ingredients/[id]/pantry-link` PUT/DELETE |
| Recipes + Planning | `recipes-planning`: explicit procurement run creation/range change and one active run across weeks | Planning run POST/PATCH, with a separately authorized Recipes meal count |
| Recipes + Planning + Pantry | `recipes-procurement`: stock-aware preview and confirmed generated shopping update | Planning run `preview`/`confirm` POST |
| Planning | Lists, generated-item history, run reads and explicit close/cancel | Existing Planning shopping/run URLs; no live Recipes reads |
| Pantry + Planning | Existing `pantry-planning` direct restock/expiry guidance | Existing Pantry read/adjust URLs |

The two old stock/link URLs under `/api/planning` are exact re-exports of the
canonical Recipes handlers, bringing the recipe alias inventory to twelve route
pairs. The URL prefix never grants Planning fallback access. Both link methods
require Recipes + Pantry; disabling Pantry also prevents unlink through this
integration. Recipes-only may still manage its own book/ingredient data. Link
creation requires the explicitly selected integer catalog ID **and** immutable UUID,
compatible units and the expected ingredient revision. Names never establish a link.
Deleted/recreated catalog IDs cannot reconnect an old UUID. Stock remains a dated
authorized read, not a reservation or a physical inventory movement.

All domain work still uses `withHouseholdApiTransaction`. The multi-owner wrapper
authenticates first, validates Origin/CSRF for mutations, captures the exact server
session revision and admits every required effective grant before loading a domain
backend. No browser-supplied source snapshot, household ID, stock quantity or proof
is accepted as authorization.

## Core coordination and owner proofs

`lib/server/households/coordination.ts` owns only a short advisory-lock transaction.
Its connection never receives a domain role and never queries domain tables. It
holds `monura:recipes-planning:mutation:<household UUID>` while sequential owning
steps execute on separate connections/transactions. The #87 test prototype is not
imported by the application.

1. Preliminary authenticated admission finishes before waiting. It holds no Core
   authorization row locks during that wait.
2. Acquire the shared PostgreSQL mutex with a five-second lock timeout. A
   conflicting wait produces recoverable `409 planning_conflict`.
3. Each step revalidates the original session, active identity, membership,
   household and all required assignments, then enters one restricted role/RLS
   owner context. Read steps are actual SQL read-only transactions.
4. An opaque WeakMap-backed lease binds household, issuer/subject, revision, purpose
   and lifetime. Owner steps accept only that live lease; forged/deserialized,
   foreign, cross-purpose and escaped leases fail closed. A 30-second deadline
   aborts the lease and discards its owned connections. No provider fetch occurs
   under the procurement mutex.
5. Immutable owner proofs are minted only in a live source owner's operation and
   bind the exact lease, owner, purpose and run/range key. JSON copies, proofs from
   an earlier coordination and a changed context cannot authorize a consumer.
   Pantry's existing in-process proof is additionally bound to the same lease.
6. Final Planning writes commit generated positions, run revision and immutable
   receipt in **one** Planning transaction. Any error/abort before commit rolls
   all three back. A lost response after commit cannot undo it; exact replay reads
   the saved receipt before expiry/source/stock checks, without rewriting the list.

All ordinary Recipes and Planning mutations take the same mutex at context
admission **before** held Core `FOR SHARE` locks. Their mutator helpers cannot
escalate a read context. The retained v6 Planning program also enters the shared
admission order; its old inner mutex remains only for its legacy regression path.
In verified v7 contexts the inner helper only asserts the existing write admission.
An ordinary queued Planning writer therefore cannot hold authorization rows while
waiting behind an integration and form a revocation deadlock with its next step.

The final owner step still holds its authorization locks through commit. A revocation
already effective before that admission denies it; a revocation waiting behind the
authorized final step becomes effective afterwards. Session revision is rechecked
after waits/before callback and before commit. Cancellation discards only the exact
owned client, allowing PostgreSQL to roll back and release its locks; no privileged
cancellation query or alternate domain executor is opened.

## Owning reads and persistence

Planning's v7 admission validates the existing complete v1–v7 ledger and owning end
schema. Its RLS boundary requires the four retained tables, while still checking all
accessible tables/policies/grants/ownership references for safety. It does not require
retired legacy recipe tables or initialize Recipes. Missing/partial grants and schema
drift fail before backend loading. The v7 path is reachable only when the shared
Recipes runtime gate is ready and the explicit handover is completed; production
continues to fail closed behind the unchanged gate.

Planning reads its run, target list and generated rows into an attested base. Recipes
checks that proof and reads only its own frozen meals and used ingredient definitions
for the exact run range. Pantry reads its own catalog and stock. The final Planning
step checks all proofs, rereads its own locked rows and runs the unchanged pure
calculator with complete input/stock fingerprints. No owner queries or joins another
owner's tables; the same PostgreSQL role remains restricted by transaction-local
module/household RLS. Historical Planning receipts remain its own stored copies. If an unused Recipes
identity is deleted after its meals/recipe lines are removed, a checked purchase
still uses Planning's own saved name/base unit for explicit purchase/surplus review.
This historical definition has revision zero and no Pantry link; it is never a new
Recipes identity or an automatic stock match. The original checked generation and
its saved provenance remain unchanged.

Cross-owner source changes invalidate a saved preview through its full input
fingerprint (meal/ingredient revisions and snapshots, identity links, dates/servings,
run/list/generated state). They do **not** perform a second Planning write after a
Recipes commit merely to bump a run counter. This avoids partial cross-owner
mutations while preserving stale-confirmation rejection. Run revisions advance with
Planning run/list-item changes and confirmation; consumers read the current revision
instead of assuming one counter increment per Recipes edit. The UI's local revision
key invalidates an open review after its own source changes too.

When Planning is effective, meal create/move uses a separately attested active run
range and counts its own Recipes rows before writing. Run create/range changes use
a separately attested Recipes count. The 1000-meal limit and 1–366-day range remain
enforced under the shared mutex. With Planning unavailable, Recipes-only writes load
no Planning backend; re-enabled runs must pass current-source validation again.

No new migration or persisted schema is needed: #89 already created owning tables
and detached historical references; previews/receipts already persist the complete
reviewed inputs. Published migration payloads, names and checksums remain unchanged.
Legacy v6 services/migration tests remain internal regression inputs; the new owning
HTTP integration handlers never call them to read live recipe data.

## UI, explicit decisions and failure isolation

The Recipes Week plan accepts named optional extension slots. The module host mounts
the Pantry-owned stock panel only for `recipes-pantry`, the Planning-owned run/list
panel only for `recipes-planning`, and stock-aware shopping review only for all three
grants. Merely opening the week performs no preview/confirm POST or stock read.
Two-module Recipes + Planning never assumes zero stock and exposes no automatic
stock-free purchase mode. Planning's direct Pantry guidance remains independent.

Run/link/review drawers reuse the captured household client and existing focus,
Escape, draft-disposal and cancellation rules. Refreshing target lists/run metadata
keeps the mounted review and its success receipt. Missing optional data or operational
stock failures stay in that extension; meal planning/manual shopping remain usable.
Checked purchases, generations, explicit surplus/MHD choices, manual positions,
saved origins and exact aggregation/rounding retain the prior calculator semantics.
No stock movement or automatic name matching is introduced.

## Verification scope

The new PostgreSQL/NextRequest HTTP suite executes the actual production coordinator,
context, role/RLS, owner services and route handlers. Only future Recipes readiness is
supplied by a test catalog. It covers complete confirmation/replay, exact quantities,
owner SQL traces, stable identities, missing grants, source/list/link changes,
concurrent writes/another household, actual advisory waits, rights/session changes,
the queued-writer revocation cycle, cancellation before/after writes, forged/escaped
proofs, bounded waits and the meal cap. The prior stock/procurement regression suites
are moved to the real separated fixture, preserving purchase/MHD/history/rollback cases.

The isolated real-browser component harness adds Recipes + Pantry linking and the
three-owner meal/run/review/confirmation flow on desktop/light and mobile/dark, with
strict synthetic API/session fixtures and viewport assertions. The existing real
Keycloak/PostgreSQL/network-browser suite continues to verify the actual production
gate and all canonical/legacy HTTP method boundaries. Neither is a claim of a new
fully integrated startup/installer release: that remains #93. Human/physical-device
acceptance, merge and deployment remain separate. Local Docker is unchanged.

## Verification record (2026-11-09, Node 24.22.2)

- `npm run check`: TypeScript and **898 regular tests in 74 files** pass, including
  module request/route boundaries, pure quantities, transport security and UI suites.
- Full `npm run test:postgres`: **440 cases in 36 files** pass against task-owned
  disposable PostgreSQL 16. This includes owning migration/lifecycle/restore, actual
  restricted role/RLS and HTTP coordination, cancellation, concurrency/revocation,
  exact replay and retained stock/procurement/history regression. No application
  database or persistent Docker volume is a test target.
- The final focused history/integration/Swiss-template run also passes **52 cases
  in three files**, including a deleted Recipes identity behind a checked purchase
  and fractional Swiss meal quantities. The production rollout gate is advanced
  only in the explicit test catalog for these separated-owner fixtures.
- `npm run test:recipes:browser`: **14 real browser component scenarios** pass on
  desktop/light and mobile/dark with strict synthetic API/session fixtures. Both
  shopping-review screenshots were inspected; viewport/drawer assertions pass.
- Full `npm run test:e2e`: **55 real Keycloak/PostgreSQL/browser/HTTP cases** pass
  for existing flows, the actual production gate and canonical/legacy methods.
- `npm run build`: production application and all four operator/maintenance CLIs
  pass. `npm run check:installer`: Bash and ShellCheck 0.10.0 pass. Fresh production
  and full npm audits each report **0 known vulnerabilities**.
- Changed Markdown links and `git diff --check` pass. No dependency, published
  migration payload/checksum, local Docker release, merge or deployment changed.

These results establish #92's staged integration contract. Fully integrated new
Recipes startup/installer/browser release and the complete lifecycle matrix remain
#93; physical-device and human acceptance remain separate.
