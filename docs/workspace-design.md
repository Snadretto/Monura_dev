# Workspace design refresh

This update makes Monura's daily tasks easier to reach on desktop and narrow screens,
while retaining its warm coral identity, English interface, and independent modules.
It changes presentation and navigation, not household data or budget calculations.

## Navigation and visual foundations

- A compact header shows inline module navigation on wide screens and a module
  launcher below 900 CSS pixels. Account details, sign-out, and appearance settings
  live in a profile menu. Pantry's quick action no longer appears in other modules.
- Home introduces the available workspaces with a clear heading and consistent cards.
- Correct slash-alpha RGB syntax restores previously missing backgrounds, borders,
  and shadows in both the application and the Keycloak theme.
- Shared light/dark surfaces, quieter shadows, consistent spacing, and tabular numerals
  improve readability. Primary action backgrounds provide at least 4.5:1 calculated
  contrast for normal white text; coral remains the brand accent.
- Appearance is initialized by the root layout for both module and Core pages.
  Saved choices survive reloads, household remounts and React's development effect
  replay. Initialization never writes the temporary light fallback to browser storage.
- Visible focus states, a skip-to-workspace link, and reduced-motion styles support
  keyboard navigation and user display preferences.

## Budget: organise around everyday tasks

The former long dashboard is divided into six keyboard-accessible views:

| View | Purpose |
| --- | --- |
| Overview | Remaining budget, compact totals, and category performance |
| Transactions | Filter, paginate, and review the selected period's bookings |
| Recurring rules | Manage planned expenses and income rules |
| Reserves | Review reserve accounts, annual goals, and creditors |
| Annual overview | Select the reporting year and review annual performance |
| Settings | Configure the period start, maintain categories, and export data |

Add transaction, Record salary, and Import receipt are available from the module
header and open dedicated editors. The period selector shows the exact date range
and previous/next controls; the existing ending-month salary-cycle logic is unchanged.

An empty budget offers an optional setup card instead of automatically opening a
browser confirmation. Recommended categories still start at zero and do not create
transactions or recurring rules. Switching tabs preserves local form state and does
not initiate additional module requests.

## Pantry: prioritise stock and search

One inventory search works with zone, category, and stock-status filters. Clear
filters appears only when a filter is active. Compact statistics and a single-row
mobile status selector bring stock closer to the top of the page.

The stock list precedes expandable priority details. Empty states explain the next
step: create a storage zone first, then add an item. Sample stock is a secondary,
explicit action rather than the main onboarding path.

## Planning: recipes and shopping lists

Planning keeps shopping lists as its initial view and adds a keyboard-accessible
Recipes tab. The recipe book supports title/ingredient search, archive filters,
ordered ingredients, preparation and a read-only servings preview. At narrow widths,
the recipe list and detail stack vertically. The editor uses the shared drawer and
retains a closed draft until it is saved, explicitly discarded or the household is
left through the existing confirmation flow. See [recipe editor](planning-recipe-editor.md)
for behavior, browser evidence and remaining device/user acceptance.

The lazy Week plan tab adds local Monday–Sunday dates, several meals per day, exact
servings previews and explicitly reviewed recipe snapshots. The same household
procurement run remains visible across weeks. Meal/run drawers retain closed drafts,
use the shared household guard and abort old requests on unmount. See
[meal planning](planning-meals.md) for persistence, API and verification details.

With both modules enabled, Week plan offers explicit ingredient-stock review and a
native link-confirmation drawer. A selectable cooking date controls eligible/MHD-review
totals; zone, free-unit and missing-reference issues stay visible. Planning-only can
remove a saved stock link from the recipe editor without a Pantry request. See
[authorized stock integration](planning-pantry-stock.md).

## Editors and login

The [shopping-review drawer (#77)](planning-procurement.md) is an optional Week plan area
with both modules. It names the target list, shows full-run demands/allocations/shortages,
exact final rounding, MHD exceptions and separate checked-purchase/surplus decisions.
Each review is acknowledged before explicit confirmation; changed decisions require an
updated preview. One sticky primary action area keeps update/confirm reachable on mobile.
Closing retains guarded choices; conflicts never retry silently. Generated shopping entries
show meal origins and protect amount/unit editing while retaining explicit metadata editing.

Pantry, Vehicles, and Budget's transaction, salary, and receipt editors share a
native modal drawer. It has an opaque background, moves focus into the form,
contains Tab navigation, closes with Escape, restores the opener's focus, and
locks background scrolling. Validation opens an optional section when it contains
an invalid field.

Vehicle identity and acquisition details are expandable optional groups. Common
editors keep save/cancel controls reachable while scrolling. The actual Keycloak
login uses a compact, centred sign-in card without developer setup explanations;
username and current-password autofill remain enabled there. The application's
login hand-off page is simplified as well.

## Implementation and compatibility

- `app/globals.css` supplies base styles; `app/workspace.css`, imported afterwards,
  contains the workspace tokens and responsive presentation.
- `components/ui/editor-drawer.tsx` and `components/ui/workspace-tabs.tsx` provide
  shared interaction primitives without loading module data.
- Keycloak loads `css/monura-login.css` followed by `css/compact.css` through the
  theme's `theme.properties`; its existing authentication form contract is preserved.
- API contracts, database schemas, migrations, module enablement, and financial
  calculations are unchanged. No data conversion or account reset is required.
- The existing [frontend](module-frontend-boundaries.md) and
  [backend](module-backend-boundaries.md) module ownership rules remain in force.

## Verification

The update was exercised in Firefox and Chrome at desktop, tablet, and narrow
viewport widths, including light/dark views, the actual Keycloak login, keyboard
dialog handling, filtered inventory, longer labels, and transaction pagination.
Additional narrow-screen checks covered 320 CSS pixels. Populated browser fixtures
were not saved to the application database.

Regression coverage includes valid RGB syntax, primary action contrast, drawer
focus/Tab/Escape/cleanup, optional-field validation, tab navigation, login autofill,
and voluntary budget setup. A previously date-dependent budget service test now
fixes its test clock without changing product logic or expected financial results.

Standard checks are `npm test` and `npm run build`. Optional PostgreSQL integration
tests require `MONURA_TEST_DATABASE_URL` pointing to a disposable database, as
described in the root README. Visual checks use resized desktop browsers, not a
physical touch device; they are not a complete WCAG audit or Safari certification.

Local deployment files, test credentials, screenshots, and browser reports remain
under the ignored `data/` directory and are not part of this change.
