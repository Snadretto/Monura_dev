# Exact quantities and safe Pantry unit changes (#71)

Current acceptance (2026-10-25): the user approved the locally tested recipe-planning
functions for PR review. The dated implementation evidence below is retained; later
verification, upgrade guidance and remaining device/production checks are consolidated
in [the #78 handover](planning-acceptance.md).

This implements RP-02 of [Epic #68](https://github.com/Snadretto/Monura_dev/issues/68)
under the [RP-01 contract](planning/recipe-meal-planning-contract.md).
Recipes, meal planning and procurement APIs remain subsequent work.

## Shared calculation

`lib/quantities.ts` is pure code shared by clients and services, with no module loads,
database, React or network dependency. `g/kg`, `ml/l` and `pcs` have explicit dimensions
and canonical base units `g`, `ml` and `pcs`. Package/free units have no inferred size.
Decimal strings are validated before parsing into reduced rational `bigint` values.
Recipe amounts allow 0.001–1,000,000, portions 0.001–1000, with at most three decimals.
Base quantities are bounded at 1,000,000,000,000. These helpers are ready for the
later Planning APIs; existing Pantry number DTOs remain unchanged.

Portion scaling and addition preserve fractions until the caller finishes aggregation.
Display rounds half up to three places and shows `<0.001` for smaller positive values.
Purchasing rounds up to 0.001 base unit or whole pieces, with exact fractions and
rounding differences available to the future preview. For example, three one-third
gram demands sum to exactly 1 g; a single one-third gram purchase rounds up to 0.334 g.

`lib/pantry-units.ts` adapts stored Pantry numbers to the exact conversion. A changed
unit must have a compatible dimension, stay within the base bound and fit three
decimal places without loss. `1 kg → g` is 1000 g; `0.001 g → kg` fails rather than
becoming zero. Untouched legacy units and amounts remain readable and editable.

## API and editor behavior

A catalog update converts every linked item's quantity **and** minimum quantity in
the admitted Pantry transaction. It validates all conversions before writes and
updates names/categories/units together with the numbers. An incompatible catalog
change, such as `pack → g`, is rejected even for an unused definition. The MVP has
no bulk package-content conversion endpoint.

For an individual free item:

- `PATCH /api/items/[id]` with `{ "unit": "g" }` converts stored kg quantities and
  minimums automatically. Explicit amounts are accepted without additional confirmation
  only if they equal the exact conversion of the stored values.
- To deliberately replace amounts, supply `confirm_unit_change: true`, both `quantity`
  and `minimum_quantity` in the target unit, and the new `unit` or target catalog ID.
  Both amounts must be non-negative, bounded and fit three decimals. This is an
  explicit new measurement, not an automatic conversion of package size or density.
- Incomplete, ambiguous, incompatible or lossy automatic changes return 400 and
  preserve the previous record. Other fields and existing URLs/DTO fields stay stable.

Assigning a catalog item also converts inherited numbers. On creation, an omitted
unit means the catalog unit; an explicitly submitted unit describes the submitted
numbers and is converted or rejected. On an update to an already linked item,
explicit numbers with an old compatible catalog unit are converted into the current
catalog unit. A stale kg editor therefore cannot silently write kg numbers as g.
Explicit replacement confirmation requires amounts labelled in the current target
unit; a changed catalog must be reviewed again if that no longer matches.

The item editor converts compatible changes visibly, including catalog assignment.
When conversion is impossible it clears both amount inputs, asks for new quantities
and requires a confirmation checkbox. A failed save retains the draft and error.
Catalog and item editors keep existing free units selectable. Existing request
cancellation and household-switch lifetimes remain unchanged.

## Transaction and lock scope

Every Pantry mutation first obtains the context-bound PostgreSQL transaction advisory
lock derived from `monura:pantry:mutation:<household UUID>`. Catalog/item row locks
follow it; all statements still use `queryHouseholdDatabase` on the restricted role.
There are no nested transactions or global domain queries. The lock is held until
the surrounding household transaction commits or rolls back.

Serializing writes per household also covers item creation/deletion, reassociation,
quantity adjustments and zone changes. It prevents an old catalog unit from being
introduced during propagation, without a conflicting catalog/item/zone lock order.
Reads and mutations in other households remain independent. This deliberately trades
parallel writes within one household for a simple consistent mutation boundary.
Quick adjustments accept an optional `expected_unit` and check it after obtaining
the mutation and item locks. Pantry and its Planning extension always send the unit
shown by the button; a stale unit returns 400 without changing the quantity. Legacy
callers omitting this additive field retain the existing meaning of a delta in the
item's current unit when the mutation obtains its lock.

No schema migration or backfill is needed. Existing migration payloads/checksums,
RLS policies, ownership inventories and stored units are unchanged. Quantities outside
the new conversion bounds are preserved on unrelated edits and rejected only when
an automatic conversion would use them.

## Verification

The shared quantity suite covers dimensions, exact decimals, bounds, fraction
aggregation, zero/half-piece behavior, rounding ties and lossy/unknown conversions.
Editor tests cover visible conversion, explicit replacement, catalog assignment and
draft retention after an error. Real PostgreSQL tests cover multiple zones, A/B
isolation, minima, legacy values, stale-unit input, transactional rollback after a
later SQL write fails, and concurrent creation/reassociation/adjustment during a
catalog change. The concurrency test observes actual PostgreSQL advisory-lock waits
and verifies that a different household remains writable.

Verified on 2026-10-14 with Node 24.21.0:

- `npm run test:pantry`: 59 tests passed.
- `npm run check`: TypeScript and all 529 non-PostgreSQL tests passed on the final source.
- `npm run test:postgres`: all 232 tests passed on a separate disposable PostgreSQL 16,
  including the archive round-trip. After the stale-unit guard was added, the final
  Pantry units/rules/tenancy suites were repeated: all 37 tests passed.
- `npm run build`: production app and all three operator/maintenance bundles passed.
- Documentation links/anchors and Git whitespace checks passed.

The first simultaneous build/typecheck attempt raced on generated Next types; the
final commands ran in sequence. The sandbox blocked Bash fixture processes in the
installer suites with EPERM; the successful complete check ran outside that sandbox.
All PostgreSQL fixtures used newly created test containers, removed afterwards.
No application database, production grants, migration ledger or deployment was changed.

Automated verification does not constitute human acceptance; physical mobile/WebView
testing remains pending. The branch is `feat/68-recipe-meal-planning`; the next dependent
work package is #72 (recipe/ingredient persistence and APIs).
