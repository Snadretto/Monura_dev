import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";

import { getDatabasePool, withModuleMaintenanceTransaction } from "@/lib/server/db";
import { HouseholdContextError, HouseholdUnavailableError } from "@/lib/server/errors";
import { handleRouteError } from "@/lib/server/http";
import {
  queryHouseholdDatabase, withHouseholdTransaction,
  type HouseholdContext, type HouseholdSessionSnapshot
} from "@/lib/server/households/context";
import { runHouseholdWork } from "@/lib/server/households/execution-scope";
import { householdRowSecurityStatements, quoteDatabaseIdentifier } from "@/lib/server/households/rls";

describe("household context boundary", () => {
  const snapshot: HouseholdSessionSnapshot = {
    identity: { issuer: "https://issuer.example.test", subject: "subject-a" },
    householdId: randomUUID(), revision: "revision-a"
  };

  it("rejects missing, forged and deserialized contexts below the API", async () => {
    for (const context of [undefined, null, {}, { ...snapshot, moduleId: "planning" }]) {
      await expect(queryHouseholdDatabase(context as HouseholdContext, "planning", "SELECT 1"))
        .rejects.toBeInstanceOf(HouseholdContextError);
    }
  });

  it("rejects missing/invalid selections and stale revisions before opening a database", async () => {
    for (const session of [undefined, { ...snapshot, householdId: "bad-id" },
      { ...snapshot, identity: null }, { ...snapshot, revision: "revision-b" },
      { ...snapshot, revision: 42 }]) {
      await expect(withHouseholdTransaction(session as HouseholdSessionSnapshot,
        "planning", "revision-a", async () => true)).rejects.toBeInstanceOf(HouseholdContextError);
    }
  });

  it("does not expose household existence in HTTP errors", async () => {
    const response = handleRouteError(new HouseholdUnavailableError());
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: "Not found." });
    expect(handleRouteError(new HouseholdContextError()).status).toBe(409);
  });

  it("prevents privileged pool access and nested household work inside a domain callback", async () => {
    await runHouseholdWork(async () => {
      expect(() => getDatabasePool()).toThrow("cannot open privileged");
      expect(() => runHouseholdWork(async () => undefined)).toThrow("cannot open privileged");
      await expect(withHouseholdTransaction(snapshot, "planning", "revision-a", async () => true))
        .rejects.toThrow("cannot open privileged");
      // Initialization also reaches the same protected pool boundary.
      await expect(withModuleMaintenanceTransaction("planning", async () => undefined))
        .rejects.toThrow("cannot open privileged");
    });
  });
});

describe("household migration policy primitives", () => {
  it("uses a restrictive read/write policy and enables forced RLS", () => {
    const sql = householdRowSecurityStatements("planning", "shopping_lists").join("\n");
    expect(sql).toContain("FORCE ROW LEVEL SECURITY");
    expect(sql).toContain("AS RESTRICTIVE FOR ALL TO PUBLIC");
    expect(sql).toContain("WITH CHECK (household_id");
    expect(sql).toContain("current_setting('monura.module_id', true) = 'planning'");
    expect(sql).toContain("NULLIF(current_setting('monura.household_id', true), '')::uuid");
  });

  it("refuses cross-module tables, Core tables and untrusted identifiers", () => {
    for (const table of ["monura_identities", "budget_items", "shopping_lists; DROP SCHEMA public"]) {
      expect(() => householdRowSecurityStatements("planning", table)).toThrow("owned by its module");
    }
    for (const name of ["", "a.b", "role; RESET ROLE", "a".repeat(64), 'a"']) {
      expect(() => quoteDatabaseIdentifier(name)).toThrow("Invalid household database identifier");
    }
    expect(quoteDatabaseIdentifier("monura_domain")).toBe('"monura_domain"');
  });
});
