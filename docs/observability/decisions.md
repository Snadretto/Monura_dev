# Observability operating decisions (#99)

Updated **2026-12-13, Europe/Zurich**. Hardware and population requirements are
confirmed. Technical starting values and concrete operating settings are open. This is
the OBS-02 decision package for Epic #97, based on #98 / draft PR #120 at `f47c538`.
That prerequisite is available on the stacked development branch; it has not been
merged into `main`. Review/merge #120 first, then retarget this follow-up to `main`.
Neither PR is merged by the creation of this record.

[decisions.json](decisions.json) is the versioned decision register. It records ten
topics, alternatives, rationale, proposed parameters, selected value/date/source
and the exact affected steps. **It is not runtime configuration:** application,
installer and benchmark code do not read or apply its candidate values.

## Existing requirements and open choices

The user already requested application-wide monitoring: Core, Pantry, Planning,
Recipes, Budget and Vehicles, with metrics/logs/traces, dashboards/alarms and later
isolated benchmarks/capacity reports. Privacy, household/module isolation and
production-data protection are existing requirements, not optional new choices.
Budget-only remains an additional comparison profile, not the Epic's completion scope.

The user confirmed that monitoring measures the hardware used by each Monura
installation and that capacity analysis uses that installation's measured account
and activity counts. This applies to Core and all five modules.

Report host capacity and Monura's effective container or VM limits separately.
Measure CPU, memory, disk occupancy and I/O, and network traffic where the platform
exposes them. Keep Monura, monitoring services and overall host load distinct.
For example, 1.5 CPU cores in use out of a 2-core container quota is 75% of that
quota. The host has its own denominator. Flag missing signals and record changes
to hardware or resource limits so before/after comparisons retain their context.
The earlier N150/16 GB example is a candidate test environment. Physical placement,
the first installation to activate and platform-specific permissions remain open.

