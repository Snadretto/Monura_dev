# Dependency security remediation (#65)

This records the root application's npm dependency remediation for
[#65](https://github.com/Snadretto/Monura_dev/issues/65). It contributes to the
dependency gate in #64 and #55, which were subsequently user-approved and merged via
PR #67. Security audit results remain dated observations; they do not establish physical
device or production operational validation. Current Planning approval and checks are
recorded in [the #78 handover](planning-acceptance.md).

## Next.js patch during #80 verification (2026-12-06)

The [#80 PR run](https://github.com/Snadretto/Monura_dev/actions/runs/47703676276)
stopped before application tests at the production npm audit. Next.js 15.5.28 is
affected by the newly published moderate findings for
[SVG image handling](https://github.com/advisories/GHSA-7qx7-33qx-rqx2),
[Edge response headers](https://github.com/advisories/GHSA-f3mh-rxg3-f5g2) and
[forwarded responses](https://github.com/advisories/GHSA-pc58-hwjq-p385).

Next and its matching `@next/env`/SWC lock entries move to **15.5.29**, the patched
version identified by these advisories. This remains within the existing 15.5
line; unrelated package versions and audit thresholds are unchanged. The finding
is patched rather than suppressed. Fresh production and full (explicitly including
development dependencies) audits report **zero findings** on 2026-12-06. Application
checks and the production build are repeated on the patched runtime; the #80 issue
and PR record the results separately from live-provider or deployment acceptance.

The user subsequently withdrew public recipe search. The independent security
patch and its audit gates are retained; the withdrawn provider integration is not
a prerequisite for this fix. The final PR describes the retained fixes and cleanup.

## Recipe import dependencies (2026-11-08)

The [reviewed URL importer (#79)](planning-recipe-url-import.md) adds direct runtime
dependencies `ipaddr.js` 2.5.0 for IP classification and `parse5` 8.1.1 for inert HTML
parsing. `parse5` previously existed only through development tooling; its updated
`entities` 9.0.0 dependency is now also needed at runtime. Production and complete
npm audits report zero findings at this checkpoint. No audit suppression is added;
network target checks, byte/deadline limits and safe output remain application rules.

## Test-tooling patch follow-up (2026-10-22)

The [first fixture-repair CI](https://github.com/Snadretto/Monura_dev/actions/runs/39820499031)
passed its production audit but stopped at the complete audit: three affected
development packages (two moderate, one high). Registry advisory changes made the
previously clean Vitest/Vite lockfile fail the existing gate.

Vitest and its matching internal packages move from 4.1.11 to **4.1.12**; the Vite
override moves from 7.3.6 to **7.3.7**. These patch releases address the
[manual-mock injection](https://github.com/advisories/GHSA-qxg6-89mg-rqv8),
[Windows redirect-mock bypass](https://github.com/advisories/GHSA-xp26-3454-mjgp)
and the reported Vite findings; see the
[Vite patch release](https://github.com/vitejs/vite/releases/tag/v7.3.7).
Unrelated packages, including Rollup, production dependencies and native-platform
metadata, retain their prior lockfile entries. No audit suppression or severity
threshold change is used.

Node 24.14.0 verification: clean `npm ci`, both exact CI audit commands (zero findings
at every severity), and `npm ls vitest @vitest/mocker vite rollup --all` passed.
`npm run check` passed TypeScript and all **685 regular tests in 63 files** on
Vitest 4.1.12. Remote CI results are recorded in the #78 handover.
The separate [browser fixture repair](household-acceptance.md#browser-fixture-alignment-for-recipe-planning-2026-10-22)
already passed the complete 48-case local Chromium/HTTP suite. This remains technical
evidence; human/device acceptance and production deployment are separate.

## Next.js patch before local deployment (2026-10-22)

A later fresh audit on the same day reported one critical affected package, `next`
15.5.27, through the [SVG image-optimization advisory](https://github.com/advisories/GHSA-2464-fhr4-w9xw)
and [Server Actions denial-of-service advisory](https://github.com/advisories/GHSA-p3m5-59mp-jv5r).
The application does not use `next/image` or application Server Actions, but the
findings are patched rather than suppressed. Next and its matching `@next/env`/SWC
packages move to **15.5.28**, preserving unrelated lockfile entries and existing
major versions. See the [maintainer release](https://github.com/vercel/next.js/releases/tag/v15.5.28).

The lockfile audit returns zero findings. Deployment verification and tested revisions
are recorded with the local deployment; this dated result does not replace a fresh
audit before future releases.

## Baseline and selected fixes

On 2026-10-11, Node 24.21.0 and a clean `npm ci` reproduced the 2026-10-10 findings:
the full audit reported 13 affected packages (3 critical, 6 high, 4 moderate), including
5 production packages (1 critical, 4 high). These are affected-package counts, including
propagated findings, not independent exploit counts or evidence of exploitation.

The following versions were recorded in the 2026-10-11 lockfile. No audit exclusions or
advisory suppressions were added. The full original advisory list is retained in #65.

| Package | Previous | Updated/disposition | Dependency path |
| --- | --- | --- | --- |
| `next` | 15.5.20 | 15.5.27 | Direct production dependency |
| `postcss` | 8.5.10 | 8.5.29 | Next and Vite; existing override updated |
| `nanoid` | 3.3.11 | 3.3.20 | Next/Vite → PostCSS |
| `sharp` | 0.34.5 | 0.35.5 | Optional Next image processing dependency |
| `source-map-js` | 1.2.1 | 1.2.2 | PostCSS and jsdom → css-tree |
| `vitest` | 3.2.7 | 4.1.11 | Direct development dependency |
| `@vitest/mocker` | 3.2.7 | 4.1.11 | Vitest |
| `tinypool` | 1.1.1 | Removed | Vitest 4 no longer depends on it |
| `vite-node` | 3.2.4 | Removed | Vitest 4 uses Vite's module runner |
| `vite` | 7.3.6 | 7.3.6 retained; propagated PostCSS finding cleared | Vitest/mocker; existing override retained |
| `immutable` | 4.3.8 | 4.3.9 | pg-mem, development only |
| `moment` | 2.30.1 | 2.31.0 | pg-mem, development only |
| `undici` | 7.28.0 | 7.30.0 | jsdom, development only |

Next stays on its existing major version. Its declared range now starts at 15.5.27,
which includes the SSG/ISR corrections as well as the earlier Server Action, SSRF,
image processing and Windows fixes. Next's optional dependency range in that release
accepts sharp 0.35, so no incompatible sharp override or new direct runtime dependency
is needed. All platform-specific sharp/libvips packages are refreshed in the lockfile.

Vitest 3 has no patched release for the reported redirect-mock issue. Version 4.1.11
is the corrected release on the next major; moving directly to Vitest 5 is unnecessary.
The migration removes tinypool and vite-node instead of forcing incompatible versions
of their internal APIs. The existing test runner, config, mock assertions and suite
selection remain compatible; no test expectations were weakened or skipped.
The explicit PostCSS override remains necessary because Next declares an older exact
PostCSS version. Vite and esbuild overrides are otherwise unchanged.

The other updated packages stay within their consumers' declared compatible ranges.
Changes to supporting Vitest/native packages are consequences of the selected updates;
this is not a general application/framework upgrade.

## Exposure and evidence boundaries

- Next is production code. The root application uses App Router and route handlers,
  with no `next/image` imports, `"use server"` application actions, configured rewrites,
  custom Next HTTP server or root catch-all page found at the checked baseline.
  The retained Docker runtime is Linux. These observations narrow specific advisory
  prerequisites; they are not used to dismiss or suppress any of the reported findings.
- PostCSS, nanoid and source-map-js enter production dependency analysis through Next's
  CSS tooling; Vite additionally uses PostCSS during tests. The application does not
  intentionally process household-supplied CSS/source maps. Updating the processing
  libraries protects the build/tooling boundary without depending on that assumption.
- sharp is an optional production dependency of Next. Its native libraries must be
  checked independently of the npm package version; an audit alone cannot verify a
  globally installed libvips or the bytes shipped in a different runtime image.
- Vitest/mocker/Vite run in the development/CI test context. The application does not
  mount their mock plugins or serve their development WebSocket as a production API.
  tinypool's worker option gadgets and the redirect-mock file-read sink are still
  removed or corrected rather than accepted on exposure grounds.
- immutable/moment are used by pg-mem in tests, and undici by the jsdom test environment.
  These do not replace Node's built-in production `fetch` or form direct production
  application dependencies. Their findings were also corrected.

## Repeatable verification

Use Node 24 and a clean install. Run the existing shared checks; a zero-count npm audit
does not replace behavior tests or prove the absence of all vulnerabilities.

```sh
npm ci
npm audit --omit=dev --audit-level=low
npm audit --audit-level=low
npm ls next nanoid postcss sharp source-map-js vitest tinypool immutable undici moment @vitest/mocker vite vite-node --all
npm run check
npm run build
npm run test:e2e
npm run check:installer
```

CI now runs both production and complete audits immediately after installation.
Any severity from low upwards fails the job, as does a registry/audit error. No fallback
to success is configured. Registry advisory changes can therefore block a previously
green lockfile and require a fresh investigation.

For PostgreSQL checks, follow [development setup](development.md) and explicitly set
`MONURA_TEST_DATABASE_URL` to a disposable database. The archive test additionally
requires `MONURA_TEST_POSTGRES_TOOLS_CONTAINER`; never use an application database.

## Verification record

On the 2026-10-11 local verification, both JSON audits returned exit status 0 and zero
findings at every severity. `npm ls --all` also completed without an invalid dependency
tree. A clean `npm ci` reproduced the updated installation.

The verification completed successfully:

- `npm run check`: TypeScript and 462 tests across 50 suites on Vitest 4.1.11.
- `npm run test:postgres`: 215 tests across 19 suites on a dedicated disposable
  PostgreSQL 16 container, including the real archive backup/restore case.
- `npm run test:e2e`: all 46 existing Keycloak/PostgreSQL browser/HTTP scenarios,
  Chromium desktop light and mobile dark. This retains the route-coverage limits
  described in [household acceptance](household-acceptance.md).
- `npm run build`: Next production build and all three maintenance/operator CLIs.
- `npm run check:installer`: Bash syntax and ShellCheck.
- Both exact CI audit commands above: zero vulnerabilities, exit status 0.

The native image smoke checks encode/decode/resize an 8×8 synthetic PNG, JPEG and AVIF,
and decode a synthetic SVG. On the host (Linux glibc, Node 24.21.0), sharp reported
0.35.5 with libvips 8.18.7, libheif 1.23.5 and librsvg 2.63.2. A separate local build
using the unchanged production Dockerfile also succeeded. Its standalone Alpine 3.24.2
runtime (Node 24.21.0) loaded sharp 0.35.5/libvips 8.18.7 and passed the same format
checks with networking disabled. That runtime does not individually export the other
native component versions; those are not inferred from the host report. Test packages
Vitest, jsdom, pg-mem, tinypool and vite-node could not be resolved in the final image.
This verifies the local built artifact, not any existing deployed container.

The final check results and commit/CI status are recorded in the #65 handover. The
dependency remediation does not authorize deployment or close #64/#55. Their remaining
human and operational acceptance must be completed separately.

The first GitHub CI run on `26b067e` passed both audits and every check except one of
the 46 browser cases. The desktop SSO re-login case aborted its explicit navigation
after removing the session cookie while the previous workspace was still mounted;
pending authenticated requests or revalidation can redirect that page on expiry.
The test now navigates to `about:blank` before removing only Monura's cookie, retaining
Keycloak's live SSO cookies and all fresh-household-selection assertions. No application
authorization, test timeout or retry policy changes. The subsequent CI result is
recorded in the issue handover.

## Maintainer references

- [Next 15.5.27 release](https://github.com/vercel/next.js/releases/tag/v15.5.27)
  and [SSG/ISR advisory](https://github.com/advisories/GHSA-mcj8-r9mp-w47p).
- [Vitest/mocker corrected versions](https://github.com/advisories/GHSA-82fw-gwwq-j7x9)
  and [Vitest 4 migration](https://v4.vitest.dev/guide/migration.html).
- [PostCSS incomplete-fix advisory](https://github.com/advisories/GHSA-fxqj-rqcc-2cmp).
- [sharp native librsvg advisory](https://github.com/advisories/GHSA-wq5f-xc86-pv6w).

## Test dependency patch before Swiss starter deployment (2026-10-25)

A fresh full audit reported `undici` 7.30.0 through jsdom. The lockfile moves only this
transitive development dependency to 7.30.1, within its existing compatible range,
addressing the EventSource memory, integrity-token and excessive content-encoding
advisories. See the [maintainer release](https://github.com/nodejs/undici/releases/tag/v7.30.1)
and [reviewed advisory](https://github.com/advisories/GHSA-4qv8-2p9j-2685). Both production
and full lockfile audits return zero findings on this date. No major upgrade or override
was needed, and unrelated lockfile platform metadata is preserved.
