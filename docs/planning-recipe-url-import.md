# Reviewed recipe URL imports (#79)

Current extraction checkpoint (#92): [authorized stock/run/shopping integrations](planning/recipes-module-integrations.md)
are connected under their own effective module combinations. Canonical stock/link routes
are Recipes-owned, source proofs and full fingerprints protect separate owner steps,
and final list/run/receipt writes stay atomic. Production rollout/startup remains gated
through #93; dated earlier release evidence below remains historical.

Extraction checkpoint (#91, 2026-11-09): the owning UI is now **Recipes → Recipe book**
and **Recipes → Week plan**, with canonical `/api/recipes` requests. Planning owns
shopping lists. The production Recipes gate remains closed through #92–#93; stock/run/
shopping integrations await #92. See [the current UI checkpoint](planning/recipes-module-ui.md).
Dated implementation and acceptance evidence below describes the earlier release.

Planning → Recipes → **Import recipe from URL** reads public HTML pages containing
Schema.org `Recipe` JSON-LD into an editable, household-local draft. Several Recipe
objects require explicit selection. Title, original ingredient text, preparation,
yield and author/publisher attribution are shown for review. Fetching, selecting,
editing and discarding previews persist nothing.

## Review and save

- Confirm base servings. Ranges, alternative/missing yields and cakes/loaves remain
  blank. “12 Stück” is not assumed to mean twelve servings.
- Explicit `g`, `kg`, `ml`, `l`, `pcs` and German equivalents are recognized. Decimal
  commas and exactly representable fractions such as `½ l` or `1 1/2 kg` become
  decimal strings. Nonterminating fractions, ranges, EL/TL/cup, packages, quantities
  without units and missing amounts remain manual. Ambiguous separators such as
  `1.000`/`1,000` also require review. No density/package/count guess.
- Explicitly choose an existing household ingredient or name a new one and choose
  its preferred unit. Matching names never select an identity or a Pantry link.
  Existing ingredient properties/links remain intact; stale revisions require
  refreshing the choices and reviewing again. Repeated newly named rows in one
  confirmation reuse that ingredient if units are compatible. Existing household
  names require explicit reuse or a distinct new name.
- Confirm each measured amount/unit or keep a manual-check note. Review title,
  preparation, attribution and source, tick the review checkbox and **Save reviewed
  recipe**. Further field edits clear that confirmation.

Recipe and new ingredients commit or roll back together through the existing
household transaction and Planning mutation lock. Attribution is appended to
preparation as `Source attribution: …`; original ingredient text starts as an
editable note. The final fetched URL uses the existing `source_url`. No table or
migration is added. Saved copies use the normal editor/archive/weekly/procurement
workflows. Importing itself never changes meals, shopping lists or stock.

Closing/Escape retains the draft, cancels an unfinished fetch and restores focus.
**Resume URL import** reopens it; discarding asks first. Closed drafts participate
in the household switch guard. Household unmount aborts requests and ignores late
results. Saving disables close/re-entry. If a confirmation response is lost, check
the recipe book before retrying: separate confirmed saves using existing ingredients
can create separate copies.

## Sources and manual fallback

Supported structured data includes top-level objects/arrays, `@graph`, Recipe type
arrays/Schema.org URLs, text/HowToStep/HowToSection preparation and explicit serving
counts. Unsupported/malformed data, blocked pages and provider errors retain manual
entry with a source link. No browser/script execution, remote JSON-LD contexts,
image download, provider login or paywall bypass is used. Pages requiring scripts
or compressed responses may need manual entry. This is not a general scraper.

A public [Betty Bossi Älplermagronen page](https://www.bettybossi.ch/de/rezepte/rezept/alplermagronen-mit-apfelmus-10002109/)
was smoke-tested on 2026-11-08 through the actual protected transport/parser: one
Recipe and 13 ingredient rows were found; nine rows retained manual quantity/unit
review rather than guessed conversions.
This is evidence for that page at that time, not a guarantee for all provider pages
or quantities. Regular tests never depend on live providers.

## HTTP and storage contract

Both POST routes are Planning-owned and load the backend only after authentication,
effective module policy, household revision and Origin/CSRF checks. Instance admin
privilege grants no domain access. Results/errors are `private, no-store` with
`Vary: Cookie`. Application/provider cookies and credentials are never forwarded.

| Endpoint | Request | Result |
| --- | --- | --- |
| `/api/planning/recipe-import` | `{ "url": "https://…" }` | `{ preview: { sourceUrl, recipes, warnings } }`, suggestions only |
| `/api/planning/recipe-import/confirm` | Reviewed fields below | 201 `{ recipe }`, existing Recipe DTO |

Confirmation accepts `reviewed: true`, `title`, decimal-string `base_servings`,
required `instructions` (≤18,000), required `attribution` (≤500), `source_url`, and
1–200 `ingredients`. Each row has `quantity`, `unit`, `note` plus either
`ingredient_id`/`expected_revision` or `name`/`preferred_unit`. Mixed choices and
unknown fields fail. Existing recipe validation still checks title, quantities,
servings, dimensions and manual notes. Confirmation does not refetch: edited drafts
are user input, not trusted provider assertions.

## Network and output boundary

- HTTP/HTTPS default ports only; no userinfo, internal/single-label hostnames or
  nonpublic/reserved IPv4/IPv6. Normalization also blocks alternate IPv4 notations.
  IPv6 permits global unicast excluding special/transition/documentation space.
- Resolve every hop; reject empty/private/mixed DNS answers. Pin the selected
  answer through the connection lookup while retaining original Host/TLS hostname
  and certificate verification. No connection pool or environment proxy is used.
- At most three individually checked redirects, no HTTPS→HTTP downgrade. One
  eight-second deadline covers DNS, redirects and streaming; cancellation prevents
  late DNS answers opening connections. Four concurrent previews per process;
  excess requests fail without queuing.
- At most 16 KiB headers and 2 MiB HTML, including streamed bytes without a declared
  length. Only status 200 HTML/XHTML with identity encoding. Generic provider errors
  do not disclose DNS/socket details.
- Parse without script execution/resource loading. Strip markup, active elements
  and control/bidirectional override characters. Render through React text/controls,
  never an HTML sink. Bound HTML traversal (100,000 nodes), JSON-LD blocks (100),
  recipes (20), JSON traversal (20,000 nodes, depth 40) and editor fields/rows.
  No silent truncation.

References: [Schema.org Recipe](https://schema.org/Recipe),
[OWASP SSRF prevention](https://cheatsheetseries.owasp.org/cheatsheets/Server_Side_Request_Forgery_Prevention_Cheat_Sheet.html),
[Node HTTP](https://nodejs.org/docs/latest-v24.x/api/http.html),
[recipe storage](planning-recipes.md), [household boundary](household-access-boundary.md).

## Verification

Offline parser/HTTP fixtures cover missing/malformed/multiple recipes, amount/yield
ambiguity, safe output, pinned DNS, IPv4/IPv6/redirect rejection, limits, deadlines
and cancellation. UI tests cover explicit identities/review, fallback, conflicts,
closed draft guards and late results. Disposable PostgreSQL checks atomic rollback,
concurrent names, stale/cross-household identities, Planning-only operation, no list
writes and context/CSRF/revision/admin boundaries. The browser case uses synthetic
preview data and real confirmation; the unsafe-URL check uses the real endpoint.
Human acceptance and deployment remain separate operations.

Final verification on 2026-11-08, Node 24.22.2:

- `npm run check`: TypeScript and 803 regular tests in 69 files passed.
- `npm run test:postgres`: all 365 cases in 31 files passed on a task-owned,
  disposable PostgreSQL 16, including real archive dump/restore; the new import
  transaction suite also passed separately (7 cases).
- `npm run test:e2e`: all 52 cases passed on isolated Keycloak/PostgreSQL/Chromium,
  desktop/light and mobile/dark, including the new reviewed import save in both.
- `npm run build`: production application and three operator CLIs passed.
- Production/full npm audits: zero findings. Relative documentation paths and
  `git diff --check` passed.

All disposable test services were removed. The existing local Docker installation
was not redeployed. Real-device, user and production acceptance are not inferred
from these automated checks.