New accounts enter the registered total. Enabled accounts become active after a
qualifying authenticated action. Users age out of the active windows when they
stop using Monura. Disabled or deleted accounts leave current eligible activity
counts after reconciliation. A returning eligible user counts again after a
qualifying action. Keep historical aggregate observations as recorded. The
[measurement contract](measurement-contract.md#identity-activity-and-capacity-populations)
defines separate registered, enabled, daily, monthly and recent activity populations.
Proposed windows remain configurable and open for review.

## Decision register

The proposed values are reviewable starting points, not measured requirements,
guaranteed performance, accepted SLOs or an activated configuration.

| ID / topic | Options and recommendation | Selected value / date / status | What this choice blocks; later owner |
| --- | --- | --- | --- |
| OBS-D01 · Hardware | Discover the current installation's resources and measure its actual load. The same design applies across supported hosts, VMs and containers. | Hardware-independent instance measurement / 2026-12-13 / confirmed | #102 host signal availability and resource limits, #111 synthetic lab fit, #116 concrete activation. |
| OBS-D02 · Topology | Separate Compose lifecycle/network/data in every case. Prefer physical separation for intensive tests; co-location is an option only with measured reserves. Start with isolated-lab design while physical placement is unselected. | Unselected / — / proposed | #101 production placement/limits, #102 host/container access, #111 actual quota/profile fit. A separate Compose project on the same host is not a separate failure domain. |
| OBS-D03 · Access | Start with loopback + SSH tunnel and dedicated operator credentials; private VPN or reviewed private SSO are alternatives. Separate read-only viewers and configuration operators. | Unselected / — / proposed | #101 real credentials/proxy binding; #102 privileged exporters, Docker/cgroup mounts; #107 DB roles/extensions; #116 operator rollout. Concrete permissions stay with these owners. |
| OBS-D04 · Data policy | Configurable short retention, finite ingest/series/storage and 5% head sampling; explicit small synthetic verification at 100%. Longer retention or error-aware tail sampling needs its own resource review. | Unselected / — / proposed | #101 actual quotas/retention/collector configuration; #103 real sampling settings; #108 real log ingestion; #115 privacy/drop/overhead acceptance. |
| OBS-D05 · Quality | Proposed class-specific latency/error/availability goals, evaluated under a named profile. Confirm production objectives after baseline; no SLA is declared. | Unselected / — / proposed | #110 production alarms/burn rules, #112 actual workload/abort evaluation, #114 capacity claims, #115 SLO acceptance. |
| OBS-D06 · Alarms | Local synthetic sink first. Email or webhook only after channel, recipient, quiet-hours/escalation and test-send review. Independent outage detection preferred. | Unselected / — / proposed | #110 external sending/probes, #116 named recipients and a real notification test. No address, webhook token or channel secret belongs in this file. |
| OBS-D07 · Benchmark effort | Prepare all four profiles; begin with bounded all-module smoke at 1/5/10 VUs. Higher stages, large cohorts and soak runs get separate host/run budgets. | Unselected / — / proposed | #111 named host/profile launch, #112 all actual load runs, #113 mass-data execution. A 16-GB quota is not viable on an already occupied 16-GB host. |
| OBS-D08 · Cost model | Keep 10 CHF/month and 100 decimal GB as editable initial assumptions; measure workload first. Other costs/activity fractions remain unknown. | Unselected / — / proposed | #114 numerical total-cost/user forecasts; #111 paid provisioning; #116 any paid-resource activation. No price quote or purchase authorization. |
| OBS-D09 · Activity | Use measured account and activity aggregates from each installation. Reserve configurable assumptions for future scenarios. | Measured instance aggregates / 2026-12-13 / confirmed | #103/#104 qualifying activity and account-state reconciliation, #114 measured capacity inputs, #115 lifecycle and privacy checks. |
| OBS-D10 · Activation | Separate concrete approval for the named instance, services, ports, permissions, volumes, backup, window, permitted restarts and rollback. | Not requested / — / proposed | #116 any activation; #110 real notifications/probes; #111 actual infrastructure provisioning/run effects. A merged PR is not this approval. |

The JSON has per-step `blocks` and `handoffTo`; an unresolved target does not block
writing generic parameterized code or synthetic unit fixtures. It blocks selecting,
provisioning or changing an actual host. A missing recipient blocks real delivery,
not local alert-rule/sink tests. Outstanding runtime choices must not be guessed.

## Proposed bounded implementation parameters

Technical starting values are adjustable settings for how often measurements run,
how long observations are stored and what conditions trigger a signal. Examples
are collecting metrics every 30 seconds, keeping them for 14 days, and stopping
an isolated benchmark after two minutes above 90% host CPU. These are proposed
settings for the collector and lab. Each installation supplies its own capacity
and usage observations. Actual storage budgets and alarm thresholds can be tuned
after baseline measurements. The user asked for clarification of these settings.

### Resources and retention

| Parameter | Review proposal | Reason / implementation condition |
| --- | --- | --- |
| Monitoring aggregate budget | At most 2 CPU cores, 3 GiB RAM, 12 GiB persistent storage | An initial ceiling to test, not evidence that the full stack fits. #101 must allocate per-service budgets and #115 measure overhead. Insufficient budget requires an explicit revised plan; no component silently disappears. |
| Host reserve | Available RAM at least max(2 GiB, 20%); free disk at least max(10 GiB, 20%) | Verify host and relevant filesystems before runs. Other services are not assumed spare capacity. Co-location is conditional; CPU quota is not a thermal/noisy-neighbor isolation guarantee. |
| Metrics | 14 days; 5 GiB allocation with 4 GiB retention-size target; 30-second scrape | 80% leaves space for transient storage work. Exact deletion/compaction is asynchronous; physical protection needs an independent quota/budget. |
| Logs | 7 days; 3 GiB allocation; 32 KiB/s average / 128 KiB burst ingest; 8 KiB maximum event | Sanitized structured events only, debug off. Size/burst caps can shorten effective history; never promise seven complete days at maximum ingest. |
| Traces | 48 hours; 2 GiB allocation; 5% head sampling | Keeps an initial bounded footprint. Errors still have independent counters/sanitized logs; this does not guarantee an error trace. |
| Controlled verification | 100% traces only for a short named synthetic run up to 5 VUs | Restore normal bounded mode afterwards; #115 must verify causal counts and actual ingest/overhead. No production diagnostic mode is approved here. |
| Other telemetry space | 0.5 GiB Grafana/config plus 1.5 GiB compaction/other headroom | Total proposed allocations = 12 GiB. Actual images, temporary space, archives, quotas and service peaks still need host planning. |
| Anonymous operational daily aggregates | Up to 90 days | Covers global operational totals. Internal state used for activity deduplication needs a separate retention decision. |
| Series / routes / actions | 5,000 per family including buckets, 30,000 total, 256 static routes, 512 static actions | Keeps #98's proposed bounds consistent; no runtime limiter is yet implemented. Before changing them, update the contract/guard with rationale. |

These are upper bounds/candidates, not monitoring settings in effect. Do not translate
the JSON into unrestricted defaults on an existing host. #101 must prove quotas,
separate volumes and overflow/drop behavior; #108 must configure retention, and #115
must test disk-full/collector-loss behavior without altering application results.

Prometheus applies whichever time/size policy triggers first and recommends leaving
space beyond retained data. The 4/5 GiB split is a design proposal based on that
guidance, not a storage measurement. [Prometheus storage](https://prometheus.io/docs/prometheus/latest/storage/).

Loki filesystem retention uses the compactor and does not delete data merely because
the disk is full; #101/#108 must separately handle quotas and rejected ingestion.
[Filesystem storage](https://grafana.com/docs/loki/latest/operations/storage/filesystem/),
[retention](https://grafana.com/docs/loki/latest/operations/storage/retention/).

Head sampling cannot guarantee retaining every error trace. Tail sampling is an
alternative with buffering/correlation cost to review, not an approved default.
[OpenTelemetry sampling](https://opentelemetry.io/docs/concepts/sampling/).

### Quality objectives and safety stops

| Action boundary | Proposed p95 | Proposed p99 |
| --- | --- | --- |
| Server reads | 0.5 s | 1.5 s |
| Server writes | 0.75 s | 2 s |
| Reports / JSON/CSV export | 2 s | 5 s |
| External import / configured OCR | 10 s | 30 s |
| Browser login interaction | 3 s | 10 s |

Proposed 30-day availability is 99.5%; internal/dependency service errors at most
0.5%. These are hypotheses for a named measured operating profile, not promises.
Clock/denominator/expected denial/cancellation semantics remain #98's contract.
Publish cold/warm results separately. Do not infer TLS/provider/physical-device
latency acceptance from local Chromium. Stream completion differs from headers.

For a future isolated benchmark, propose these safeguards together:

- Evaluate error/latency after 30 seconds and at least 100 completed attempts;
  service errors above 5% or p95 above 5 seconds sustained for 30 seconds stop load.
  The delay/minimum sample protects statistical evaluation, not safety failures.
- Wrong target/ownership, auth setup failure, OOM/unexpected restart or lost safety
  observation stops load immediately. Never retry a failed session to conceal it.
- CPU above 90% for 120 seconds, breach of the host reserve or 85% of a telemetry
  storage budget stops load. Sample CPU and relevant filesystems separately; no
  destructive automatic cleanup of application data.
- Long stress requires verified cooling/throttle visibility; detected thermal
  throttling stops the run. No universal safe CPU temperature is invented for an
  unverified processor. An unavailable signal is not a passing condition.
- Stop the generator, preserve its own artifacts and leave unrelated services alone.
  Record failed/unsupported configurations rather than raising quotas or dropping
  modules to make a run appear successful.

The concrete #112 implementation must distinguish rolling windows, minimum samples
and hard-stop monitors; k6 `abortOnFail`/evaluation delay supports threshold-based
abort but is not a replacement for host/ownership guards. [k6 thresholds](https://grafana.com/docs/k6/latest/using-k6/thresholds/).

### Benchmark, alarms and cost details

First proposed application profile is **2 CPU / 4 GiB in aggregate** across Next,
proxy, Keycloak and both PostgreSQL services. Prepare 1/2, 2/4, 4/8 and 4/16 profiles
as required by #111, but mark each runnable only after real capacity checks. Monitoring
and generator have separate budgets. Same-host measurements still include interference.

Candidate smoke stages are 1 → 5 → 10 VUs, each 2-minute warmup + 3-minute steady
state, 2–8-second think time, overall run wall budget 30 minutes. Start with 1 VU;
advance only after isolation and reserves pass. Proposed mixed actions are 50% read,
40% write, 10% reports across Core and every module. Setup/auth, cold-start and lazy
Budget materialization are recorded, not hidden in warm results. Larger VU stages,
spikes/soak, 10,000 transactions and other module cohorts need #112/#113 run budgets.
No live provider, existing-account or production-data load is allowed.

For later alert testing, propose 30-second availability probes and three consecutive
failures; low-traffic latency/error rules need a minimum population. Group wait 30 s,
group interval 5 min, repeat 4 h. These values do not choose recipients, quiet hours,
escalation or an actual probe target. Test only against the synthetic local sink
until #110/#116 records concrete delivery approval. Same-host monitoring cannot
reliably report total host failure on its own; independent detection or that limit
must remain visible in the deployment handover.

Cost input is the user's **10 CHF/month and 100 decimal GB** initial scenario.
Monitoring, backups, email, domains/IP, traffic allowances/overage, activity fractions,
household sharing and reserve remain separate inputs. Unknown is not zero, unlimited
traffic or a free monitoring server. #114 must report incomplete scenarios explicitly;
measured capacity depends on the selected SLO/action/data mix. This record buys
no hardware, subscription or cloud resource.

## What can proceed and what requires a decision

| State | Allowed repository preparation | Still blocked |
| --- | --- | --- |
| Hardware and population requirements confirmed | Use these requirements in the owning issues and prepare parameterized lab code and synthetic fixtures | Adoption of specific operating values, binding an actual host, running a benchmark or changing an existing service |
| Concrete host/run settings measured and confirmed in #111 | Run only that owned synthetic target within its budget and guards | Production load, higher profiles or larger run budgets without their own basis |
| Concrete activation plan approved in #116 | Apply exactly its services/permissions/window/rollback and verify signal flow | Inferring access/deployment/notification rights from admin role, ticket creation, green tests or PR merge |

For the remaining #99 choice, confirm how technical defaults should be selected.
Concrete recipients, host facts, high-load budgets, paid resources and activation
are handed to #110/#111/#116 for decision before the corresponding action.

## Recording a reply

For each affected decision, preserve options/proposal and fill `selectedValue`,
`selectedAt`, `selectedBy` and the precise reply/issue reference in `evidence`.
Use `confirmed` for an explicit choice, `parameterized` only for explicit bounded
delegation, and `deferred` with its concrete follow-up blocker. Append a dated entry
to `changes`; do not rewrite a previous choice as though it never existed. A
preselected question option or elapsed time is not a response. Approval of the
planning method does not approve every numeric candidate or an installation change.

Keep real hostnames, recipient addresses, credentials, webhook URLs and private
infrastructure details outside tracked files. Use a public-safe operator reference
here and place the actual configuration in a private store. Before activation,
require a named private plan with services/ports/volumes, measured resource fit,
permissions, secret handling, backups, allowed restarts/window, probes, rollback
and the user's explicit approval of that plan. No plan or approval exists yet.

Primary technical references above were checked on 2026-12-13; revisit version-specific
options when implementing the stack. Proposed numeric thresholds come from this
engineering review, not from claimed vendor sizing guarantees or benchmark results.

## Verification and delivery boundary

`npm run check:observability` passed on the stacked #98 baseline. JSON parsing and
structural review verified ten unique entries, two dated user decisions, open
technical values, per-step blockers and consistent 12-GiB proposals. It identified no inferred
benchmark, purchase or deployment permission. Local Markdown file references and
`git diff --check` passed. These are document/configuration-record checks only.

No runtime, SQL, schema, installer, collector or test implementation changed in #99;
the application build, full test suite, real DB/browser checks and load tests were
not rerun for this documentation-only package. The prerequisite #98 has its own
verification record; do not relabel those results as tests of new operating settings.
The PR and issue record the published commit and remote CI status.
