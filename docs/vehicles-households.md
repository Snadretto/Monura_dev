# Vehicles household conversion (#61)

Vehicles services, all 25 owning route files, documents and OCR now use the authenticated
household transaction. The retained UI accepts the mount-bound `ModuleApiClient`, including
multipart uploads and binary downloads. #62 connects the shell through the
[household navigation controller](household-navigation.md), discarding old drafts on household switching. Operator provisioning/upgrade is #63 and
integrated acceptance #64 was completed and user-approved before merge via PR #67.
See [the checkpoint](feature-checkpoint.md) for current scope and remaining device limits.

## Database and request boundary

Migration v10 appends ownership to all sixteen Vehicles tables without changing versions 1–9.
Every table has non-null `household_id`, the Core household reference, forced restrictive RLS,
and validated composite domain references. The three tables keyed by a vehicle/event use
household-prefixed primary keys; lease uniqueness is `(household_id, vehicle_id)`.
Document storage names remain globally unique to preserve unambiguous legacy flat keys.
Integer Rappen/metres, historical IDs and compatibility URLs remain stable. Vehicles v11 (#47) additionally allows independent mileage and nullable energy quantity/cost values; see [validation](reference/validation.md). Its verifier retains the complete household boundary checks.

Routes authenticate, check global and household module availability, validate the session revision,
and run parsing plus lazy backend calls inside `withHouseholdApiTransaction`. Writes also require
CSRF and the configured Origin. Admins need explicit membership. Caller-supplied household IDs
never select ownership. Missing, foreign or mixed vehicle/subobject IDs yield the ordinary absent
result; links to documents must also belong to the same vehicle.

Services reuse one restricted connection, with no nested or maintenance transactions. A transaction
advisory lock keyed by household serializes compound vehicle changes, tire mounts and OCR claims;
reads take the same lock for consistent summaries. SQL on that connection is sequential. Separate
households can proceed independently. A slow provider currently holds the admitted transaction and
its household lock until the configured timeout; OCR is synchronous, with no background queue.

## Files and migration

New files live under `MONURA_UPLOAD_ROOT/vehicles/<household UUID>/<random key>` with private file
permissions. Metadata records the owner and internal `storage_layout = household`. Reads and deletion
registration recheck database ownership; random filenames alone grant no access. Layouts and names
are allowlisted, directories cannot be symlinks, and file opens use `O_NOFOLLOW`. Downloads compare
both byte size and SHA-256 with metadata and return private/no-store, `Vary: Cookie` and `nosniff`.
The upload volume must remain private and writable only by the application/operator.

Existing flat files stay under `MONURA_UPLOAD_ROOT/vehicles/<random key>`. V10 records
`storage_layout = legacy` and binds each metadata row to the explicitly confirmed
`monura_legacy_household` owner. Existing nonempty tables without that confirmation stop the upgrade
and roll back all ownership DDL and its ledger entry. Empty installations need no owner. Disabled
legacy modules stay untouched and require the same confirmation when later enabled. No physical
file move occurs during upgrade, so interruption requires only the normal atomic migration retry;
paths, filenames, hashes and original bytes remain intact. Backups must preserve the complete
protected upload tree together with the database. #63 owns operator confirmation, restricted-role
grants and deployment procedure.

Uploads register removal on outer SQL rollback, including failures after the service returns.
Existing attachments are unlinked only after successful outer COMMIT; rollback preserves them.
Cleanup callbacks retain the domain guard against privileged SQL. The transaction drains
admitted file/provider work before releasing its connection and rejects
forged or escaped contexts. Cleanup failures are logged without claiming that an already committed
transaction rolled back. A process crash or filesystem cleanup failure can leave an unreferenced
private file; database metadata is still required to read it. Automated orphan cleanup is not added
by this conversion. A failed rollback leaves uncertain files intact and discards the connection.

## OCR and client lifetime

OCR loads and integrity-checks an owned same-vehicle document, captures that transaction's context,
and sends only its bytes to the configured provider. A session switch cannot retarget an admitted
upload/provider result: it can finish in its original household. A later request with an old revision
is rejected; a confirmation from the newly selected household sees no foreign draft.
Reviews create no costs. Confirmation claims the unconfirmed draft and creates its event, positions
and document association in the same transaction; concurrent/repeated confirmation creates one event.
Invalid reviews or failures roll the entire operation back.

`VehiclesApp` provides one captured client to every panel. Each panel aborts on unmount and checks
cancellation after a response, including clients/providers that resolve late. Document and event links
fetch binaries through that client and publish only temporary object URLs, released after download.
They do not navigate directly to an API URL without the revision header.

## Verification

`npm run check` covers routes/boundaries, checksums, retained UI and request lifetimes. Vehicle business
regressions now run as `tests/postgres-vehicles-*`, alongside household isolation, all composite
references, upload/delete rollback, file integrity/symlinks, concurrency and session switches during
upload/OCR. Migration tests preserve every table and legacy file bytes, retry after missing ownership,
detect RLS/reference drift and exercise disabled-owner purge/reinstall. Run `npm run test:postgres`
with an explicitly disposable PostgreSQL 16 database and `npm run build` as well.
