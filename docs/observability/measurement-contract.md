# Measurement, privacy and correlation contract (#98)

This is a design contract, not an enabled telemetry configuration. Signal IDs,
units, aggregation, measurement methods, boundaries, uncertainty and allowlisted
dimensions are versioned in [coverage.json](coverage.json) and rendered in
[the matrix](coverage.md#signal-definitions-and-proposed-budgets). All profiles are
planned. #99 records the necessary choices or explicit bounded parameter delegation
in the [operating decision register](decisions.md). Outstanding values block the
specific steps listed there; isolated preparation does not require premature
production approval. No collector endpoint, sampling policy or retention period
is enabled by either document.

## Action and time definitions

An **interaction** is a browser/WebView user's explicit operation from start to a
usable result or terminal failure/cancellation. A **request** is one HTTP execution.
An **owning action** is one authorized service operation with a stable catalog ID;
its resulting physical/data mutation succeeds only after the owning transaction
commits. An **attempt** is a request/transport execution, including retries and
idempotent replays. These populations must remain separately countable.

Action IDs use `<owner>.<static-resource>.<class>`, for example
`budget.transactions.create`, `recipes.import.preview`,
`planning.procurement-runs.by-id.confirm`. Classes cover reads, CRUD, adjustments,
preview/confirmation/cancel/close/refresh, import/export, authentication/logout,
selection/configuration, initialization, maintenance/backup/restore/render and
reconciliation. IDs are static versioned metadata, never names or runtime IDs.
Browser interactions that perform a business request reuse that primary action's
ID with the separate browser boundary; child calls link causally. The matrix also
binds explicit additional IDs for page/bootstrap, navigation, local filters/editor
changes, draft cancellation, serving previews and the native file/server bridge.
These never include edited values. An interaction with no linked request is still
observable; unrelated prefetch calls must not be attributed to it.
Recipes compatibility URLs share the canonical action; raw route templates remain
separately visible. PUT/PATCH aliases share their logical update action.

Use monotonic elapsed time for durations (seconds); UTC timestamps for correlation.
Server HTTP duration begins before auth/module admission and ends after body/stream
completion, cancellation or failure. Headers/TTFB and full download completion are
different events. Browser duration includes its own network/render work and does
not have to equal server duration. Never add overlapping parent/child durations.

The future ingress hook must report unauthenticated and disabled-module outcomes
without loading a domain backend. Attach static owner/route metadata before auth;
only create owning/SQL spans after normal authorization. Trace context cannot grant
access, choose a household, set ownership or bypass revision, Origin, CSRF, RLS,
maintenance or the existing shared mutex/lock order.

## API, SQL, bytes and errors

- HTTP request rate counts attempts. Service error rate is terminal internal,
  dependency-unavailable or timeout outcomes divided by the same request population
  and observation window. Invalid input, denied access, expected conflict and user
  cancellation have separate categories; provide counts alongside ratios. A missing
  scrape or zero denominator is unknown/undefined, not 0% failures.
- Driver SQL counts include actual Core/context/admission/control queries, business
  SQL and every retry. A query span is client dispatch to settlement, including
  transport/wait; it is not pure DB engine CPU/execution time. Pool acquire,
  coordination mutex wait and server lock/activity snapshots are distinct signals.
  Internal triggers/function statements may not have separate client spans.
- Action HTTP/SQL child counts require a causal context. Prefetch/bootstrap/shared
  calls that cannot be assigned reliably stay separate. A sampled trace provides
  that sampled action's counts; it is not an all-action census. Aggregate counters
  must remain independent of trace sampling and expose export/drop failures.
- Request/response bytes mean observed application stream bytes. Content-Length,
  serialized payload size, compressed bytes and wire bytes are separate quantities.
  Missing stream accounting is marked unavailable. Proxy/host network includes TLS,
  protocol overhead and retransmission; do not sum overlapping network views.
- Stock-booking replay counts as a successful replay, not another movement. A source
  conflict, omission, compensating correction and reversal remain bounded result
  categories. No actual quantity, balance, price, ingredient or receipt data is exported.

## Resource and storage measurement limits

| Quantity | Direct observation | Derived value and limitations |
| --- | --- | --- |
| CPU | Cumulative process/container/host CPU-seconds and quota/available cores | CPU utilization uses delta CPU-seconds / elapsed seconds / denominator cores. Per-action CPU uses repeated isolated cohorts minus idle/control; report dispersion and include unsuccessful attempts. |
| RAM | Process RSS/heap/external buffers, cgroup/host memory and available peak counters | Samples only bound observed peaks; concurrent request allocation, GC and page-cache effects prevent exact temporary RAM attribution. Isolated cohort deltas are estimates, not exclusive per-user memory. |
| Disk/I/O | Used/free filesystem/volume bytes, device byte/operation/time counters | Growth is delta/time; application logical I/O differs from physical I/O. Image layers, overlays, volumes and shared filesystems must not be double-counted. |
| Data | Both database sizes and table/index/TOAST sizes; protected uploads, retained WAL and backup archive bytes | Per-row, per-action and per-user-year storage use measured cohorts, indexes/bloat/empty-page overhead and retention. An individual insert can allocate zero new pages; repeated cohorts are necessary. |
| WAL/backups | Retained WAL size, generated WAL counters where supported, actual archives and timestamps | WAL generation is not permanent user data. Retention, checkpoint/replication and backup rotation change capacity; application and Keycloak archives/files/configuration are separate. |
| DB performance | Client timings/calls; DB activity/waits and optionally approved statement statistics | Estimates of rows and shared caches have uncertainty. No production full-table scans, arbitrary SQL labels, `pg_stat_statements` installation or extra privileges are assumed. |
| Monitoring | Own services' CPU-seconds, bytes of memory/storage/ingress, queue occupancy and drops | Separate from app and load-generator usage. Measure enabled/disabled overhead under the same production-mode fixture. |

Histogram quantiles are bucket estimates, never averages of instance percentiles.
Publish count/sum/buckets and the actual bucket configuration with results; proposed
latency buckets are 5/10/25/50/100/250/500 ms, 1/2.5/5/10/30 s plus infinity, subject
to #99 workload review. Every ratio/counter/byte/time family uses its own physical
unit; a conceptual profile is not a permission to mix units in one concrete metric.
Counter resets, gaps, cold starts and statistics-reset times must be explicit.

## Identity, activity and capacity populations

- **Registered:** existing non-deleted accounts in the selected realm at snapshot
  time, including accounts with no household. Count enabled and disabled accounts
  separately. Label coverage if the source or eligibility policy restricts the view.
- **MAU / DAU:** distinct eligible users with an agreed successful authenticated
  action in the trailing 30-day / UTC calendar-day window. Auto-refresh, health
  probes, synthetic tests and pure token renewal are excluded. The user selected
  measured aggregates in #99. The exact windows and qualifying actions remain
  proposals for the implementation.
- **Concurrent active users:** distinct users with a qualifying action in an agreed
  activity window (proposal five minutes). This differs from simultaneously executing
  requests and k6 virtual users, which may be thinking/idle.
- **Sessions / connections / in-flight requests / requests per second:** separate
  technical populations. One person can open several sessions/tabs; multiplexing
  changes connection counts. None is a reliable substitute for MAU or concurrency.
- **Households:** separate domain-sharing population. Registered-user and per-household
  data growth can differ substantially; household sharing must be an explicit scenario.

Count distinct eligible accounts on the server inside a protected boundary.
Prometheus, logs and traces receive aggregate values with their window and freshness.
The account-state source should reconcile new, disabled, deleted and re-enabled
accounts. Time-window expiry handles inactivity. Keep earlier aggregate snapshots
to show trends. An incomplete or stale account view is reported as such and a new
installation starts with a visible observation gap until enough data is available.
Account IDs, their hashes and persistent browser identifiers stay out of telemetry.
The owning implementation must verify retention, access and removal of internal
activity state.

Capacity reports must record cohort, duration, cold/warm state, data age/volume,
think times, action mix, errors, SLOs, quota/hardware, idle baseline, thermal/host
load, generator limits and monitoring overhead. Registered/MAU/DAU/peak users remain
distinct inputs. Use observed population and resource load for the current instance
and label future growth scenarios separately. Vary workload, data volume and
available capacity in estimates. Cost inputs (including the initial 10 CHF/month, 100 GB assumptions)
are versioned, editable scenarios, not measured capacity or current provider prices.
No maximum users or upgrade date is asserted without #111–#114 evidence.

## Trace and log correlation

Target: a W3C `traceparent` chain from a bounded browser interaction to same-origin
HTTP ingress, authorized owning service, `pg` client query and approved dependency.
Validate inbound trace headers as untrusted input, bound size/rate and ignore baggage
by default. Trace IDs never encode or authorize user/household IDs. Browser requests
to arbitrary recipe providers must not gain trace headers or credentials; the bounded
server URL transport retains its current security contract.

Async context must follow each request/transaction/task separately. Preserve abort
signals, end/cancel spans on all outcomes, and link separately authorized integration
phases without extending transaction lifetimes. No global mutable current-action
state, extra owner admission query or second cross-owner write for telemetry.

Client DB spans provide the initial SQL correlation. PostgreSQL does not automatically
emit a matching server trace. No trace IDs in SQL comments/query text, parameters or
per-connection global state are required here. Server tracing, if later selected,
needs an explicit reviewed implementation; state that limit in dashboards meanwhile.
Keycloak redirects/provider internals may break continuity; link the locally observed
phases where possible without inventing provider spans or exporting auth state/nonce.

Structured log fields may include UTC time, static service/owner/action, route template,
level, bounded error/outcome and duration plus validated trace/span ID. Trace IDs are
searchable log/trace fields or supported exemplars, **never metric or Loki stream labels**.
Loki stream labels should use only service/owner/level; action/route/trace stay fields.
Sampling is undecided until #99. Missing spans, sampled-out work and failed export
must remain distinguishable; a tracing outage must not block or change business work.

## Privacy and proposed cardinality budgets

Default deny: do not export request/response bodies, financial amounts/descriptions,
recipe content, file/document names or hashes, uploaded OCR text, SQL text/parameters/
results, URLs/query strings, external destination hosts, usernames/emails/IPs,
user/household/record IDs, cookies, authorization headers, tokens/codes/credentials,
stack/error messages with embedded values, process arguments or environment values.
Hashing an identifier does not make it a safe metric label. Scrub before serialization
and again before central ingestion; do not rely on dashboard hiding.

| Dimension | Allowed source / proposed maximum values |
| --- | --- |
| service | Reviewed service inventory; at most 16 including future monitoring services |
| owner | Core and the five production module IDs only |
| route | Reviewed static templates; at most 256; unmatched paths map to one `_unmatched` value, without retaining raw paths |
| action | Reviewed static operation IDs; at most 512; unknown actions use a single bounded fallback |
| method / status_class | Seven HTTP methods plus one other; 1xx–5xx plus unknown |
| outcome / error_type | Reviewed enums, at most 16 / 32; never arbitrary exception classes/messages |
| dependency | At most 16 reviewed names (e.g. keycloak-token, recipe-public-url, vehicle-ocr); no remote hostnames |
| database / table | Two database identities and the reviewed owning catalog (proposal at most 256 tables); names come from trusted schema inventory |
| operation / layer / scope / device_class | Reviewed finite enums per family; no run IDs, timestamps, process IDs, per-user labels or free-form values |

Proposed ceiling: 5,000 active series per family **including histogram buckets**,
30,000 overall. This is a review guard, not a deployed limit or a measured safe budget.
Do not form an unrestricted Cartesian product of all dimensions. Future instrumenters
must bound unknown values before recording, expose overflow/drop counters and fail
open for application behavior. Histogram bucket counts and added dimensions count
against the budget. #99 may choose lower budgets; changes must update the checker,
manifest and review rationale together. Retention, sampling, quotas and access roles
remain open #99 decisions; no household-admin monitoring permission is implied.

## Acceptance and evidence boundaries

#98 verifies the structural inventory and documented measurement contract using
synthetic source fixtures and existing source/evidence references. This changes no
SQL/schema/locks/RLS or runtime instrumentation and therefore does not claim a new
PostgreSQL, device, full browser recovery, live collector or production acceptance run.

#103–#115 must add synthetic known-action counts/durations, causally isolated concurrent
traces, actual delivery/drilldowns, denied/disabled-route coverage, cancellation,
idempotent replay, lost exporter/queue overflow, leak/redaction and budget tests.
Tests must prove no new domain queries/module loads and no changed result when
telemetry is disabled or unavailable. #112/#113 provide repeatable resource/storage
evidence. #115 compares enabled/disabled overhead; #116 records authorized activation,
operator walkthrough, explicit human acceptance and outstanding environment limits.
