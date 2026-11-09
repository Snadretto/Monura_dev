import fs from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import {
  parseMaintenanceCommand,
  planIsEmpty
} from "@/scripts/module-maintenance";

describe("module maintenance CLI", () => {
  it("accepts registered top-level module names and an exact purge hash", () => {
    expect(parseMaintenanceCommand(["verify"])).toEqual({ kind: "verify" });
    expect(parseMaintenanceCommand(["verify-recipes-release"])).toEqual({kind:"verify-recipes-release"});
    expect(parseMaintenanceCommand(["plan", "recipes"])).toEqual({ kind: "plan", moduleId: "recipes" });
    expect(parseMaintenanceCommand(["plan", "planning"])).toEqual({
      kind: "plan",
      moduleId: "planning"
    });
    expect(parseMaintenanceCommand(["apply", "budget", "a".repeat(64)])).toEqual({
      kind: "apply",
      moduleId: "budget",
      expectedPlanHash: "a".repeat(64)
    });

    for (const invalidModule of ["core", "keycloak", "pantry-planning", "all", ""]) {
      expect(() => parseMaintenanceCommand(["plan", invalidModule])).toThrow(
        "Unknown module"
      );
    }
    expect(() => parseMaintenanceCommand(["apply", "pantry", "short"])).toThrow(
      "64-character"
    );
    expect(() => parseMaintenanceCommand(["plan", "pantry", "unexpected"])).toThrow(
      "Usage"
    );
    expect(() => parseMaintenanceCommand(["verify", "planning"])).toThrow("Usage");
  });

  it("treats only a missing schema and empty ledger as an idempotent purge", () => {
    expect(
      planIsEmpty({
        scope: "all-households",
        moduleId: "planning",
        tables: [
          { name: "shopping_list_items", exists: false, rowCount: 0 },
          { name: "shopping_lists", exists: false, rowCount: 0 }
        ],
        appliedMigrationVersions: [],
        fileStore: { exists: false, fileCount: 0, totalBytes: 0, fingerprint: "0".repeat(64) },
        planHash: "0".repeat(64)
      })
    ).toBe(true);
    expect(
      planIsEmpty({
        scope: "all-households",
        moduleId: "planning",
        tables: [
          { name: "shopping_list_items", exists: false, rowCount: 0 },
          { name: "shopping_lists", exists: true, rowCount: 0 }
        ],
        appliedMigrationVersions: [1],
        fileStore: { exists: false, fileCount: 0, totalBytes: 0, fingerprint: "0".repeat(64) },
        planHash: "1".repeat(64)
      })
    ).toBe(false);
  });

  it("bundles the exact backend purge contract instead of duplicating SQL", () => {
    const source = fs.readFileSync(
      path.join(process.cwd(), "scripts", "module-maintenance.ts"),
      "utf8"
    );
    const buildScript = fs.readFileSync(
      path.join(process.cwd(), "scripts", "build-module-maintenance.mjs"),
      "utf8"
    );

    expect(source).toContain("planModuleDataPurge");
    expect(source).toContain("purgeModuleData");
    expect(source).toContain("closeDatabasePool");
    expect(source).toContain("ensureDatabase");
    expect(source).not.toContain("DROP TABLE");
    expect(source).not.toContain("monura_module_migrations");
    expect(buildScript).toContain(
      '".next", "standalone", "scripts"'
    );
    expect(buildScript).toContain('"module-maintenance.mjs"');
  });
});
