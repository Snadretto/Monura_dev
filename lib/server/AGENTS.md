# Server ownership and access

- Route handlers parse HTTP and delegate rules to the owning Core/module service.
  Authenticate and enforce module access before lazy-loading the backend.
- Follow `docs/household-access-boundary.md` for domain conversion. A preliminary guard
  followed by global SQL is not a household transaction. Use the authenticated snapshot,
  restricted role/RLS, composite ownership references and context-bound file access.
- Core admin privileges manage metadata; they do not imply membership or domain access.
  Grants/revocations and their audit records commit or roll back together.
- Migrations are forward-only and checksummed; preserve historical payloads, including
  Budget's frozen data-migration definitions. Current defaults may differ intentionally.
  New latest verifiers must retain earlier schema checks as well as validate their
  new tables. Verification fixes must not rewrite published SQL/checksums.
- `scripts/module-config.mjs` is the shared Node/browser module catalog implementation;
  the TypeScript files are adapters, not a second catalog to maintain.
- Preserve generic external 500 errors, cookie/no-store behavior and verified DB TLS.
- Run the owning suite and shared route/boundary tests. SQL, migration, lock and access
  changes also require `npm run test:postgres` against a disposable database.

- Recipes/Planning integrations (#92) use `households/coordination.ts` and the
  `integrations/recipes*.ts` wrappers. Each step uses a separate owner transaction
  and a live purpose-bound lease/proof; never accept JSON as an owner read. All
  Planning/Recipes mutations acquire the shared mutex before retained Core row
  locks. Final generated-list/run/receipt writes are one Planning commit. Read #93 in
  `docs/planning/recipes-module-acceptance.md`: fresh owning initialization is atomic,
  existing legacy data needs explicit offline handover, and incomplete preparation
  stays blocked. Never auto-promote ownership or clear immutable history.
