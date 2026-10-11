import { isKnownModuleId, type ModuleId } from "@/lib/modules";

// Leaf module for trusted, owning migration definitions; no database/catalog imports.
export function quoteDatabaseIdentifier(value: string): string {
  if (!/^[a-z_][a-z0-9_]{0,62}$/.test(value)) throw new Error("Invalid household database identifier.");
  return `"${value}"`;
}

export function householdBoundaryExpression(moduleId: ModuleId): string {
  if (!isKnownModuleId(moduleId)) throw new Error("Unknown household module.");
  return `household_id = NULLIF(current_setting('monura.household_id', true), '')::uuid
    AND current_setting('monura.module_id', true) = '${moduleId}'`;
}

export function householdPolicyStatements(moduleId: ModuleId, ownedTable: string): string[] {
  const target = quoteDatabaseIdentifier(ownedTable), expression = householdBoundaryExpression(moduleId);
  return [
    `ALTER TABLE ${target} ENABLE ROW LEVEL SECURITY`,
    `ALTER TABLE ${target} FORCE ROW LEVEL SECURITY`,
    `CREATE POLICY monura_household_access ON ${target} FOR ALL TO PUBLIC USING (true) WITH CHECK (true)`,
    `CREATE POLICY monura_household_boundary ON ${target} AS RESTRICTIVE FOR ALL TO PUBLIC
       USING (${expression}) WITH CHECK (${expression})`
  ];
}
