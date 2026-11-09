# Test selection and fixtures

- Commands and suite ownership are in `docs/development.md`; selection is implemented
  once in `scripts/run-tests.mjs`. Forward Vitest arguments through the npm commands.
- `npm run test:unit` includes UI, service, security, installer and boundary tests;
  it excludes only `tests/postgres-*`. Focused owner suites omit cross-cutting coverage.
- `npm run test:postgres` fails without an explicit disposable DB URL. Real PostgreSQL
  verifies rollback, advisory locks, concurrent writes, catalogs and RLS; `pg-mem` does not.
- Real DB fixtures create uniquely named schemas/roles and clean up their own targets.
  Never reset `public`, reuse real login credentials or use a production upload root.
  Keep reconstructed legacy fixtures and expected migration counts aligned with the
  published owning registries; exercise historical drift checks after new migrations.
- Fresh Recipes/Planning fixtures use the actual production catalog and owning v1/v7
  runtime. Historical v6 fixtures explicitly seed published legacy input using
  `helpers/legacy-planning-schema.ts`; never downgrade the runtime to satisfy them.
  Keep all 31 PostgreSQL module selections separately bounded. Full browser acceptance
  also restores actual Monura/Keycloak databases and protected files before new login.
  Desktop/mobile projects use separate app processes with the same persistent fixtures;
  keep zero retries and fail memory restarts instead of retrying lost sessions.
- Reuse `helpers/household-auth-fixture.ts` for synthetic session/membership fixtures.
  Keep unexpected and cross-module fetch requests failing in UI tests.
- Prefer behavior assertions. Keep architecture assertions for ownership/security
  properties; avoid adding source-string assertions merely to enforce an extraction.
- Keep integration coverage for cross-module isolation even if owner suites are split.
  Restore timers, environment, sessions, pool overrides and temporary fixtures after use.
