# Household tenancy implementation checkpoint

This describes the retained `feat/55-household-tenancy` implementation, not a completed
tenant-isolated release. Update this page when an issue changes the connected entry flow.

- #56: Core household/schema foundation, authenticated transaction boundary, explicit
  administration and audited operator bootstrap/recovery are implemented.
- #57: Verified OIDC login, current membership checks, 0/1/multiple-household selection,
  session revision, CSRF protection and Core-only entry are connected.
- #58: Protected household administration, read-only directory search, create/rename,
  explicit membership assignment/revocation and zero-module household Home are implemented.
  Household deactivation/reactivation and later module editing were explicitly approved on
  2026-10-07 and are implemented with audit, revision checks and data preservation.
- #59: Pantry/Planning services and all owning routes are context-bound, with household
  ownership, forced RLS, composite references and explicit legacy backfill migrations.
  Their retained components accept a shared household API client; see
  [the conversion contract](pantry-planning-households.md).
- #60: Budget services and all owning routes are household-bound, with v5 ownership,
  forced RLS, composite references, household-scoped recurrence/periods and private
  exports. Financial regression tests now use PostgreSQL; see
  [Budget households](budget-households.md).
- #61: Vehicles services, all owning routes, private files and OCR are household-bound,
  with v10 ownership, forced RLS, composite references and lossless legacy file assignment;
  see [Vehicles households](vehicles-households.md).
- Next is #62, which reconnects the module shell and safe household switching; #63–#64 cover upgrade
  operations and acceptance. Follow each issue's dependency/history before implementing it.

`app/page.tsx` currently renders `HouseholdAccess`, not `MonuraApp`.
The retired preliminary module guard remains fail-closed.
All domain routes use `withHouseholdApiTransaction` and require migrated schemas and
an explicitly provisioned restricted database role; no privileged fallback exists.
The retained module UIs/services are conversion inputs, not dead code. A household may
have no modules and its members see the corresponding Home hint.

Reconnect the module shell only through #62's captured context and household-switch lifetimes. Automated foundation tests do not establish module
tenant isolation or user acceptance. The branch is not ready for deployment.

Read the relevant contract:

- [Authentication/session handoff](household-authentication.md)
- [Household transaction and access boundary](household-access-boundary.md)
- [Foundation and upgrade constraints](household-tenancy-foundation.md)
- [Instance administration/operator recovery](instance-administration.md)
- [Household admin UI and remaining decisions](household-administration-ui.md)
