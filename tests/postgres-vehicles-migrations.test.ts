import { readFile, rename, rm, stat } from "node:fs/promises";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
const env = vi.hoisted(() => {
  const previous = process.env.MONURA_UPLOAD_ROOT, root = `/tmp/monura-vehicles-migration-${process.pid}-${Date.now()}`;
  process.env.MONURA_UPLOAD_ROOT = root; return { root, previous };
});
import { ensureDatabase, resetModuleDatabaseReadinessForTesting, type DatabasePool } from "@/lib/server/db";
import { VEHICLES_MIGRATIONS, VEHICLES_OWNED_TABLES } from "@/lib/server/modules/vehicles/migrations";
import { planModuleDataPurge, purgeModuleData } from "@/lib/server/module-data";
import * as v from "@/lib/server/modules/vehicles/service";
import { postgresPantryPlanningFixture } from "./helpers/postgres-pantry-planning-fixture";
import { seedVehicle } from "./helpers/vehicles-household-seed";

(process.env.MONURA_TEST_DATABASE_URL ? describe.sequential : describe.skip)("Vehicles v10 migration, legacy files and lifecycle", () => {
  let f: Awaited<ReturnType<typeof postgresPantryPlanningFixture>>;
  beforeAll(async () => { f = await postgresPantryPlanningFixture(["vehicles", "pantry", "planning"]); });
  beforeEach(async () => { await f.reset(); await rm(env.root, { recursive: true, force: true }); });
  afterAll(async () => { await f?.close(); await rm(env.root, { recursive: true, force: true }); if (env.previous === undefined) delete process.env.MONURA_UPLOAD_ROOT; else process.env.MONURA_UPLOAD_ROOT = env.previous; });
  async function snapshot() {
    const result: Record<string, Record<string, unknown>[]> = {};
    for (const table of VEHICLES_OWNED_TABLES) result[table] = (await f.pool.query(`SELECT * FROM ${table}`)).rows;
    return result;
  }
  async function legacy() {
    const seeded = await f.run(f.a, "vehicles", c => seedVehicle(c, "Legacy private"));
    const rows = await snapshot();
    const storageName = rows.vehicle_documents[0].storage_name as string;
    const flatFile = path.join(env.root, "vehicles", storageName);
    await rename(path.join(env.root, "vehicles", f.a, storageName), flatFile);
    for (const records of Object.values(rows)) for (const row of records) { delete row.household_id; delete row.storage_layout; delete row.is_initial; }
    await f.pool.query(`DROP TABLE ${VEHICLES_OWNED_TABLES.join(", ")}`);
    await f.pool.query("DELETE FROM monura_module_migrations WHERE module_id='vehicles'");
    for (const m of VEHICLES_MIGRATIONS.slice(0, 9)) {
      await m.up(f.pool as unknown as DatabasePool);
      await f.pool.query("INSERT INTO monura_module_migrations (module_id,version,name,checksum,duration_ms) VALUES ('vehicles',$1,$2,$3,0)", [m.version,m.name,m.checksum]);
    }
    for (const table of ["vehicles", "vehicle_documents", "vehicle_energy_entries", "vehicle_mileage_entries", "vehicle_technical_profiles", "vehicle_technical_attributes", "vehicle_events", "vehicle_event_items", "vehicle_service_schedules", "vehicle_event_documents", "vehicle_tire_sets", "vehicle_tire_mounts", "vehicle_leases", "vehicle_vignettes", "vehicle_ocr_drafts", "vehicle_ocr_draft_items"]) {
      for (const row of rows[table]) {
        const keys = Object.keys(row);
        await f.pool.query(`INSERT INTO ${table} (${keys.join(",")}) VALUES (${keys.map((_,i) => `$${i+1}`).join(",")})`, Object.values(row));
      }
    }
    resetModuleDatabaseReadinessForTesting("vehicles");
    return { rows, flatFile, seeded, bytes: await readFile(flatFile) };
  }
  it("installs fresh with sixteen empty owner tables and no inferred legacy household", async () => {
    expect((await f.pool.query("SELECT * FROM monura_legacy_household")).rows).toEqual([]);
    for (const rows of Object.values(await snapshot())) expect(rows).toEqual([]);
    expect((await f.pool.query("SELECT version FROM monura_module_migrations WHERE module_id='vehicles' ORDER BY version")).rows.map(r=>r.version)).toEqual([1,2,3,4,5,6,7,8,9,10,11]);
  });
  it("rolls back unconfirmed ownership, then preserves all sixteen tables, keys, links and original file bytes", async () => {
    const before = await legacy();
    await expect(ensureDatabase(["vehicles"])).rejects.toThrow(/monura_legacy_household/);
    expect(await snapshot()).toEqual(before.rows);
    expect((await f.pool.query("SELECT column_name FROM information_schema.columns WHERE table_schema=current_schema() AND table_name='vehicle_documents' AND column_name='household_id'")).rows).toEqual([]);
    expect(await readFile(before.flatFile)).toEqual(before.bytes);
    await f.pool.query("INSERT INTO monura_legacy_household (singleton_id,household_id) VALUES (1,$1)", [f.a]);
    resetModuleDatabaseReadinessForTesting("vehicles"); await ensureDatabase(["vehicles"]); await f.grant();
    const after = await snapshot();
    for (const table of VEHICLES_OWNED_TABLES) expect(after[table],table).toEqual(before.rows[table].map(row=>({ ...row, household_id:f.a, ...(table==='vehicle_documents'?{ storage_layout:'legacy' }:{}), ...(table==='vehicle_mileage_entries'?{ is_initial: row.entry_type === 'odometer' }:{}) })));
    const document = await f.run(f.a, "vehicles", c=>v.getVehicleDocumentFile(c,before.seeded.vehicle.id,before.seeded.documentId));
    expect(document!.bytes).toEqual(before.bytes);
    expect(await f.run(f.b,"vehicles",c=>v.getVehicleDocumentFile(c,before.seeded.vehicle.id,before.seeded.documentId))).toBeNull();
    resetModuleDatabaseReadinessForTesting("vehicles"); await ensureDatabase(["vehicles"]);
    expect(await snapshot()).toEqual(after); expect(await readFile(before.flatFile)).toEqual(before.bytes);
    await f.run(f.a,"vehicles",c=>v.deleteVehicle(c,before.seeded.vehicle.id));
    await expect(stat(before.flatFile)).rejects.toMatchObject({ code:"ENOENT" });
  });
  it("leaves disabled legacy Vehicles untouched and requires confirmation when enabling it", async () => {
    const before = await legacy(); process.env.MONURA_ENABLED_MODULES="pantry,planning";
    await ensureDatabase(); expect(await snapshot()).toEqual(before.rows); expect(await readFile(before.flatFile)).toEqual(before.bytes);
    process.env.MONURA_ENABLED_MODULES="vehicles,pantry,planning";
    await expect(ensureDatabase(["vehicles"])).rejects.toThrow(/monura_legacy_household/);
    expect(await snapshot()).toEqual(before.rows);
  });
  it.each(["ALTER TABLE vehicle_documents NO FORCE ROW LEVEL SECURITY", "ALTER TABLE vehicle_ocr_drafts DROP CONSTRAINT vehicle_ocr_drafts_document_id_household_fkey"])("detects unsafe current schema on restart: %s",async sql=>{
    await f.pool.query(sql); resetModuleDatabaseReadinessForTesting("vehicles"); await expect(ensureDatabase(["vehicles"])).rejects.toThrow(/unsafe household/);
  });
  it("purges only a disabled owner, blocks outside dependencies and reinstalls empty",async()=>{
    process.env.MONURA_ENABLED_MODULES="pantry,planning";
    await f.pool.query("CREATE TABLE outside_reference (vehicle_id INTEGER REFERENCES vehicles(id))");
    const blocked=await planModuleDataPurge("vehicles"); await expect(purgeModuleData("vehicles",blocked.planHash)).rejects.toMatchObject({code:"2BP01"});
    await f.pool.query("DROP TABLE outside_reference"); const plan=await planModuleDataPurge("vehicles"); await purgeModuleData("vehicles",plan.planHash);
    await f.pool.query("SELECT * FROM items"); await f.pool.query("SELECT * FROM shopping_lists"); expect((await f.pool.query("SELECT COUNT(*)::int AS total FROM monura_households")).rows[0].total).toBe(3);
    process.env.MONURA_ENABLED_MODULES="vehicles,pantry,planning"; await ensureDatabase(["vehicles"]);
    for(const rows of Object.values(await snapshot())) expect(rows).toEqual([]);
  });
});
