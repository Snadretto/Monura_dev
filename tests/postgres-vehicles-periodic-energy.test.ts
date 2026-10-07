import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { ensureDatabase, type DatabasePool, setDatabasePoolForTesting } from "@/lib/server/db";
import { VEHICLES_MIGRATIONS } from "@/lib/server/modules/vehicles/migrations";
import { createVehicle, createVehicleEnergyEntry, getVehicleEnergy, updateVehicleEnergyEntry } from "@/lib/server/modules/vehicles/service";

const postgresUrl = process.env.MONURA_TEST_DATABASE_URL;
const originalEnabled = process.env.MONURA_ENABLED_MODULES;
const PERIOD = { entry_kind: "periodic", period_start: "2024-01-01", period_end: "2024-06-30", quantity: 600, total_cost: 150 };
const CHARGE = { occurred_on: "2024-01-31", odometer_km: 1100, energy_type: "electric", quantity: 10, unit: "kwh", total_cost: 5, is_full: true };

(postgresUrl ? describe.sequential : describe.skip)("PostgreSQL periodic electricity (#45)", () => {
  // No tests touch public/application tables. Even cleanup targets only this unique schema.
  const schema = `monura_test_${process.pid}_${randomUUID().replaceAll("-", "")}`;
  let admin: Pool;
  let pool: Pool;
  function bindPool() {
    setDatabasePoolForTesting(pool as unknown as DatabasePool, { advisoryLocks: true, schemaValidation: true });
  }
  beforeAll(async () => {
    admin = new Pool({ connectionString: postgresUrl, ssl: false });
    await admin.query(`CREATE SCHEMA ${schema}`);
    pool = new Pool({ connectionString: postgresUrl, ssl: false, max: 8, options: `-c search_path=${schema}`, application_name: schema });
    expect((await pool.query("SELECT current_schema()")).rows[0].current_schema).toBe(schema);
    process.env.MONURA_ENABLED_MODULES = "vehicles";
  });
  afterAll(async () => {
    setDatabasePoolForTesting(null);
    if (originalEnabled === undefined) delete process.env.MONURA_ENABLED_MODULES;
    else process.env.MONURA_ENABLED_MODULES = originalEnabled;
    await pool?.end();
    await admin?.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
    await admin?.end();
  });

  it("adopts v8 data, validates v9 constraints, and survives a full migration-cache restart", async () => {
    const database = pool as unknown as DatabasePool;
    for (const migration of VEHICLES_MIGRATIONS.slice(0, 8)) await migration.up(database);
    await pool.query("INSERT INTO vehicles (name,vehicle_type,energy_type,created_at,updated_at) VALUES ('Legacy','car','plug_in_hybrid','now','now')");
    await pool.query(`INSERT INTO vehicle_energy_entries
      (vehicle_id,occurred_on,odometer_meters,energy_type,quantity_milliunits,unit,total_cost_rappen,is_full,created_at,updated_at)
      VALUES (1,'2024-01-31',1100000,'electric',12345,'kwh',550,TRUE,'now','now')`);
    const before = (await pool.query("SELECT * FROM vehicle_energy_entries")).rows;
    bindPool();
    await ensureDatabase(["vehicles"]);
    expect((await pool.query("SELECT * FROM vehicle_energy_entries")).rows).toEqual(before.map(row => ({ ...row, period_start: null, period_end: null })));
    const ledger = (await pool.query("SELECT version,checksum FROM monura_module_migrations WHERE module_id='vehicles' ORDER BY version")).rows;
    expect(ledger.map(row => row.version)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
    setDatabasePoolForTesting(null);
    bindPool();
    await ensureDatabase(["vehicles"]);
    expect((await pool.query("SELECT version,checksum FROM monura_module_migrations WHERE module_id='vehicles' ORDER BY version")).rows).toEqual(ledger);
    // Enforce the paired, electricity-only, no-odometer shape even outside the service.
    await expect(pool.query("UPDATE vehicle_energy_entries SET period_start='2024-01-01' WHERE id=1")).rejects.toThrow("vehicle_energy_period_valid");
    await expect(pool.query("UPDATE vehicle_energy_entries SET period_start='2024-01-01', period_end='2024-01-31' WHERE id=1")).rejects.toThrow("vehicle_energy_period_valid");
  });

  async function vehicle() {
    return createVehicle({ name: "Concurrency fixture", vehicle_type: "car", energy_type: "plug_in_hybrid", acquisition_date: "2024-01-01", acquisition_odometer_km: 1000 });
  }
  async function competingWrites(id: number, writes: Array<() => Promise<unknown>>) {
    const blocker = await pool.connect();
    let outcomes: Promise<PromiseSettledResult<unknown>[]> | undefined;
    try {
      await blocker.query("BEGIN");
      await blocker.query("SELECT id FROM vehicles WHERE id=$1 FOR UPDATE", [id]);
      outcomes = Promise.allSettled(writes.map(write => write()));
      // Both service transactions must actually wait for the same vehicle lock.
      await vi.waitFor(async () => {
        const waiting = await pool.query("SELECT count(*)::integer AS count FROM pg_stat_activity WHERE application_name=$1 AND wait_event_type='Lock'", [schema]);
        expect(waiting.rows[0].count).toBe(2);
      }, { timeout: 5000, interval: 20 });
    } finally {
      await blocker.query("ROLLBACK");
      blocker.release();
    }
    const results = await outcomes!;
    expect(results.filter(result => result.status === "fulfilled")).toHaveLength(1);
    const rejected = results.find(result => result.status === "rejected") as PromiseRejectedResult;
    expect(rejected.reason.message).toContain("overlaps");
  }

  it.each(["period", "individual charge"])("serializes a period racing with another %s", async (other) => {
    const v = await vehicle();
    await competingWrites(v.id, [
      () => createVehicleEnergyEntry(v.id, PERIOD),
      () => createVehicleEnergyEntry(v.id, other === "period" ? PERIOD : CHARGE)
    ]);
    expect((await getVehicleEnergy(v.id))?.entries).toHaveLength(1);
  });

  it("serializes two corrections that would create an overlap and rolls back the rejected edit", async () => {
    const v = await vehicle();
    const first = (await createVehicleEnergyEntry(v.id, { ...PERIOD, period_end: "2024-01-31" }))!.entries[0];
    const second = (await createVehicleEnergyEntry(v.id, { ...PERIOD, period_start: "2024-03-01", period_end: "2024-03-31" }))!.entries[0];
    await competingWrites(v.id, [
      () => updateVehicleEnergyEntry(v.id, first.id, { period_end: "2024-02-29", total_cost: 200 }),
      () => updateVehicleEnergyEntry(v.id, second.id, { period_start: "2024-02-01", total_cost: 200 })
    ]);
    expect((await getVehicleEnergy(v.id))?.totalCostRappen).toBe(35000);
  });
});
