import { defineSqlMigration } from "@/lib/server/module-migration";
import { withSchemaVerification, type MigrationSchemaContract } from "@/lib/server/migration-schema";
import { VEHICLES_HOUSEHOLD_SCHEMA, verifyVehiclesHouseholdBoundary } from "@/lib/server/modules/vehicles/household-migration";

const schema: MigrationSchemaContract = {
  ...VEHICLES_HOUSEHOLD_SCHEMA,
  tables: VEHICLES_HOUSEHOLD_SCHEMA.tables.map((table) => {
    if (table.name === "vehicle_mileage_entries") return {
      ...table, columns: [...table.columns, ["is_initial", "boolean", false] as const],
      defaults: { ...table.defaults, is_initial: "false" }
    };
    if (table.name !== "vehicle_energy_entries") return table;
    const defaults = { ...table.defaults };
    delete defaults.total_cost_rappen;
    return { ...table, defaults, columns: table.columns.map(([name, type, nullable]) =>
      [name, type, nullable || name === "quantity_milliunits" || name === "total_cost_rappen"] as const) };
  }),
  indexes: [...(VEHICLES_HOUSEHOLD_SCHEMA.indexes ?? []), {
    table: "vehicle_mileage_entries", name: "idx_vehicle_mileage_initial", unique: true,
    definitionIncludes: ["household_id", "vehicle_id", "WHERE is_initial"]
  }]
};

// Existing amounts (including zero) stay untouched: historical blanks cannot be
// distinguished from known free energy. Preserve the existing manual baseline.
export const VEHICLES_INCOMPLETE_ENTRIES_MIGRATION = withSchemaVerification({
  ...defineSqlMigration({
    version: 11,
    name: "allow-independent-mileage-and-unknown-energy-values",
    checksum: "3f9a91bdeb21aa8a6f4857c6e5f20a8672fbf5ee2ceda29f1dcad6e99543aae5",
    statements: [
      "ALTER TABLE vehicle_energy_entries ALTER COLUMN quantity_milliunits DROP NOT NULL",
      "ALTER TABLE vehicle_energy_entries ALTER COLUMN total_cost_rappen DROP NOT NULL",
      "ALTER TABLE vehicle_energy_entries ALTER COLUMN total_cost_rappen DROP DEFAULT",
      "ALTER TABLE vehicle_energy_entries ADD CONSTRAINT vehicle_energy_quantity_valid CHECK (quantity_milliunits IS NULL OR quantity_milliunits > 0)",
      "ALTER TABLE vehicle_energy_entries ADD CONSTRAINT vehicle_energy_cost_valid CHECK (total_cost_rappen IS NULL OR total_cost_rappen >= 0)",
      "ALTER TABLE vehicle_mileage_entries ADD COLUMN is_initial BOOLEAN NOT NULL DEFAULT FALSE",
      `UPDATE vehicle_mileage_entries SET is_initial = TRUE WHERE id IN (
        SELECT DISTINCT ON (household_id, vehicle_id) id FROM vehicle_mileage_entries
        WHERE entry_type = 'odometer' ORDER BY household_id, vehicle_id, occurred_on, id
      )`,
      "ALTER TABLE vehicle_mileage_entries ADD CONSTRAINT vehicle_mileage_initial_valid CHECK (NOT is_initial OR (entry_type = 'odometer' AND odometer_meters IS NOT NULL))",
      "CREATE UNIQUE INDEX idx_vehicle_mileage_initial ON vehicle_mileage_entries(household_id, vehicle_id) WHERE is_initial"
    ]
  }),
  async verify(database, options) {
    if (options.schemaValidation) await verifyVehiclesHouseholdBoundary(database);
  }
}, "vehicles@11", schema);
