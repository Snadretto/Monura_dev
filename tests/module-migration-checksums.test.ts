import { describe, expect, it } from "vitest";

import {
  canonicalMigrationPayload,
  migrationPayloadChecksum
} from "@/lib/server/module-migration";
import { BUDGET_MIGRATIONS } from "@/lib/server/modules/budget/migrations";
import { PANTRY_MIGRATIONS } from "@/lib/server/modules/pantry/migrations";
import { PLANNING_MIGRATIONS } from "@/lib/server/modules/planning/migrations";
import { VEHICLES_MIGRATIONS } from "@/lib/server/modules/vehicles/migrations";
import { CORE_MIGRATIONS } from "@/lib/server/core/migrations";
import { RECIPES_MIGRATIONS } from "@/lib/server/modules/recipes/migrations";
import { PLANNING_RECIPES_HANDOVER_MIGRATION } from "@/lib/server/modules/planning/recipes-handover-migration";

const MODULE_MIGRATIONS = {
  core: CORE_MIGRATIONS,
  pantry: PANTRY_MIGRATIONS,
  planning: [...PLANNING_MIGRATIONS, PLANNING_RECIPES_HANDOVER_MIGRATION],
  budget: BUDGET_MIGRATIONS,
  vehicles: VEHICLES_MIGRATIONS,
  recipes: RECIPES_MIGRATIONS
} as const;

describe("canonical module migration checksums", () => {
  it("serializes object keys deterministically", () => {
    expect(canonicalMigrationPayload({ beta: 2, alpha: [true, "value"] })).toBe(
      canonicalMigrationPayload({ alpha: [true, "value"], beta: 2 })
    );
  });

  for (const [moduleId, migrations] of Object.entries(MODULE_MIGRATIONS)) {
    for (const migration of migrations) {
      it(`${moduleId}@${migration.version} matches its declared checksum`, () => {
        expect(migration.checksum).toBe(migrationPayloadChecksum(migration.payload));
      });
    }
  }
});
