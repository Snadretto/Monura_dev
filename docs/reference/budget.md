# Budget behavior reference

Read only the reference needed for the task. Paths are repository-relative.
The [household feature checkpoint](../feature-checkpoint.md) describes the connected
runtime; Budget APIs are [household-bound](../budget-households.md), while the retained
module UI awaits Home integration in #62.


- Budget is organised into Overview, Transactions, Recurring rules, Reserves, Annual overview,
  and Settings using keyboard-accessible `components/ui/workspace-tabs.tsx`. Switching these views
  preserves local form state and does not load another module. Remaining budget leads the summary;
  period start/category setup/exports live in Settings, and annual controls in Annual overview.
- Add transaction, Record salary, and Import receipt open modal editors from the module header.
  The selected ending-month salary-cycle calculation is unchanged, with previous/next month controls
  and a human-readable exact date range.
- `lib/client/shell-navigation.ts` registers the top-level Pantry, Planning, Budget, and Vehicles workspaces. Alerts and Zones are Pantry-owned views, so they do not appear in the launcher or top module pills.
- `components/modules/module-host.tsx` only mounts `BudgetApp` while Budget is active, avoiding budget fetches in every other workspace.
- `/budget` is compatibility-only and redirects to `/#budget`.
- Budget readiness is cached through `moduleDatabaseReadyPromises` in `lib/server/db.ts`. Concurrent first loads share the module's readiness promise; the forward-only migration chain verifies/applies changes under PostgreSQL transaction advisory locks. Pool changes reset readiness.
- The dashboard displays the selected `YYYY-MM` month and either the `current` or `target` category plan. The collapsible annual overview uses a separate `YYYY` selector plus a persisted, household-specific start-month setting and covers the same salary-cycle month calculations from that start month through December of the selected year. Yearly category plans retain their full annual target in annual totals and category rollups even when the overview starts mid-year, while monthly rows and category copy keep the normalized monthly allocation. Its monthly rows retain credits into linked reserve accounts and show budget balance as the planned monthly expense budget minus paid expenses, independent of actual income. Its annual totals and category rollups exclude reserve-account credits.
- The monthly summary's remaining budget is the expense plan minus paid expenses. Extra income affects received income and cash balance data, but never increases the displayed expense budget remaining.
- A paid annual invoice in a category with a `yearly` plan is an annual-reserve settlement. It remains in the dated transaction ledger but does not increase that month's paid expenses, category actuals, or actual balance; the annual overview adds the full settlement back to the matching category and totals so it shows the annual budget variance. Credits into linked reserve accounts remain visible in the monthly Budget vs. Actual view, the annual overview's per-month rows, and the account balance, but are excluded from annual totals and category rollups; the eventual linked debit for the bill is counted instead. The annual overview header uses this budget variance, not cash balance.
- Budget copy, notifications, form options, generated transaction metadata, month names, and CHF
  formatting use English with the `en-CH` locale. Known German payment-method values from existing
  records are displayed with English labels.
