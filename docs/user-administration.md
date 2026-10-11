# Account creation in Monura

Implemented after local acceptance feedback on 2026-10-11. An active instance
administrator can create a login account directly on `/admin`; opening the Keycloak
administration console is not part of this workflow. Keycloak still owns credentials
and the OIDC login page. Subsequent user acceptance and the requested #64/#55 closure
are documented in [integrated acceptance](household-acceptance.md).

## Workflow and authorization

The “Create user” form requires username, first/last name, email, a temporary password
and confirmation, and an audit reason. Passwords must contain 8–1024 characters and
also satisfy the configured Keycloak password policy. The user must choose a new
password on first login. Share the temporary password through an appropriate private
channel; Monura neither emails it nor stores it in Core.

Creation grants no local identity, instance-admin rights or household membership.
After creation, open the intended household, search for the new username and explicitly
confirm its assignment with a reason. Existing assignment/revision controls remain
unchanged. Account creation does not require a selected household.

`POST /api/admin/users` accepts exactly `username`, `firstName`, `lastName`, `email`,
`temporaryPassword`, `reason`. It requires the current instance administrator,
same-origin JSON, configured external Origin and the session CSRF token. Browser-supplied
roles, groups, issuer/subject and household IDs are rejected. Success is HTTP 201 with
only the minimal directory projection. All responses are private/no-store.

Duplicate username/email returns 409 without changing the existing account. Provider
profile/password-policy rejection returns a sanitized 400. Missing configuration,
service failure or uncertain completion returns a sanitized 503. Provider response
bodies and tokens never reach the browser or logs. The UI clears both password fields
after every submitted attempt, preserves non-secret failed inputs, and never retries
a write automatically. For an uncertain result, search for the account before trying
again. This endpoint does not edit/delete accounts, reset existing passwords, send
invitations, verify email, or promote administrators.

## Separate server credential

Account creation is optional and disabled until an installation operator configures
a separate confidential service-account client in the configured Keycloak realm:

- Enable client authentication and service accounts.
- Disable standard, implicit and direct-access/password flows.
- Disable full scope and grant the realm-management `manage-users` role to this
  service account and its client scope. Do not grant `realm-admin` or impersonation.
- Configure `MONURA_KEYCLOAK_USER_ADMIN_CLIENT_ID` and
  `MONURA_KEYCLOAK_USER_ADMIN_CLIENT_SECRET` only in the private server environment.

Keycloak 25's `manage-users` role permits more provider operations than this Monura
endpoint exposes. Keep this dedicated credential server-side; Monura only issues a
new-user POST with an explicit profile and temporary credential. Preserve the existing
directory client's read-only `view-users` role. There is no fallback to directory
credentials, the public browser client, or a realm administrator password.

The operator can perform this one-time setup through the Keycloak Admin REST API or
CLI; the Keycloak administration UI is not required. See the versioned
[service-account guide](https://www.keycloak.org/docs/25.0.6/server_admin/#_service_accounts)
and [users REST API](https://www.keycloak.org/docs-api/25.0.6/rest-api/index.html#_users).
Use deployment-specific private secret handling; do not commit credentials or print
rendered Compose environments.

`.env.example`, root Compose, the production Compose template and newly generated installer Compose
forward these optional names. An existing deployment must add the two mappings to
its own Compose file and recreate only Monura after configuration. Installation does
not automatically create this service client. A missing credential leaves the form
disabled with an operator setup message. Local acceptance has its own private client;
this does not configure any production installation.

## Audit and external-write boundary

Keycloak and PostgreSQL do not share a distributed transaction. The service first
checks current administrator rights, obtains a short-lived service token, then
rechecks authorization under the Core lock and commits `identity.creation.requested`
with a random attempt ID and reason. An intent-audit failure prevents the provider
write. One admitted external POST runs outside the DB lock with a five-second timeout,
no redirects and no automatic retries.

The service then records `identity.creation.finished`, correlated by attempt ID,
with `created`, `conflict`, `rejected` or `unknown` and the stable subject if known.
Neither audit event copies the password, token or profile. Only an expected users
Location at the configured provider origin is accepted; it is never followed.
An outcome-audit failure retains the committed intent and reports that creation may
have succeeded. A revocation after admission prevents subsequent attempts but does
not undo an already admitted provider write. No local authorization grants occur in
either case; membership and its audit retain their existing atomic transaction.

## Verification

API/UI tests cover current admin authorization, Origin/CSRF, strict fields, duplicate
and provider failures, separate configuration, secret clearing and no implicit grants.
Disposable PostgreSQL tests verify committed intent before provider I/O, intent-audit
failure preventing the external write, and uncertain completion retaining intent.
Isolated desktop/mobile Keycloak browser tests create a user, change the temporary
password on first login, verify zero household/admin rights, and explicitly assign
and select a household. These are automated checks, not human release acceptance.

Verification on 2026-10-11 with Node 24.21.0: TypeScript, 481 regular tests,
218 disposable PostgreSQL tests, all 48 isolated desktop/mobile acceptance tests,
production build with three operator CLIs, and installer Bash/ShellCheck passed.
The separately requested local test instance was backed up and updated. Its actual
Keycloak 25 UI creation/search/duplicate checks passed; the synthetic provider user
was removed, and existing households/memberships were preserved. Production and
actual Android-device acceptance remain unverified.
