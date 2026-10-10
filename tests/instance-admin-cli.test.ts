import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { parseInstanceAdminCommand } from "@/scripts/instance-admin";

describe("operator-only instance administration CLI", () => {
  const flags = ["--issuer", "https://identity.example.test/realms/test", "--subject", "synthetic-subject", "--reason", "Explicit test operation"];

  it("requires a preview/apply operation, exact target and explicit confirmation", () => {
    expect(parseInstanceAdminCommand(["plan", "bootstrap", ...flags])).toMatchObject({ action: "plan", request: { operation: "bootstrap", reactivate: false } });
    expect(parseInstanceAdminCommand(["apply", "recover", ...flags, "--reactivate", "--confirm-plan", "a".repeat(64)])).toMatchObject({ action: "apply", expectedPlanHash: "a".repeat(64), request: { operation: "recover", reactivate: true } });
    for (const args of [[], ["plan"], ["grant", "bootstrap", ...flags], ["apply", "bootstrap", ...flags],
      ["plan", "bootstrap", ...flags, "--reactivate"], ["plan", "recover", ...flags, "--confirm-plan", "a".repeat(64)],
      ["plan", "recover", ...flags, "--subject", "duplicate"], ["plan", "recover", ...flags, "--admin", "true"],
      ["apply", "recover", ...flags, "--confirm-plan", "short"], ["plan", "bootstrap", "--subject", "alone"]]) {
      expect(() => parseInstanceAdminCommand(args)).toThrow("Usage");
    }
  });

  it("bundles the same implementation, and no online path imports operator recovery", () => {
    const builder = readFileSync("scripts/build-module-maintenance.mjs", "utf8");
    expect(builder).toContain('"instance-admin.ts"');
    expect(builder).toContain('"instance-admin.mjs"');
    function scan(directory: string): string[] {
      return readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
        const file = path.join(directory, entry.name);
        return entry.isDirectory() ? scan(file) : /\.tsx?$/.test(file) ? [file] : [];
      });
    }
    const operatorFiles = new Set(["lib/server/core/operator-admin.ts", "lib/server/core/operator-household-upgrade.ts"]);
    for (const file of [...scan("app"), ...scan("components"), ...scan("lib")].filter(file => !operatorFiles.has(file))) {
      expect(readFileSync(file, "utf8"), file).not.toMatch(/operator-admin|operator-household-upgrade|scripts\/(instance-admin|household-upgrade)|applyOperatorAdmin|planOperatorAdmin|applyHouseholdUpgrade|planHouseholdUpgrade/);
    }
  });
});