- The budget starts empty and offers an optional inline setup card on Overview, without opening a browser confirmation on module entry. Newly imported recommended categories use English labels and zero-value current/target plans, never add transactions, recurring rules, goals, or creditors. The manual "Add recommended categories" action remains inside Budget structure in Settings while no categories exist. Updates do not rename existing user categories.
- Budget setup groups all categories into Income and Expense sections; savings and liabilities are shown with expenses. Each primary/root category has a collapsed box whose header shows its type and subcategory count. Opening it reveals a compact primary-category editor followed by the existing full-size cards for its assigned subcategories.
- Root categories drive dashboard summaries; transactions booked into subcategories roll up into their parent budget line. The Budget vs. Actual panel keeps root categories visible by default and exposes each root's subcategory budget/actual status through an expandable detail section.
- Root category budgets are derived from the sum of their subcategory plans for both current and target scenarios. Roots remain directly editable only while they have no subcategories.
- Subcategory budgets can be entered with a billing period. Category rollups and dashboards use the normalized monthly share of each subcategory.
- Budget mutations re-read the monthly dashboard, annual overview, categories, rules, and transactions without toggling the blocking Budget loading state. The initial month/scenario/year load still uses the loading state, but saves use `refreshAfterMutation()` so open setup groups and adjacent category inputs stay usable during batch edits.
- A selected month names the ending month of a salary cycle, defaulting to the prior month's 25th through the selected month's 24th. Each month can override its exact start date; changing the next month also adjusts the prior month's end.
- The salary card can optionally use the entered salary receipt date as the selected budget month’s start.
- Reserve accounts appear beside annual goals. Link a recurring transfer as a credit and an annual bill as a debit to track the money held for annual expenses.
- Each reserve-account card shows the planned transfer for the selected salary-cycle month, summed from its due recurring credit rules. Its opening balance can be edited after creation; manual movements and linked debits affect the current balance but not this planned-transfer target.
- `ensureBudgetMonth()` lazily creates due recurring transactions. The occurrence key `<budget_item_id>:<YYYY-MM>` is unique within the household and makes generation idempotent. Automatic posting is evaluated whenever that month is loaded; there is no background scheduler.
- Rules can target a day of month. Automatic cost rules become paid/used on or after that date; automatic income rules become received revenue. Non-automatic rules remain planned until manually marked paid/received.
- Active recurring rules are shown as compact, transaction-style cards with distinct income/expense accents and a maximum of 10 rules per page. Pagination controls appear below the cards when more than 10 rules exist. Pressing `Edit` expands the selected card into a responsive editor for name, category, amount, frequency, payment method, due day, start/end dates, reserve-account linkage, and automatic posting without requiring horizontal scrolling.
- Monthly transactions use the same compact card and 10-entry pagination ceiling as recurring rules, keeping both side-by-side panels at the same bounded height. Category reassignment stays collapsed until requested, then expands inside the selected card without widening the panel.
- Monthly transactions can be filtered together by primary/root category, payment method, and exact transaction date. Selecting a primary category includes bookings assigned directly to it and to any of its subcategories; changing or clearing filters resets transaction pagination and closes the category editor.
- Manual entry has an explicit Costs/Revenue switch and only offers categories of the corresponding kind. Salary is therefore revenue and never contributes to `spentRappen`.
- The salary card records income against the currently selected active income category and shows how much has already been received in that category during the selected month.
- Recurring rules can be reassigned to a different category, and visible transactions can be re-linked to another compatible category from the UI.
- Visible bookings can be removed. Manual/receipt bookings are deleted; recurring bookings are cancelled for that occurrence so their rule can continue in later periods.
- Receipt support currently parses pasted or uploaded `.txt` OCR output. Image/PDF OCR execution and binary receipt persistence are not implemented. The UI states this limitation and still enforces manual confirmation.
- Exports are authenticated downloads from `/api/budget/export` as JSON or CSV, carrying the mounted household context revision.

## Persistence and transaction pitfalls

- All 13 Budget tables have household ownership, forced RLS and composite references. Explicit membership is required, including for instance admins.
- Only schema migration readiness is cached per database pool. Business defaults, recommendations and settings are household-specific; service calls reuse the admitted transaction and serialize compound work with a household advisory lock. Historical v1–v4 migration programs remain immutable.
- The current budget flow assumes user-managed setup. Without at least one active income category, the salary entry flow cannot post; without at least one active non-income category, receipt confirmation and creditor-payment posting cannot proceed.
- Recurring rows are planned by default. Marking them paid moves costs into actual spending or income into actual revenue.
- Exception: recurring rules with `auto_book=true` become paid automatically when their due date is reached and the month is processed.
- Automatic posting is request-driven, not cron-driven. A transaction is advanced when the dashboard or transaction list loads that month.
- Revenue is determined by `budget_categories.kind = 'income'`; do not infer it from a rule or transaction name.
- Budget month filters use `budget_periods`, not calendar-month boundaries. A July period may include transactions from late June through late July.
- Do not hard-delete recurring occurrences from the UI: they would be regenerated from their rule. Set their status to `cancelled` for that period instead.
- Annual, semiannual, and quarterly items generate their full cash amount in the due month, while category plans use normalized monthly budget amounts.
- Budget money DTOs use integer `*Rappen` fields. Do not perform financial persistence with floating-point CHF values.
- The receipt parser is not an image/PDF OCR engine. It requires OCR text and must not create expenses before explicit confirmation.
