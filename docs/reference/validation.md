# Validation reference

Read only the reference needed for the task. Paths are repository-relative.
The [household feature checkpoint](../feature-checkpoint.md) describes the connected
runtime; retained domain APIs/UI below are blocked pending household conversion.


Payload validators reject unexpected fields. Empty bodies are allowed by `readJsonBody`, but service update functions reject empty update payloads.

| Entity | Accepted fields |
| --- | --- |
| Item | `name`, `category`, optional `standard_item_id`, `storage_zone`, `quantity`, `unit`, `minimum_quantity`, `best_before`, `notes` |
| Standardized Pantry item | `name`, `category`, `unit` |
| Zone | `name`, `floor`, `room`, `details`, `acceptance_mode` |
| Shopping list | `name`, `notes` |
| Shopping item | `name`, `amount`, `unit`, `details`, `notes`, `is_checked` |
| Budget category | `name`, `parent_id`, `kind`, current/target budget amounts and billing frequencies, legacy current/target monthly/yearly budgets, `active`, `sort_order` |
| Budget item | `name`, `category_id`, `amount`, `frequency`, due/start/end dates, payment method, `auto_book`, active flag, notes |
| Budget transaction | `date`, `amount`, `category_id`, merchant, payment method, source, description, notes, status, budget/tax flags |
| Budget goal | name, target/initial amount, target date, priority, funding source, status, notes |
| Budget creditor | name/creditor, original/open/monthly amounts, budget flag, start date, status, notes |
| Receipt draft | `raw_text`, `file_name` |
| Receipt confirmation | date, amount, category, merchant, payment method, notes |
| Vehicle | `name`, `vehicle_type`, manufacturer/model/variant/year, VIN/frame number, registration number, ownership type, acquisition date/odometer/cost, energy type, notes |
| Vehicle mileage entry | `occurred_on`, `entry_type=odometer|distance`, the matching `odometer_km` or `distance_km`, notes |
| Vehicle energy entry | `occurred_on`, motorized vehicles' required `odometer_km`, `energy_type`, optional `quantity`, `unit`, optional `total_cost`, `is_full`, notes |
| Vehicle electricity period | `entry_kind=periodic`, inclusive `period_start`/`period_end`, optional positive `quantity` (vehicle kWh only), optional non-negative `total_cost` (CHF), notes. Same energy CRUD endpoints; no odometer, carrier, unit or full-charge fields. |
| Vehicle lease | `contract_start`, `contract_end`, CHF `rate`, `payment_interval`, `distance_limit_type`, `distance_limit_km`, `start_odometer_km`, optional same-vehicle `document_id`, notes |
| Vehicle technical profile | Optional `type_approval_number`, power/displacement/weight/towing/seat fields, notes, and up to 30 unique `{name,value,unit}` attributes |
| Vehicle service event | Normal event fields plus optional same-vehicle `document_id`, `next_due_on`, `next_due_odometer_km`, and up to 100 cost positions |
| Vehicle event | `event_type`, `occurred_on`, optional `odometer_km`, provider, required description, type-specific `modification_status`/`cleaning_scope`, and `items[{description,cost}]` |
| Vehicle OCR draft creation | same-vehicle `document_id`, `target_event_type=service|repair|cleaning`, optional `raw_text`; raw text is required when no OCR adapter is configured |
| Vehicle OCR review | provider, required valid `occurred_on` before confirmation, optional `odometer_km`, required description, and up to 100 `items[{description,cost}]` |

Notable rules:

- `quantity` and `minimum_quantity` must be numeric and zero or greater.
- Pantry quantities are normalized to three decimal places. The item editor offers `pcs`, `g`, `kg`,
  `ml`, `l`, `pack`, `bag`, `bottle`, `can`, `jar`, `box`, and `carton`; existing non-standard
  values remain selectable as legacy units while editing.
- Quantity inputs use whole-unit steps for count, gram, and millilitre units and `0.001` steps for
  kilogram and litre units. Quick adjustments remain `100` for `g`/`ml`, `0.25` for `kg`/`l`, and
  `1` for other units.
