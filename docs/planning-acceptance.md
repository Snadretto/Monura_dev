# Recipe planning: acceptance and merge handover (#78)

## Release decision and scope

On 2026-10-25 the user reported that the local implementation worked within their
ability to test it, then explicitly confirmed: “Damit sind alle Funktionen soweit
getestet und es kann ein Pull Request gestartet werden.” This is user acceptance
for PR review of Epic #68, including the 50 Swiss starter recipes in #82.
It records the user's reported testing, not an independently observed execution
of every recipe, device or production upgrade.

The PR goes from `feat/68-recipe-meal-planning` to `main` and includes #70–#78 and #82:

- exact quantities and safe Pantry unit changes;
- household recipe/ingredient APIs, accessible recipe editors and archive/search;
- weekly meals with immutable recipe snapshots and explicit version refresh;
- procurement runs across weeks, confirmed Pantry links and authorized stock reads;
- aggregate demand, expiry/manual checks, fresh previews and atomic, repeatable
  shopping confirmation preserving manual items and recorded purchases;
- 50 independently written Swiss starter recipes with explicit, atomic household
  import and stable provenance, including archived/edited-copy preservation.

Public URL imports/search and automatic stock receipt/consumption remain in #69
and #79–#81. User acceptance does not authorize an automatic merge or a production
deployment. Those are separate operations. The local combined release also retains
Vehicles #47; that separate vehicle feature is **not part of this PR**.

## Technical evidence

The source branch uses Node 24, Next.js 15.5.28 and the locked dependencies. The
Vitest/Vite, Next.js and undici patch updates are documented in
[dependency security](dependency-security.md); no audit suppression is introduced.

Fresh PR verification on 2026-10-25:

- `npm run check`: TypeScript and 696 regular tests in 65 files passed.
- The full disposable PostgreSQL run checked 349 cases: 347 passed and two complete
  upgrade/archive cases exceeded their original 30-second limit. With the narrowly
  scoped 60-second budget, both passed on a fresh disposable target (25.3 / 30.6 s),
  including real archive restore. A new HTTP/PostgreSQL two-recipe acceptance case
  also passed: 850 g demand, 500 g across two zones, exactly 350 g confirmed purchase;
  manual checked text and Pantry quantities stay unchanged and confirmation replays.
  This covers 350 distinct PostgreSQL cases; it is not described as a single
  350-case green invocation.
- `npm run test:e2e`: all 50 real-Keycloak/Chromium browser and HTTP cases passed
  on desktop/light and mobile/dark using isolated synthetic services.
- `npm run build`: production app and all three maintenance/operator CLIs passed.
- `npm run check:installer`: Bash syntax and ShellCheck 0.10.0 passed.
- Production and full npm audits: zero findings; 228 relative documentation
  links/headings and `git diff --check` passed.

Earlier, separately identified evidence remains available in the owning contracts
and GitHub issue handovers. In particular, the old combined local release's
357-case PostgreSQL run found a missing historical verifier chain and a stale
migration-count assertion. Both were fixed; all affected cases were rechecked.
That historical mixed result is not presented as a single green PR-branch run.

| Area | Evidence / behavior checked |
| --- | --- |
| Exact amounts | `planning-demand`, `pantry-quantities`, quantity validation; two recipes/zones/weeks: 850 g demand − 500 g stock = 350 g purchase; sum exact fractions before rounding |
| Recipe copies | PostgreSQL recipe/starter suites and recipe UI tests; revisions, archive/edit retention, all-50 import, concurrent retry and atomic rollback |
| Meal planning | Meal UI/PostgreSQL suites; target portions and explicit snapshot refresh; archive/edit does not silently change saved meals |
| Stock identity | Pantry-stock/link suites; explicit ID/UUID pair and compatible units; matching names and unassigned stock never infer a link |
| Shopping confirmation | Procurement UI/PostgreSQL suites; fresh stock/inputs, expiry/manual decisions, immutable receipts, concurrent replay, checked purchases, surplus and preserved manual positions |
| Household/module access | Domain HTTP inventory, household/network tests and real RLS; A/B, revoked access, CSRF, captured revisions, late responses and draft disposal |
| Standalone modules | Planning-only recipe/catalog/weekly/manual-list paths, Pantry-only, both modules and disable/reactivation; no hidden cross-module requests |
| Existing data | Pantry/Planning migration and household-upgrade/archive suites; old free-text shopping quantities, non-convertible units, stable references, disabled data and document bytes retained |
| Operations | Owning table/purge inventories, forced RLS, restricted-role provisioning, historical schema drift, checksums and real PostgreSQL archive round-trip |
| Browsers | Isolated Keycloak/PostgreSQL Chromium suite, desktop/light and mobile/dark, including all-50 import → edit/archive → scaled meal and every domain method's access boundary |

