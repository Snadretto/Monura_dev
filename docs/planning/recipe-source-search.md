# External recipe search: access review and implementation proposal (#80)

Status: provider access review started on **2026-12-05**. This document does not
claim a delivered search feature or approved provider integration. Issue
[#80](https://github.com/Snadretto/Monura_dev/issues/80) stays open.

The latest user decision on **2026-12-05** limits #80 to **Betty Bossi only**.
Migusto was initially selected alongside Betty Bossi, then explicitly deferred to
standalone [#117](https://github.com/Snadretto/Monura_dev/issues/117). Its access
findings below are retained as research for that separate issue; Migusto is no
longer required to complete #80 or Epic #69. This change does not approve the
browser-helper alternative or resolve Betty Bossi's outstanding access conditions.
An unavailable selected source must not be replaced without a new user decision.
No paid service or provider account has been ordered, and no provider has been
contacted.

## Verified starting point

The active root application already supports a bounded public-page URL preview and
explicit, reviewed saving into the Recipes-owned household book:

- `app/api/recipes/import/route.ts` admits Recipes read access through
  `withHouseholdApiTransaction` before loading the owning backend.
- `lib/server/modules/recipes/recipe-import-service.ts` previews without writes;
  confirmation validates the complete draft and atomically saves the recipe and
  explicitly chosen ingredients in the caller's owning transaction.
- `lib/server/recipe-sources/` provides the pinned-DNS transport and text parser.
- `components/modules/recipes/recipe-url-importer.tsx` retains a reviewable draft,
  cancellation and explicit ingredient choices. It currently accepts a typed URL;
  a selected search result would need a guarded handoff to this component.

See [URL-import constraints](../planning-recipe-url-import.md) and the owning
[API contract](recipes-module-api.md). Public readability or Schema.org data
demonstrates technical extraction only; neither establishes integration rights.
This review does not change or newly approve the existing URL import.

## Provider evidence, 2026-12-05

Only public, unauthenticated pages were read. No application data, credentials,
cookies or household stock were sent. Live provider HTML is not checked into the
repository or used as a recipe-content fixture.

| Provider | Technical observation | Conditions and outstanding access | Integration decision |
| --- | --- | --- | --- |
| Betty Bossi | Homepage and `robots.txt` returned HTTP 200. The homepage's recipe-search links use `/de/suche/`. Robots excludes `/de/suche/` and `/fr/recherche/` for all user agents. No automated search request was made to those routes. | AGB section 1 limits the platform to private use and requires prior written consent for commercial use. Section 14 contains restrictions on reproduction, transmission, modification, linking and redistribution of protected platform content. No documented third-party search API, applicable permission, API quota or integration price was confirmed by this review. | Do not implement automated search-page scraping or use internal endpoints to evade the excluded route. Obtain an approved integration route and usage terms, or ask the user to change scope. |
| Migusto (deferred to #117) | Homepage, robots, FAQ and one public search request returned HTTP 200. `/de/rezept-uebersicht?q=R%C3%B6sti` returned a server-rendered result page titled for Rösti with matching recipe links. Robots allows public paths and excludes login/profile routes. | The footer's `/de/agb` points to Migros Account conditions. Direct retrieval of that redirect and Migros's general legal page returned HTTP 403; the browsing tool exposed only a JavaScript shell. Applicable recipe-search/reuse terms, attribution requirements, quotas and integration pricing remain unconfirmed. An accessible page and permissive robots are not a reuse licence or supported API contract. | Outside #80. Retain these findings for #117; confirm terms, supported access and renewed implementation selection there. The retrieval failure does not establish that Migusto prohibits integration. |

Primary references checked:

- [Betty Bossi robots](https://www.bettybossi.ch/robots.txt),
  [homepage](https://www.bettybossi.ch/de/),
  [AGB, especially sections 1 and 14](https://www.bettybossi.ch/de/magazin/artikel/agb-allgemeine-geschaeftsbedingungen/).
- [Migusto robots](https://migusto.migros.ch/robots.txt),
  [public search used for the single technical probe](https://migusto.migros.ch/de/rezept-uebersicht?q=R%C3%B6sti),
  [FAQ](https://migusto.migros.ch/de/faq),
  [linked AGB](https://migusto.migros.ch/de/agb),
  [AGB redirect target](https://account.migros.ch/legal/ONE_AGB),
  [linked legal page](https://www.migros.ch/de/content/rechtliche-informationen).

These are dated observations, not a legal determination. Recheck terms and access
before activation. No provider integration cost is known; do not enter zero as an
assumed licence price. No advertised advertising/product-placement price is a
recipe-search API quote.

## Required scope decision

Issue #80 explicitly requires a new user decision if the selected provider cannot
be integrated as specified. Deferring Migusto does not answer the remaining
Betty Bossi access question. There are two concrete paths for Betty Bossi:

1. **Retain direct search inside Monura (recommended for the original scope).**
   First establish approved access and terms for Betty Bossi. The
   implementation below remains the target. Research is complete enough to ask
   the access questions below; the runtime integration is not delivered yet.
2. **Approve an interim browser search helper.** Monura offers a link to Betty
   Bossi's public search interface. Search results stay on its website;
   users return with a recipe URL and use the existing review/import workflow.
   Monura neither scrapes search pages nor presents an in-app result list. Opening
   the provider discloses the user's query/IP under that provider's own terms;
   use an explicit action, a new tab and `noreferrer noopener`. This changes #80's
   acceptance scope and does not resolve recipe-copying rights. It needs explicit
   approval before implementation and must not be described as direct search.

A user scope decision does not replace any required provider permission. Keep the
current direct-search acceptance criterion unchecked until the approved scope is
actually implemented and verified. Do not automatically close #80 or Epic #69.

## Questions ready for provider access clarification

The project owner can request the following from Betty Bossi; sending a request
is a separate action and has not been authorized or performed here. The same
questions can be reused when assessing additional providers under #117:

1. Is third-party, user-initiated recipe search permitted in a self-hosted private
   household app? Would the terms differ for a future free public app?
2. Which supported API or public interface may Monura use, and how is access
   provisioned? Are server-side search and individual recipe previews both covered?
3. Which fields may be displayed, temporarily processed and saved in a private
   household recipe book? Can users retain their reviewed copy? Images and full
   catalog ingestion are outside the proposed integration.
4. What attribution, source-link, cache, retention, deletion and redistribution
   requirements apply? Are any recipes or premium contents excluded?
5. What rate/concurrency limits, credentials, geographic restrictions and change
   notices apply? What are the actual setup, recurring and usage costs?

Record the applicable permission reference and operational limits before enabling
an adapter. Secrets remain outside tracked files. Do not publish private provider
correspondence or credentials as proof.

## Proposed implementation after access clarification

This is a design proposal, not a list of existing APIs or environment variables.

1. Add a Recipes-owned source registry initially containing only `betty-bossi`,
   with an exchangeable server-side adapter. Additional adapters belong to #117.
   Model unavailable, rate-limited,
   timeout and provider-error states explicitly. Missing configuration must not
   affect recipe books, manual/URL entry or week plans.
2. Add `POST /api/recipes/sources/search` with strict `{ provider, query }` input.
   Admit authenticated Recipes read access and the captured household/session
   revision through the existing transaction wrapper before loading the backend.
   Retain Origin/CSRF, private/no-store responses and request cancellation. Return
   bounded text titles and public source URLs only; credentials stay server-side.
   Search must not query or write household domain tables. The provider request
   contains the explicitly submitted query, never internal household/session IDs,
   authorization headers, Pantry contents or budget/recipe-book data.
3. Use an approved fixed provider origin/path and bounded, public-only, pinned-DNS
   transport. Validate redirects and returned recipe URLs against the appropriate
   public recipe routes. Preserve the existing import boundary; do not generalize
   it into arbitrary authenticated fetching. Set body/time/result/concurrency bounds
   and a provider cooldown consistent with confirmed terms. Do not forward browser
   cookies or support paywall/login/captcha bypasses or background catalog crawling.
4. Add an explicit provider/query search in the owning Recipe book. Submit only on
   user action, cancel closed/superseded requests and ignore late responses. Show
   per-provider errors without disabling existing functionality. Results contain
   safe text, provider attribution and an external source link, without remote images.
5. Selecting a result hands its URL to the existing importer. Preserve any current
   draft unless the user explicitly chooses replacement. Fetching a result creates
   no recipe, ingredient, meal, stock movement or shopping item. Review and saving
   continue through the existing explicit confirmation endpoint and owning commit.
6. No new persistence or migration is currently proposed. Document the final access,
   configuration, limits, attribution and failure behavior alongside the owning
   API/UI/runtime references once those contracts are known.

## Verification required for the runtime change

Use synthetic provider replies, not copied provider recipes. Verify the Betty Bossi adapter,
strict input/URL validation, bounded output, hostile text, redirects, timeout,
cancellation, overload/cooldown, HTTP 429, missing configuration and malformed/error
responses. Check that extra household fields are rejected and no household data or
provider credentials enter outbound requests or browser DTOs.

Exercise the owning route's unauthorized/disabled-module/stale-session/CSRF
boundaries and Recipes-only access. UI checks must cover explicit submit, provider
failure, late responses, draft preservation, keyboard/focus behavior, handoff into
review and the absence of writes before confirmation. Retain existing URL-import
transport and confirmation regressions and module-network isolation.

Run focused Recipes/shared boundary checks, `npm run check` and `npm run build`
under Node 24 for runtime changes. New access/transaction/SQL behavior additionally
requires disposable PostgreSQL verification under the repository contract. Any live
smoke must be bounded and consistent with confirmed provider terms. Deployment is
a separate requested operation.

For this documentation-only access review, runtime tests/builds have not been run;
they would not verify missing provider permissions. The public probes above are
technical observations, not functional acceptance of a delivered feature.
