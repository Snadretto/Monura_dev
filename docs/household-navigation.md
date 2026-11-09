# Household navigation and switching (#62)

The selected household now opens the common `MonuraApp` shell through
`HouseholdWorkspace`. The server page checks current membership and preflights household
availability. The controller reads the current session, then its revision-bound module
manifest; no domain component mounts until both succeed. An error leaves the workspace
closed and offers explicit recovery. There is no stale/global manifest fallback.

The navigation shows the confirmed household name. Multiple own active memberships use
an accessible native select; a single membership shows its name. Instance administration
remains a separate account entry and grants no additional household choices or data access.
A household with no effective modules opens Home with a clear empty-module hint.

## Switching and request lifetimes

1. A pending save disables the selector; the handler also checks the synchronous write
   counter, so a programmatic/early selection cannot bypass this restriction.
2. A changed form requires confirmation to discard its draft. Cancelling preserves the
   current shell, values, focus context and revision without sending a selection request.
3. After confirmation the entire old shell unmounts, including dialogs, details,
   extension/error state and drafts. Its lifetime signal cancels reads, mutations and
   downloads. The client also rejects late results from transports that ignore abort.
4. `POST /api/households/select` uses the previous captured revision and CSRF token.
   Only the household ID is submitted. The returned session's revision authorizes the new
   manifest request. Session label, module availability and new client are installed
   together, after the manifest succeeds. No Keycloak login is needed for a valid session.
5. The current hash is normalized against the new manifest. An unavailable module falls
   back to Home; hash changes/back navigation are subject to the same guard.

#91 also applies the shared draft/write guard when leaving a module through navigation,
the launcher, a Home card, a global Pantry action or a changed hash. Pending writes block
the change; changed forms require explicit disposal. Cancelling restores the previous
hash and keeps the mounted editor. Confirming unmounts the old module, aborts its requests
and disposes closed drafts. Recipe book / Week plan section changes keep both visited
panels mounted instead; they preserve drafts without asking to discard them.

Every module and the optional Pantry/Planning extension receive the same captured client;
there is no mutable global current-household client. Writes are never retried with a new
revision. An already admitted server transaction retains its original household, as
specified by the [session contract](household-authentication.md). Browser cancellation
cannot undo that transaction. Context/access errors close the workspace and require
explicit reopening; a missing record can therefore also require reopening.
Planning record conflicts introduced by #72 carry the structured code
`planning_conflict` with HTTP 409. The client surfaces these to the editor without
closing the workspace or retrying the write. Untagged 409 responses and all 403/404
access failures retain the conservative invalidation behavior.

Draft detection is scoped to the mounted DOM: inputs/selects/textareas in forms and
explicit `data-household-draft` editors are compared with their pre-edit values.
Filters outside those editors are excluded. Recipe row/mode/ingredient-creation actions,
OCR, event cost-item and technical-specification add/remove-row actions explicitly
mark structural edits. Baselines track lazy editor insertion and removed editor nodes;
untouched asynchronous population does not create a draft. Unknown persistence remains
conservative: an edited form still showing changed values may require confirmation even
after saving. New non-form editors must carry the draft marker and mark structural actions.
The controller also requests the browser's standard leave-page confirmation for dirty
forms or pending writes; browser/WebView support still needs manual verification.

## Other tabs and revoked access

A selection notifies other tabs using BroadcastChannel and an ephemeral storage fallback.
Notifications contain an opaque invalidation marker and anonymous sender nonce, never household IDs/names,
session revisions, CSRF tokens, drafts or domain data. Other tabs immediately unmount and
cancel their old workspace, explain the discarded drafts and offer “Open current household”.
A tab ignores its own sender nonce. Tabs do not resubmit mutations. The standalone `/households` selector also sends notices.

Focus, visibility and a 30-second interval revalidate the session and manifest without
requiring notifications. A changed selection, membership or module set locks the old
workspace; revoked selection resolves to the current selection/zero-membership page after
explicit reopening. Metadata errors close access instead of retaining unchecked content.
Security depends on server revision, membership, CSRF and database authorization checks,
not delivery of browser notifications. No domain cache is placed in browser storage;
only the visual theme persists globally.

## Verification

`household-workspace` tests cover A→B→A, module availability and hash fallback, confirmed
and cancelled drafts, pending writes, delayed selection, ignored aborts for reads/files,
stale writes, selection conflicts, other-tab invalidation, revocation, zero modules and
single-household admin navigation. Draft and notification suites cover lazy controls,
checkboxes, structural OCR edits and browsers without channels/storage. The existing
strict module-network matrix now mounts the connected controller and asserts that every
module request carries the captured revision. Authentication/session/route suites retain
the server-side admission and concurrency coverage.

Verified on 2026-10-10 with Node 24: `npm run check` passed TypeScript and all 457
regular tests in 49 suites; `npm run build` passed, including both operator/maintenance
CLI bundles. `git diff --check` passed. This issue changes no SQL, migration,
server admission rule, RLS or lock; the PostgreSQL suites were not rerun for this frontend
integration. The #61 PostgreSQL verification remains the preceding server baseline.

The original #62 handover preceded the real-Keycloak/browser work and user approval
in #64/#55, subsequently merged via PR #67. The isolated runner now covers desktop/mobile,
actual tabs, native selection and draft dialogs. Physical devices and production operations
remain separately scoped in [household acceptance](household-acceptance.md) and the
[recipe-planning handover](planning-acceptance.md).
