# Betty Bossi search in Monura (#80)

Implementation checkpoint: **2026-12-06**, awaiting configured live verification and
human review. The user confirmed direct results inside Monura; a browser search
helper does not satisfy [#80](https://github.com/Snadretto/Monura_dev/issues/80).
Betty Bossi is the only recipe source in this issue. Migusto was deferred to
standalone [#117](https://github.com/Snadretto/Monura_dev/issues/117), outside the
completion scope of #80 and Epic #69.

## Chosen access and conditions

Monura uses the **official Brave Web Search API**, restricted to indexed Betty
Bossi recipe pages. Brave is the search infrastructure, not an additional recipe
source. No automated request is sent to Betty Bossi's excluded search routes,
no internal Betty Bossi API is reverse engineered, and no browser impersonation,
login, paywall or CAPTCHA workaround is used.

The [Brave API terms](https://api-dashboard.search.brave.com/terms-of-service)
grant application integration and use of results subject to restrictions. Search
results remain transient, without a cache/database/export. Users accept the linked
use restrictions before submitting; the operator must maintain the corresponding
user/privacy terms before activation. Visible attribution includes the official,
locally served logo and “POWERED BY BRAVE”. This does not imply a partnership.

This establishes a documented contractual search route, **not a blanket legal
opinion or a licence to copy Betty Bossi recipes**. Brave likewise distinguishes
index results from rights on publisher pages in its [FAQ](https://api-dashboard.search.brave.com/documentation/resources/help-feedback).
Choosing a result only selects a URL. A separate user action reads the public page
through the existing [reviewed URL import](../planning-recipe-url-import.md).
It does not save Brave's result title/snippet. Recipe-content use must comply with
the publisher's terms and applicable rights; an API key cannot grant those rights.
No new automatic recipe-content ingestion is introduced by #80.

### Access review and alternatives, 2026-12-05–06

| Route | Evidence | Decision |
| --- | --- | --- |
| Betty Bossi public search | [robots.txt](https://www.bettybossi.ch/robots.txt) excludes `/de/suche/` and `/fr/recherche/`; homepage search links use these routes. [AGB sections 1/14](https://www.bettybossi.ch/de/magazin/artikel/agb-allgemeine-geschaeftsbedingungen/) contain private/commercial-use and content restrictions. | Do not scrape these search routes. Public HTTP access or behaving like a browser alone does not establish reuse permission. |
| Direct Betty Bossi partner API | No supported third-party search contract, applicable permission, quota or price confirmed in this review. | Remains a future option if an approved interface is obtained; not used here. |
| Google Custom Search JSON API | [Official notice](https://developers.google.com/custom-search/v1/overview): closed to new customers; existing access ends 2027-01-01. | Unsuitable as a new long-term integration. |
| Brave Web Search API | Official [human-facing search endpoint](https://api-dashboard.search.brave.com/documentation/services/web-search), [site operator](https://api-dashboard.search.brave.com/documentation/resources/search-operators), API licence and published pricing. | Implemented behind explicit server-side configuration. Coverage/ranking comes from Brave's index, not Betty Bossi's complete live catalog. |
| Migusto | A single public `/de/rezept-uebersicht?q=R%C3%B6sti` probe returned HTTP 200 with matching links. [Robots](https://migusto.migros.ch/robots.txt) allows public routes; applicable reuse terms remain unconfirmed. | Deferred to #117. The [AGB link](https://migusto.migros.ch/de/agb) redirects to Migros Account; direct legal-page retrieval failed or exposed a JavaScript shell. This is not evidence of a blanket prohibition. |

These are dated observations. No provider account, paid plan, credit purchase,
provider correspondence or production deployment was performed by this work.

## Operator configuration and cost controls

Server-only configuration, also passed through local, production and generated
Compose definitions:

| Variable | Default | Meaning |
| --- | --- | --- |
| `MONURA_RECIPE_SEARCH_ENABLED` | `false` | Explicit activation after reviewing terms, user/privacy notices and account limits. Only literal `true` enables requests. |
| `MONURA_RECIPE_SEARCH_BRAVE_API_KEY` | empty | Confidential Search API key; never a `NEXT_PUBLIC_` setting. |
| `MONURA_RECIPE_SEARCH_MONTHLY_LIMIT` | `500` | Maximum attempted API requests per app process and UTC calendar month; integer 1–1,000,000. Invalid configuration disables search. |

Set the values in the private deployment `.env`/secret configuration, not in Git
or chat. Recreate only the app container during a separately authorized deployment.
Existing generated Compose files need these variables added to the app's environment
mapping or an appropriate private Compose override; changing `.env` alone does not
inject variables omitted from an older container definition. New installations
include the mappings. Setting enabled to `false` disables subsequent searches.

At review time the [Search tariff](https://api-dashboard.search.brave.com/documentation/pricing)
is **USD 5 per 1,000 requests**, with USD 5 monthly credits. The current
[account FAQ](https://api-dashboard.search.brave.com/documentation/resources/help-feedback)
requires a card even for a zero-prepay account. For no paid use, the account owner
must choose zero prepay, disable auto-reload and check provider-side usage limits.
Do not assume that an existing postpaid account has the same spending behavior.
No account or billing changes are authorized or performed by this implementation.

The local counter counts attempted calls, including errors/cancellations. It resets
on process restart, is independent for replicas and is not a durable spending cap.
Use the provider account's limits for an actual financial ceiling. There is no
automatic pagination, prefetching, typing-triggered search or retry. Each submission
makes at most one API call. A process admits at most two concurrent requests, spaces
starts by one second, and observes an upstream 429 cooldown (numeric Retry-After,
up to one hour; otherwise one minute).

## API and security contract

`POST /api/recipes/sources/search` requires Recipes read access, the captured
household/session revision and normal POST Origin/CSRF checks. Authentication and
module admission precede lazy backend loading. It works with Recipes alone.
There is no Planning alias, Pantry requirement or new schema/migration.

Input is exactly `{ provider: "betty-bossi", query: string, terms_accepted: true }`.
The query is 1–120 characters of recipe/ingredient text; arbitrary destinations,
search-operator syntax and extra household fields are rejected. Only the submitted
query plus fixed source and Swiss/German locale options are sent to Brave. No
household rows, identifiers, session/browser cookies or application authorization
headers are forwarded. Users are told not to enter sensitive information; explicit
query text is still disclosed to Brave under its [privacy notice](https://api-dashboard.search.brave.com/documentation/resources/privacy-notice).

Output is `{ search: { provider, engine: "brave", status, results, message? } }`.
Each result has a text title and HTTPS recipe URL on exactly `www.bettybossi.ch`.
Status is `ok`, `unavailable`, `busy`, `rate_limited` or `error`. These optional
integration states use HTTP 200; malformed inputs and access failures use normal
shared HTTP errors. Responses remain `private, no-store`, varying by Cookie.

The fixed HTTPS API origin receives the key in its required header. Transport uses
public-only validated/pinned DNS (rejecting mixed answers), normal TLS verification,
no redirects/proxy/connection reuse, an eight-second shared DNS/body deadline,
16 KiB headers and 256 KiB uncompressed JSON including streamed bytes. Only bounded
plain result titles/links leave the adapter. No snippets, images, provider error
bodies or keys reach the browser/logs. Independent strict URL checks discard
foreign/non-recipe/credential/tracking links even if site filtering is ignored.
Brave site operators are experimental; allowlisting, not the operator, enforces
recipe-source isolation. Search performs no domain queries or writes after admission.

## UI and import handoff

The Recipe book's **Search Betty Bossi** button opens the existing import drawer.
Users enter a term such as **Schweinebraten**, accept the search restrictions and
submit. Results appear directly in Monura with the recipe source and search-service
attribution. Empty results and provider/configuration/limit failures have isolated
feedback. Existing books, week plans and URL/manual entry keep working.

**Use recipe link** fills the URL field and clears the transient results. It neither
fetches the publisher page nor saves anything. **Read recipe source** uses the
existing bounded URL-import transport; replacing an existing draft needs explicit
confirmation. Field/ingredient/quantity review and atomic save remain unchanged.
Search results clear on close, selection or query change. Closing preserves the
existing recipe draft; requests abort on close/unmount/query replacement and late
responses cannot replace current results or cross households. No result catalog,
search history, preview metadata or cache is persisted.

## Verification and remaining activation work

Automated checks use synthetic answers, never copied provider recipes or a real API
key. Coverage includes transport bounds/public DNS/redirect refusal, result and
input allowlists, missing config, concurrency/monthly limits, 429 cooldown,
cancellation, errors, safe text display, retained drafts and deliberate handoff.
Real disposable PostgreSQL verifies Recipes-only admission, CSRF/revision/admin and
module boundaries, context lifetime, private DTOs and absence of domain writes.
The desktop/mobile component harness uses the production module catalog and
synthetic APIs; it is distinct from real Keycloak/full-stack acceptance.

Run Node 24 `npm run check`, targeted PostgreSQL suites, `npm run test:recipes:browser`,
`npm run check:installer` and `npm run build`. Vitest is restricted to root `tests/`
so archived local Docker release trees cannot be collected as this checkout's tests.
Verification on 2026-12-06:

- `npm run check`: TypeScript and **958 tests in 77 files** passed.
- Targeted `postgres-recipes-search` and `postgres-recipes-import`: **12 tests**
  passed on a newly created disposable PostgreSQL 16 container, without app volumes.
- `npm run test:recipes:browser`: **16 desktop/mobile tests** passed, including the
  search/selection/review/failure flow with synthetic responses.
- `npm run build`: production app and all four operator CLIs passed.
- `npm run check:installer`: shell syntax and ShellCheck passed.
- The first remote CI stopped at the production dependency audit before tests.
  Next.js and matching packages were patched from 15.5.28 to **15.5.29**, with
  unrelated lock entries unchanged. Production and full audits now report zero
  findings; the 958 regular tests, 12 PostgreSQL tests and production build were
  repeated on the patched runtime. See [dependency evidence](../dependency-security.md).

The initial broad test collection included archived release copies under `data/`;
the root include fixes that discovery defect. A broad PostgreSQL run was interrupted
and is not claimed as a pass; the two focused suites above are the executed SQL/API
evidence. The initial missing ShellCheck was resolved using its official v0.11.0
release in `/tmp`, verified against the GitHub asset digest.

A configured **live Brave API search, account activation, publisher-content rights,
human acceptance and deployment remain separate**. No live search success is claimed
without an operator-supplied key. Do not close #80 on synthetic evidence alone.

The unmodified `public/brave-search-logo.svg` comes from Brave's [official branding
assets](https://brave.com/brave-branding-assets/) ([source SVG](https://brave.com/static-assets/images/brave-logo-sans-text.svg)).
The logo remains Brave's trademark and is used for contractual attribution; no AGPL
relicensing or endorsement of Monura is claimed.

## Separately requested local test deployment, 2026-12-06

The user subsequently requested the local Docker update for testing. The local
app at `http://localhost:8000` now runs runtime commit **aa5edee**, image
`monura-local-dev:recipe-search-aa5edee`, with Node **24.23.0** and Next **15.5.29**.
A separate immutable source copy and new dependency/cache volumes preserve the
previous release. Both databases, uploads and private configuration were backed
up and verified before replacement; original recovery data was retained.

Owning schemas/restricted role, existing member/admin login and enabled APIs were
verified. Real desktop/mobile browser smoke checks confirmed the new search UI,
retained unsaved import drafts and the authenticated/private search response.
All existing application-table fingerprints, migration history, original recovery
database and upload-file hashes remained unchanged after the read-only checks.
Private backup/rollback metadata and screenshots remain outside tracked files.

No Brave key was present in local configuration. Search remains disabled and the
live route correctly reports `unavailable`; only the UI/import flow can be tested
until the operator configures the key and enables the integration. No paid service,
live Brave success or human acceptance is inferred from this local deployment.