See [development commands](development.md) for the full `check`, `test:postgres`,
`test:e2e`, installer, audit and build procedures. PostgreSQL/browser fixtures use
new disposable targets and synthetic accounts; never application data.
The full-module upgrade/restart and real archive-restore tests have a local
60-second CI budget because they execute repeated complete migration/verification
passes and actual archive tools. Other PostgreSQL tests retain the 30-second limit;
no assertions, RLS checks or subprocess deadlines were removed.

## Updating an existing installation

Use the normal [installer update](../installation/README.md#update-monura) and
[household operator contract](household-operations.md). Take and verify a complete
backup of the actual application database, Keycloak, uploads and private
configuration, including disabled module data. Apply owning migrations and provision
and verify the restricted role before serving traffic. Published migration names,
SQL payloads and checksums are immutable; never reset a ledger or delete stock to
make a mismatching installation start.

This PR adds Pantry v4 (stable standard-item reference UUIDs) and Planning v3–v6
(recipes, meals/runs, procurement previews/generated origins, starter provenance).
Earlier verifiers are retained by the latest Planning verifier. Existing IDs,
amounts, free-text shopping rows, notes and checked flags are preserved. Starter
recipes are offered for explicit selection; existing households are not seeded.

Different names do not require rebuilding food inventory. For example, link the
Planning ingredient **Eier** explicitly to the existing Pantry standard item **Ei**
under **Planning → Week plan → Review ingredient stock → Link Pantry item**.
Both must use compatible units, such as `pcs`; g↔kg and ml↔l are convertible,
count↔mass is not. Existing stock positions must refer to that standard item.
Until linked, stock is unassigned and the preview leaves the full measured demand
needed. No singular/plural/synonym match is inferred. One Pantry reference may
serve only one Planning ingredient, preventing double counting; consolidate
parallel recipe ingredients deliberately, keeping the existing stock identity.
See [stock linking](planning-pantry-stock.md) and
[starter import](planning-swiss-starter-recipes.md).

Legacy free-text units/amounts stay visible for manual review. They are neither
parsed into fabricated quantities nor converted by assuming package contents.
Confirmed shopping updates do not themselves receive or consume physical stock;
record those movements separately until #81 implements the confirmed workflow.

## Local deployment evidence and boundaries

The separately authorized local update on 2026-10-25 retained the existing vehicle
feature and the same selected application database, Keycloak and upload volumes.
A writer-quiescent backup was verified before migration. Exact before/after table
fingerprints proved all pre-existing rows and historical ledger entries retained;
only Planning v6 and two initially empty provenance tables were added. Private
backup paths, identities, credentials and screenshots remain outside tracked files.

The PR's Vehicles migration chain still ends at v10. The existing local combined
release additionally contains the separate #47/v11 vehicle work. An installation
already running Vehicles v11 must retain that work when integrating this PR, or
merge it separately before deployment. Replacing that combined release with this
PR alone would be a schema downgrade, correctly rejected by the version checks.
Never remove a newer ledger entry or rewrite a checksum to bypass that check.

The local app's health, existing member/admin login, module APIs, 50-entry chooser,
weekly planning and administration passed read-only desktop/light and mobile/dark
checks. No recipes were automatically imported into existing households. This local
operation does not establish a production-like HTTPS rollout or restore rehearsal.

## Acceptance limits

The user's explicit functional approval supersedes older “human acceptance pending”
statements in the #70–#77/#82 implementation snapshots. It does not establish:

- a cook-through or culinary/taste validation of every one of the 50 recipes;
- physical Android/WebView, Safari or every keyboard/device combination;
- a production HTTPS/reverse-proxy upgrade or a restore of real production backups.

Those remain clearly scoped follow-up validation, not an assertion that the
implemented functions or the user's PR approval are still awaiting acceptance.
#78 records the integrated handover; #68/#78 may close with the implementation PR.
#82's functional delivery is accepted; its separate all-recipe culinary-review criterion
remains open without changing the user's functional approval for this PR.
