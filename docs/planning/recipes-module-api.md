# Recipes-owned API checkpoint (#90)

Current #80 addition: [Betty Bossi search through the official Brave API](recipe-source-search.md)
adds `/api/recipes/sources/search` (POST, Recipes read context plus normal POST
CSRF/revision checks). The integration is optional, disabled without explicit
configuration and writes no domain data. Search results are transient; selecting a
link hands off to the existing reviewed importer. It has no legacy alias.

Current runtime: [#93 integrated initialization, lifecycle and technical acceptance](recipes-module-acceptance.md) supersedes the staged rollout/initializer restrictions below. Existing data still requires explicit offline handover; the dated implementation and verification record remains historical.

Current integration checkpoint (#92): [authorized stock/runs/shopping review](recipes-module-integrations.md)
is now connected through named extension slots and separate owning transactions.
The production gate/startup barrier remains until #93. This document retains the
preceding issue's dated implementation and verification record.

UI checkpoint (#91): the owning [Recipe book / Week plan entry](recipes-module-ui.md)
now exists. Its component browser harness uses synthetic APIs/test-only readiness;
the production gate remains unchanged through #92–#93. The #90 evidence below is
retained as the server baseline.

Recipes now has independent recipe, ingredient, meal, starter and URL-import
services. Its canonical routes and old URL aliases use the same Recipes admission
and owning backend. They never open Planning or Pantry services or query their
tables. Public DTOs, decimal strings, validation limits, private responses and
the historical `planning_conflict` error code remain compatible.

## Staged availability

The code-controlled production Recipes rollout gate remains closed. This checkpoint
does not deploy, enable the module or finish its UI/procurement integration. It has
no environment/request override. Production requests authenticate first (401), then
return private 404 for the unavailable module before loading its backend.

Old recipe/ingredient/meal/import URLs are now Recipes aliases, including **before**
handover. A Planning grant cannot use those URLs as a fallback. The old Planning UI
has not yet been moved (#91), so this intermediate branch must not be deployed as a
complete recipe release. Pre-handover shopping/procurement remain on Planning v6;
after preparation the [#89 barrier](recipes-module-handover.md) still closes that
old Planning runtime until #92–#93 integrate its replacement.

Once the reviewed readiness gate is lifted by the integrated release, each Recipes
admission additionally requires the completed offline ownership journal, the exact
owning Recipes migration ledger and the complete Recipes schema/security contract.
The API only verifies ownership: it never initializes a schema, copies old data,
adds membership or enables an assignment to satisfy a request. Purged, incomplete,
contradictory or drifted ownership cannot silently fall back to Planning.

## Routes and compatibility

| Canonical route | Methods | Legacy alias |
| --- | --- | --- |
| `/api/recipes` | GET, POST | `/api/planning/recipes` |
| `/api/recipes/[id]` | GET, PATCH | `/api/planning/recipes/[id]` |
| `/api/recipes/ingredients` | GET, POST | `/api/planning/ingredients` |
| `/api/recipes/ingredients/[id]` | GET, PATCH, DELETE | `/api/planning/ingredients/[id]` |
| `/api/recipes/meals` | GET, POST | `/api/planning/meals` |
| `/api/recipes/meals/[id]` | GET, PATCH, DELETE | `/api/planning/meals/[id]` |
| `/api/recipes/meals/[id]/refresh-recipe` | POST | Same suffix below `/api/planning/meals` |
| `/api/recipes/starter-recipes` | GET, POST | `/api/planning/starter-recipes` |
| `/api/recipes/import` | POST | `/api/planning/recipe-import` |
| `/api/recipes/import/confirm` | POST | `/api/planning/recipe-import/confirm` |

Each alias exclusively re-exports the canonical methods; it contains no alternative
authorization, backend dispatch or owner inference from the URL. Static ingredient,
meal, source and starter paths have explicit App Router entries alongside `[id]`.
Pantry links/stock and procurement routes remain separate #92 integration work.

Creation still returns 201 for ingredients, recipes, meals and reviewed imports;
starter import retains its 200/result DTO. Updates/removals, missing/foreign IDs,
revision conflicts, invalid inputs, Origin/CSRF failures and stale sessions retain
their existing status/DTO contracts. All successful results are `private, no-store`
with `Vary: Cookie`; errors retain the shared private error mapper. An aborted HTTP
handler retains the generic error response if its disconnected caller still observes
one; it is not an acknowledgment that a write committed.

## Owning domain behavior

The Recipe backend binds every query to a live `HouseholdContext` with owner
`recipes` and uses only the seven `recipes_*` tables. The standalone services are
in `lib/server/modules/recipes/`. Exact quantity/serving arithmetic and strict local
dates remain in the existing pure helpers. Ingredient/recipe revisions, case-insensitive
name uniqueness within a household, source metadata, archive behavior, ordered lines,
manual quantity notes and frozen recipe snapshots retain their previous semantics.

Meals read Recipes recipes/ingredients and write only Recipes meals/snapshot lines.
Edits to a book recipe do not refresh saved meals. Explicit refresh still checks
both revisions and refuses archived recipes. Meal mutations do not query or increment
a Planning run. Cross-owner admission, active-run limits/invalidation and fresh
procurement fingerprints belong to #92's separate owner transactions; this checkpoint
does not pretend that integration is already usable.

Ingredient dimension/deletion checks inspect Recipes recipe and meal references.
They no longer query shopping items; #89 intentionally retained historical ingredient
UUIDs and provenance as Planning-owned external values without a cross-module FK.
Pantry reference pairs survive in the ingredient DTO, but no stock is fetched or
inferred from a name, singular/plural label, missing module or missing response.

The version-1 Swiss catalog moved byte-for-byte to
`lib/recipe-catalog/swiss-starter-catalog.json`. It remains one shared immutable asset
with all 50 templates. Imports are explicit, atomic, household-scoped and serialized;
they preserve template identities, edited/archived copies and explicit same-name
ingredient choices. Nothing seeds automatically or writes shopping/stock rows.

Pure input validation is shared through `lib/server/recipe-input.ts` and
`recipe-meal-input.ts`; bounded HTTP source transport/text extraction lives in
`lib/server/recipe-sources/`. The pre-handover Planning implementation retains thin
compatibility imports for those neutral helpers and its historical v6 services for
legacy migration/procurement regression. Canonical Recipes code never imports that
legacy backend. Published migrations/checksums remain unchanged.

URL previews retain public-only pinned-DNS transport, all-address checks, redirect
validation, HTTPS downgrade rejection, response/deadline/concurrency limits and
text-only extraction without browser execution. Source credentials and Monura
cookies are never forwarded. Explicit reviewed confirmation performs one owning
transaction, including any newly chosen ingredients, and makes no provider requests.
See the [source-security contract](../planning-recipe-url-import.md).

## Admission, locking and cancellation

Recipes admission uses a short preliminary household/module/ownership check and
commits it before waiting for the write mutex. Mutations then acquire the common
`monura:recipes-planning:mutation:<household UUID>` advisory key **before** retained
Core authorization row locks, with a five-second lock timeout. The final transaction
rechecks identity, membership, household, module and owning schema. HTTP admission
also revalidates the captured server session after waiting and before commit; logout,
expiry or household switching cannot turn an old queued request into a new write.

Nested ingredient, recipe and import writes reuse the admitted mutex and must pass
the private live-context write check. Reading GETs and the CSRF-protected POST source
preview use explicit read contexts. They acquire no write mutex and switch the
admitted PostgreSQL transaction to READ ONLY after its necessary authorization locks;
calling a mutation or raw SQL write cannot escalate that context.

Request cancellation discards only the exact connection owned by that context.
The installed node-postgres client closes an active-query socket, causing PostgreSQL
to roll back and release its locks. No privileged cancellation/control query or nested
pool is opened. The client is never released twice or returned for another request;
escaped contexts and late SQL fail. Provider work receives the same cancellation
signal. The final admission checks abort/session state before sending COMMIT.
An already-sent/committed COMMIT cannot be undone by a later lost HTTP response.

This is the Recipes side of the future shared coordination boundary. Planning
writers and the multi-owner lease/coordinator remain #92; the #87 prototype is not
imported into production, and no cross-module transaction/SQL join is introduced.

## Verification and limits

Unit inventories cover every canonical/alias method, exact handler identity,
authentication before backend loading and the unchanged production gate. Real
PostgreSQL fixtures explicitly run #89's Recipes-only handover and provision the
restricted role. They create no Planning/Pantry schema. HTTP tests invoke the actual
NextRequest handlers with real sessions, CSRF, revisions, owner services and RLS.

Only the future readiness bit/manifest is advanced in an explicit Vitest-only
catalog fixture. No production switch or authorization/service/DB mock is shipped.
Tests cover all 50 templates, archived edits, exact quantities, full meal snapshot
refresh/CRUD, source imports, private errors, foreign IDs/contexts, completed ownership,
database-enforced read-only access, real advisory waits, revocation while waiting,
queued household switching and cancellation before commit. Fault injection occurs
after real schema admission so rollback is exercised without weakening drift checks.

The real Next/Keycloak browser suite keeps the production gate closed. Its HTTP
inventory resolves exact alias methods, while staged starter/source scenarios assert
that both URL families stay unavailable and Planning shopping remains usable. The
old Planning recipe UI stories are replaced by these gate checks until #91 supplies
the owning UI; backend semantics are retained in the Recipes PostgreSQL/HTTP suite.
These browser checks do not claim a usable Recipes UI. Full new UI/three-owner/browser
release acceptance remains #91–#93, and human approval/deployment stay separate.

Verification record (2026-11-09, Node 24.22.2):

- `npm run check`: TypeScript and 884 regular tests in 73 files pass.
- Full `npm run test:postgres`: 416 cases in 35 files pass on task-owned disposable
  PostgreSQL 16, including owning migration/restore, legacy procurement and the new
  API/abort/isolation cases. The focused five-file pass contains 55 cases.
- Full `npm run test:e2e`: 55 desktop/mobile/browser/HTTP cases pass with isolated
  PostgreSQL and Keycloak, including every canonical and legacy method inventory.
- Production application and all four operator CLIs build; Bash/ShellCheck 0.10.0
  passes. Fresh production and full audits each report zero known vulnerabilities.
- Catalog bytes match the prior committed asset exactly; documentation links and
  `git diff --check` pass. No local application database, Docker release, merge or
  deployment was changed.