- `storage_zone` must match an existing zone. Create a zone before creating items.
- Standardized inventory records reference `pantry_standard_items`; their catalog name, category, and unit override free-form values and one definition can be assigned to multiple zones.
- `standardized_only` zones reject free-form records, `freeform_only` zones reject standardized records, and `universal` zones accept both. Existing zones default to `universal`; policy changes are blocked while incompatible records remain.
- Editing a standardized definition propagates its name, category, and unit to every linked inventory record. Referenced definitions cannot be deleted.
- Zone names are unique case-insensitively.
- Renaming a zone updates assigned item `storage_zone` values in the same transaction.
- Deleting a zone fails if any pantry items still reference it.
- Shopping item optional metadata is intentionally flexible: `amount`, `unit`, `details`, and `notes` can be empty.
- Budget amounts must be non-negative where zero is meaningful and positive for transactions/contributions.
- Budget frequencies are `monthly`, `yearly`, `semiannual`, `quarterly`, and `one_time`.
- `due_day` is 1–31. Months with fewer days clamp the occurrence to their last calendar day.
- `auto_book=true` changes a due recurring occurrence from planned to paid once its date is today or earlier. Income categories count as received revenue; all other category kinds count as used costs.
- Budget period updates accept a custom `start_date` between the adjacent cycles' starts. The selected `YYYY-MM` names the cycle's ending month, and the end is derived dynamically from the following month's start.
- Subcategories can only be assigned to root categories, must use the same `kind` as their parent, and a category cannot be its own parent.
- Category setup accepts monthly, quarterly, semiannual, or yearly billing periods. The entered category amount is normalized into the monthly budget share, so CHF 300 yearly contributes CHF 25 per month to parent rollups and dashboards.
- Category deletion is blocked while child categories, transactions, or budget items reference it.
- A creditor payment must reference an existing category and cannot exceed its outstanding amount.
- Reserve accounts are optional links on manual transactions and recurring rules. Savings-category links are always credits; use an expense category for annual bills that debit the account. Planned and cancelled entries do not affect its balance.
- Receipt parsing alone never creates a transaction; only the confirmation endpoint does.
- Deleting a confirmed receipt transaction returns the receipt to `parsed`. Deleting a creditor-payment transaction restores the creditor’s open balance.
- A motorized vehicle reuses complete acquisition date/odometer values, or the lease contract's start date/odometer for leased vehicles. Existing manual initial readings take precedence and their stored histories are not rewritten. Missing start values remain manual (never assumed zero); known values are prefilled. Automatic baselines are derived without adding synthetic history entries or writing on GET. Later manual odometer readings and individual fuel/charging entries share a chronological, non-decreasing history. Manual progress never replaces the initial baseline or creates energy/cost entries. Same-day readings are ordered by odometer, then source/ID. Every individual fuel/charging entry still requires an odometer; periodic electricity totals do not. A manual initial reading cannot be deleted while manual or energy progress entries depend on it; later manual readings remain editable/deletable. Analysis excludes time before ownership/lease start; see `tests/vehicles-mileage-baseline.test.ts` for boundary and compatibility coverage.
- Mileage period analysis attributes each entry's derived distance delta to its recorded date. Optional `from`/`to` bounds are inclusive; reversed bounds are rejected. Daily and monthly averages divide the selected distance by the inclusive calendar span, including days without an entry.
- Vehicles with `none` or `human` energy retain repeatable odometer-or-distance tracking because they have no fuel/charging workflow. A history cannot mix those two manual modes.
- Energy units must match the carrier (`kwh` for electric, `kg` for CNG/hydrogen, and `l` for petrol/diesel/LPG); `other` accepts any supported unit.
- Plug-in hybrid/electric vehicles accept editable electricity totals with month, half-year, year or custom inclusive dates in `vehicle-periodic-energy-form.tsx`. Enter only the vehicle-attributed kWh/CHF, never household totals. These entries need no initial odometer, never advance mileage and contribute exactly once to vehicle/fleet costs and cost/km. Known zero cost is allowed; missing quantity/cost is stored as unknown.
- Electricity periods cannot overlap other periods or any individual electricity entry (including zero-cost entries) of the same vehicle, on creation or correction. Fuel entries may coexist and adjacent non-overlapping periods are allowed. Per-vehicle transaction row locks serialize checks/writes/deletes; nothing is replaced automatically. Entry kind cannot be converted in place.
- Any periodic electricity entry suppresses electricity full-fill consumption estimates for that vehicle because unrecorded/free charging may make kWh totals incomplete; fuel consumption remains independent. The UI labels periods separately and explains this limit. Free charging need not be logged separately. Quantities remain exact recorded amounts, not a claimed complete electricity-consumption total.
- For individual and periodic energy entries, omitted/null/blank quantities and costs are unknown (`null` in storage/DTOs); an explicitly supplied 0 CHF means free energy. Supplied quantities must remain positive. Unit price is null if either amount is unknown. Cost sums include known amounts only and expose missing-cost counts; vehicle/fleet cost per km is unavailable until all energy costs are known. Editing can clear or later complete these fields. Historical zero costs remain unchanged.
- Consumption uses recorded quantities between full tank/charge boundaries of the same carrier/unit, including partial fills. An unknown quantity invalidates the affected interval and clears the latest estimate. A later full reading establishes a fresh boundary; a subsequent complete interval can be calculated again. Standalone mileage does not supply energy quantities or close consumption intervals.
- Vehicle event types are `service`, `repair`, `cleaning`, `modification`, and `insurance`. Cleaning scope is interior/exterior/both; modification status is active/replaced/reverted. Insurance premiums are itemized costs and therefore participate in the shared vehicle-cost basis. Event totals are always derived from their itemized Rappen costs.
- Creating or editing a vehicle event requires a non-blank cost-item description for every entered amount, including explicit zero. The shared form blocks submission, identifies and focuses the first invalid row, and preserves the draft; only completely unused rows are omitted. Named items with no amount retain the existing zero-cost behavior. Regression coverage is in `tests/vehicles-events-ui.test.tsx`.
- Any event may link one protected same-vehicle invoice or receipt. Only service events accept a next due date/odometer; the latest service is due when either threshold is reached. Event deletion cascades schedules and links, while document deletion leaves the event intact.
- Vehicle OCR output is untrusted input. Recognition creates only an editable draft; it never creates an event or cost. Only an explicit confirmation atomically creates one service/repair/cleaning event and its positions. Confirmed drafts are immutable and cannot be confirmed twice. `MONURA_VEHICLE_OCR_URL` may point to a self-hosted HTTP(S) multipart adapter returning `{text, confidence}`; pasted recognized text works without an adapter.
- Tire types are summer, winter, all-season, and offroad. Only one set may be mounted per vehicle; removal cannot precede its mounting date or odometer. Warnings trigger at the configured expected distance and at six years of age.
- Only `leased` vehicles accept a lease contract, and each vehicle has at most one. Due payments occur on the contract start and each selected calendar interval through the end date. Annual distance limits are prorated by contract days using 365.2425 days/year; projections compare average distance since contract start with the full term. Accrued payments participate in cost/km.
- Mileage and energy quantities accept at most three decimals and are stored as integer metres/milliunits. Vehicle money accepts two decimals and is stored as integer Rappen.
- Fleet cost/km is the sum of every vehicle's derived costs divided by the sum of their tracked distances. The fleet summary reads each source of truth and never persists a second copy of a cost.
