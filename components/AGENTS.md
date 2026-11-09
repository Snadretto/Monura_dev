# Component boundaries

- `app/page.tsx` mounts `HouseholdWorkspace`, which validates session/manifest and
  supplies a captured client to `MonuraApp`. Read `docs/feature-checkpoint.md` and
  `docs/household-navigation.md` before changing household/module lifetimes.
- Module entries own their data, forms, mutation refreshes and loading/error state.
  The shell owns navigation, theme and Core metadata. Optional Pantry guidance belongs
  to the gated `pantry-planning` extension, not Planning's standalone data path.
- Preserve lazy module mounting, unmount/request cancellation and stale-response guards.
  Tab/component extraction must preserve the existing lifetime of unsaved drafts.
- Recipes owns `components/modules/recipes/` and canonical `/api/recipes` requests;
  Planning's mounted entry owns shopping lists and direct Pantry guidance. #92 mounts
  stock/runs/review in Recipes through named, separately gated extension slots. The component harness
  (`npm run test:recipes:browser`) uses synthetic APIs and the production catalog;
  `npm run test:e2e` verifies real runtime/browser/restore integration under #93.
- Reuse `components/ui/editor-drawer.tsx` and `workspace-tabs.tsx`; retain keyboard,
  focus restoration and autofill semantics. Product copy is English; the shipped Swiss
  recipe content is intentionally Swiss High German. Starter imports are explicit.
- CSS loads `app/globals.css` before `app/workspace.css`; later overrides are intentional.
  Keycloak login styling has its own theme. Preserve selectors and cascade order.
- Run owning UI tests and relevant workspace/autofill tests. Changes to shared module
  navigation/loading also require `tests/module-ui-network.test.tsx`.
