# Retained module UI reference

Read only the reference needed for the task. Paths are repository-relative.
The [household feature checkpoint](../feature-checkpoint.md) describes the connected
runtime; all five domain modules use validated household contexts.


`components/monura-app.tsx` is a small authenticated shell. It owns session/module metadata,
theme, launcher/navigation state, and hash canonicalization, then delegates the active workspace to
`components/modules/module-host.tsx`. Module entries are dynamically imported and only the active
entry is mounted, so an inactive module performs no data requests. Disabled or unknown hashes fall
back to Home; legacy `#alerts` and `#zones` hashes still resolve into Pantry when Pantry is enabled.

Each module owns its server snapshots, forms, loading/error/retry state, mutations, and toast state.
Changing the active module unmounts the previous entry. `ModuleErrorBoundary` contains unexpected
render failures to that module rather than replacing the shell or another module.

Modules:

| Module | Behavior |
| --- | --- |
| `home` | Launcher cards for the other workspaces. |
| `pantry` | Inventory and Zones subviews. Inventory contains stats, filters, the prioritized expired/expiring/low-stock alert rail, item cards, a zone-policy-aware add/edit drawer, and consume/restock actions. Zones contains zone create/edit/delete, summary cards, acceptance-mode controls, and the standardized item catalog. |
| `planning` | Shopping lists, generated-item provenance/history and the direct gated Pantry restock/expiry guidance. No recipe tabs or Recipes requests. |
| `recipes` | Own Recipe book / lazy Week plan, editor, 50 Swiss choices, reviewed URL imports and meal snapshots via canonical Recipes APIs. Explicit effective Recipes access is required. Authorized Pantry/Planning integration slots appear in Week plan. [Technical acceptance](../planning/recipes-module-acceptance.md) and [human review](../planning/recipes-module-review.md) are recorded separately. |
| `budget` | Standalone `BudgetApp`: monthly current/target plan, category setup, separate cost/revenue entry, dated automatic rules, category progress, goals, creditors, exports, and receipt drafts. |

`lib/client/api-client.ts` provides the shared JSON fetch behavior: a `401` redirects to
`/login?next=<current path + search + hash>`. Successful mutations refresh only data owned by the
same module. The Pantry/Planning extension similarly refreshes only its Pantry projection.

- The pantry item editor disables credential autofill and marks all fields as non-credential data so
  password managers do not mistake pantry item names for usernames.
- The Zones subview places the reusable standardized-item catalog directly below the Storage zones banner, before the zone editor/registry, and manages each zone's accepted item type. The item drawer switches between catalog selection and free-form fields, constraining the choice for standardized-only and free-form-only zones.
- The compact shared top bar uses inline module navigation on wide screens and a 3x3 launcher
  menu below `900px`; it is in normal document flow on small screens. Account, sign-out, and theme
  controls are grouped in a profile menu. The optional shell Pantry action appears only in Pantry.
- `components/ui/editor-drawer.tsx` provides native modal dialogs for Pantry, Vehicles, and Budget
  entry/salary/receipt forms and Recipes recipe/import/starter/meal flows. Recipes stock-link, run and shopping-review integration controls reuse these same drawers, including focus management, Escape, focus restoration, and scroll locking.
  Vehicle identity/acquisition details are optional expandable groups; save/cancel actions stay reachable.
- Pantry uses one inventory search with zone/category filters, compact statistics, and expandable
  priority details after the stock list. An unconfigured pantry prioritizes creating its first zone.
- `app/workspace.css` owns the current compact presentation and light/dark surface/action tokens.
  Space-separated RGB variables must use slash alpha (`rgb(var(--ink-rgb) / 0.3)`), never mixed commas.
  The actual Keycloak login additionally loads `css/compact.css` and shows only the sign-in task.
