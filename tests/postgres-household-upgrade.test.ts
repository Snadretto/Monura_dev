import { createHash, randomBytes, randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";
import { mkdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { Pool } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
const files = vi.hoisted(() => {
  const previous = process.env.MONURA_UPLOAD_ROOT;
  const root = `/tmp/monura-upgrade-${process.pid}-${Date.now()}`;
  process.env.MONURA_UPLOAD_ROOT = root;
  return { previous, root };
});
import { MODULE_IDS, type ModuleId } from "@/lib/modules";
import { KEYCLOAK_REALM, KEYCLOAK_URL } from "@/lib/server/config";
import { ensureCoreDatabase, ensureDatabase, resetModuleDatabaseReadinessForTesting, setDatabasePoolForTesting, type DatabasePool } from "@/lib/server/db";
import { applyHouseholdUpgrade, planHouseholdUpgrade, type HouseholdUpgradeRequest } from "@/lib/server/core/operator-household-upgrade";
import { createHousehold, getHouseholdAdministration } from "@/lib/server/core/household-administration";
import { setHouseholdModules } from "@/lib/server/core/administration";
import { provisionHouseholdDatabaseRole, verifyHouseholdDatabaseRole } from "@/lib/server/households/database-role";
import { assertLegacyOwnershipConfirmed } from "@/lib/server/households/legacy-ownership";
import { withHouseholdTransaction, type HouseholdContext } from "@/lib/server/households/context";
import { getModuleOwnedTables, planModuleDataPurge, purgeModuleData } from "@/lib/server/module-data";
import { PANTRY_MIGRATIONS } from "@/lib/server/modules/pantry/migrations";
import { PLANNING_MIGRATIONS } from "@/lib/server/modules/planning/migrations";
import { BUDGET_MIGRATIONS } from "@/lib/server/modules/budget/migrations";
import { VEHICLES_MIGRATIONS } from "@/lib/server/modules/vehicles/migrations";
import { fetchItems, readPantryStock } from "@/lib/server/modules/pantry/service";
import * as planning from "@/lib/server/modules/planning/service";
import { getVehicleDocumentFile } from "@/lib/server/modules/vehicles/service";

// These two cases migrate/reverify all modules repeatedly; archive restore also
// invokes real pg_dump/pg_restore. Keep their CI budget local, not the global 30 s limit.
const COMPLETE_UPGRADE_TIMEOUT = 60_000;

(process.env.MONURA_TEST_DATABASE_URL ? describe.sequential : describe.skip)("PostgreSQL first-household operator upgrade and lifecycle", () => {
  const suffix = randomUUID().replaceAll("-", "");
  const schema = `monura_upgrade_${suffix}`, role = `monura_upgrade_role_${suffix}`;
  const issuer = `${KEYCLOAK_URL}/realms/${KEYCLOAK_REALM}`;
  const a = randomUUID(), adminIdentity = { issuer, subject: "synthetic-operator" };
  const request: HouseholdUpgradeRequest = { householdId: a, householdName: "Confirmed legacy A", issuer,
    adminSubject: adminIdentity.subject, memberSubjects: ["synthetic-member"], reason: "Synthetic reviewed legacy ownership" };
  const documentBytes = Buffer.from("%PDF-1.7\nprivate legacy fixture");
  const documentName = `${randomBytes(24).toString("hex")}.pdf`, documentPath = path.join(files.root, "vehicles", documentName);
  let admin: Pool, pool: Pool;
  const saved = { role: process.env.MONURA_HOUSEHOLD_DB_ROLE, modules: process.env.MONURA_ENABLED_MODULES };
  beforeAll(() => {
    admin = new Pool({ connectionString: process.env.MONURA_TEST_DATABASE_URL, ssl: false, max: 2 });
    pool = new Pool({ connectionString: process.env.MONURA_TEST_DATABASE_URL, ssl: false, max: 8, options: `-c search_path=${schema} -c jit=off` });
  });
  beforeEach(async () => {
    setDatabasePoolForTesting(null);
    await admin.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
    await admin.query(`DROP ROLE IF EXISTS ${role}`);
    await admin.query(`DROP ROLE IF EXISTS ${role}_parent`);
    await admin.query(`CREATE SCHEMA ${schema}`);
    process.env.MONURA_HOUSEHOLD_DB_ROLE = role;
    process.env.MONURA_ENABLED_MODULES = "pantry,planning";
    setDatabasePoolForTesting(pool as unknown as DatabasePool, { advisoryLocks: true, schemaValidation: true });
    await rm(files.root, { recursive: true, force: true });
    await ensureCoreDatabase();
  });
  afterAll(async () => {
    setDatabasePoolForTesting(null); await pool?.end();
    await admin?.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
    await admin?.query(`DROP ROLE IF EXISTS ${role}`);
    await admin?.query(`DROP ROLE IF EXISTS ${role}_parent`); await admin?.end();
    for (const [key, value] of [["MONURA_HOUSEHOLD_DB_ROLE", saved.role], ["MONURA_ENABLED_MODULES", saved.modules], ["MONURA_UPLOAD_ROOT", files.previous]]) {
      if (value === undefined) delete process.env[key!]; else process.env[key!] = value;
    }
    await rm(files.root, { recursive: true, force: true });
  });
  async function legacy() {
    for (const [moduleId, migrations] of [["pantry", PANTRY_MIGRATIONS.slice(0, 2)], ["planning", PLANNING_MIGRATIONS.slice(0, 1)],
      ["budget", BUDGET_MIGRATIONS.slice(0, 4)], ["vehicles", VEHICLES_MIGRATIONS.slice(0, 9)]] as const) {
      for (const m of migrations) {
        await m.up(pool as unknown as DatabasePool);
        await pool.query("INSERT INTO monura_module_migrations (module_id,version,name,checksum,duration_ms) VALUES ($1,$2,$3,$4,0)", [moduleId,m.version,m.name,m.checksum]);
      }
    }
    await pool.query(`INSERT INTO pantry_standard_items (id,name,category,unit,created_at,updated_at) VALUES (21,'Rice','Pantry','kg','before','before');
      INSERT INTO items (id,name,category,storage_zone,quantity,unit,minimum_quantity,standard_item_id,created_at,updated_at) VALUES (31,'Rice','Pantry','Kitchen',1.234,'kg',2,21,'before','before');
      INSERT INTO shopping_lists (id,name,notes,created_at,updated_at) VALUES (41,'Legacy list','Keep','before','before');
      INSERT INTO shopping_list_items (id,shopping_list_id,name,created_at,updated_at) VALUES (51,41,'Rice','before','before');
      INSERT INTO budget_accounts (id,name,initial_rappen,created_at,updated_at) VALUES (10,'Legacy reserve',54321,'before','before');
      INSERT INTO vehicles (id,name,vehicle_type,created_at,updated_at) VALUES (10,'Legacy car','car','before','before')`);
    await pool.query(`INSERT INTO vehicle_documents (id,vehicle_id,document_type,title,file_name,storage_name,mime_type,size_bytes,sha256,created_at,updated_at)
      VALUES (11,10,'invoice','Legacy invoice','invoice.pdf',$1,'application/pdf',$2,$3,'before','before')`,
    [documentName, documentBytes.length, createHash("sha256").update(documentBytes).digest("hex")]);
    await mkdir(path.dirname(documentPath), { recursive: true }); await writeFile(documentPath, documentBytes);
  }
  async function confirm() {
    const plan = await planHouseholdUpgrade(request);
    await applyHouseholdUpgrade(request, plan.planHash);
    return plan;
  }
  async function verify() { await assertLegacyOwnershipConfirmed(); await ensureDatabase(); await provisionHouseholdDatabaseRole(); await verifyHouseholdDatabaseRole(); }
  async function run<T>(householdId: string, moduleId: ModuleId, work: (context: HouseholdContext) => Promise<T>, subject = "synthetic-member") {
    const revision = `synthetic-${householdId}`;
    return withHouseholdTransaction({ identity: { issuer, subject }, householdId, revision }, moduleId, revision, work);
  }
  async function secondHousehold(moduleIds: ModuleId[] = ["pantry"]) {
    const b = await createHousehold(adminIdentity, { name: "New empty B", moduleIds, reason: "Synthetic explicit selection" });
    await pool.query(`INSERT INTO monura_household_memberships (household_id,identity_id)
      SELECT $1,id FROM monura_identities WHERE issuer=$2 AND subject='synthetic-member'`, [b.id,issuer]);
    return b.id;
  }
  async function assign(householdId: string, moduleIds: ModuleId[]) {
    const current = await getHouseholdAdministration(adminIdentity, householdId);
    await setHouseholdModules(adminIdentity, { householdId, moduleIds, revision: current.revision, reason: "Synthetic lifecycle selection" });
  }

  it("provisions a fresh installation without implicit household access and never copies later global additions", async () => {
    process.env.MONURA_ENABLED_MODULES="planning";
    await verify();
    for(const table of ["monura_households","monura_household_memberships","monura_household_modules","monura_legacy_household"])
      expect((await pool.query(`SELECT * FROM ${table}`)).rows).toEqual([]);
    await confirm();
    process.env.MONURA_ENABLED_MODULES="pantry,planning";
    await verify(); await confirm();
    expect((await pool.query("SELECT module_id FROM monura_household_modules WHERE household_id=$1",[a])).rows).toEqual([{module_id:"planning"}]);
    const b=await secondHousehold([]);
    expect((await getHouseholdAdministration(adminIdentity,b)).moduleIds).toEqual([]);
    await expect(run(b,"planning",async()=>{})).rejects.toThrow();
  });

  it("confirms only explicit members/admin, retains disabled legacy modules, and restarts without losing IDs or adding grants", async () => {
    await legacy(); const plan = await confirm();
    expect(plan.initialModuleIds).toEqual(["pantry","planning"]);
    await verify();
    expect(await run(a,"pantry",fetchItems)).toMatchObject([{ id:31,standardItemId:21,quantity:1.234 }]);
    expect((await pool.query("SELECT household_id FROM shopping_list_items WHERE id=51 AND shopping_list_id=41")).rows).toEqual([{ household_id:a }]);
    expect((await pool.query("SELECT column_name FROM information_schema.columns WHERE table_schema=$1 AND table_name IN ('budget_accounts','vehicle_documents') AND column_name='household_id'",[schema])).rows).toEqual([]);
    expect((await pool.query("SELECT i.subject FROM monura_household_memberships m JOIN monura_identities i ON i.id=m.identity_id")).rows).toEqual([{ subject:"synthetic-member" }]);
    await expect(run(a,"pantry",fetchItems,adminIdentity.subject)).rejects.toThrow();
    const b = await secondHousehold(); expect(await run(b,"pantry",fetchItems)).toEqual([]);
    process.env.MONURA_ENABLED_MODULES = MODULE_IDS.filter(id=>id !== "recipes").join(","); await verify();
    // Enabling globally creates no household assignment. Legacy files retain A's anchor.
    await expect(run(a,"vehicles",c=>getVehicleDocumentFile(c,10,11))).rejects.toThrow();
    await assign(a,MODULE_IDS.filter(id=>id !== "recipes")); await assign(b,["pantry","vehicles"]);
    expect((await run(a,"vehicles",c=>getVehicleDocumentFile(c,10,11)))!.bytes).toEqual(documentBytes);
    expect(await run(b,"vehicles",c=>getVehicleDocumentFile(c,10,11))).toBeNull();
    expect((await pool.query("SELECT household_id,initial_rappen FROM budget_accounts WHERE id=10")).rows).toEqual([{ household_id:a,initial_rappen:54321 }]);
    const before = (await pool.query("SELECT * FROM monura_household_modules ORDER BY household_id,module_id")).rows;
    resetModuleDatabaseReadinessForTesting(); await verify(); await confirm();
    expect((await pool.query("SELECT * FROM monura_household_modules ORDER BY household_id,module_id")).rows).toEqual(before);
    expect(await readFile(documentPath)).toEqual(documentBytes);
    await pool.query("UPDATE monura_household_memberships SET is_active=FALSE WHERE household_id=$1",[a]);
    await confirm(); await expect(run(a,"pantry",fetchItems)).rejects.toThrow();
    expect((await pool.query("SELECT COUNT(*)::int AS n FROM monura_household_audit WHERE action='operator.household-upgrade.confirmed'")).rows[0].n).toBe(1);
    await expect(planHouseholdUpgrade({ ...request, householdId:b })).rejects.toThrow(/confirmed legacy owner/);
  }, COMPLETE_UPGRADE_TIMEOUT);
  it("rolls back all first-household metadata if auditing fails",async()=>{
    await legacy(); const plan = await planHouseholdUpgrade(request);
    await pool.query(`CREATE FUNCTION fail_upgrade_audit() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'synthetic audit failure'; END; $$;
      CREATE TRIGGER reject_upgrade_audit BEFORE INSERT ON monura_household_audit FOR EACH ROW EXECUTE FUNCTION fail_upgrade_audit()`);
    await expect(applyHouseholdUpgrade(request,plan.planHash)).rejects.toThrow("synthetic audit failure");
    for(const table of ["monura_households","monura_identities","monura_household_memberships","monura_household_modules","monura_legacy_household"]) expect((await pool.query(`SELECT * FROM ${table}`)).rows,table).toEqual([]);
    expect(await readFile(documentPath)).toEqual(documentBytes);
  });
  it("blocks startup for disabled-only legacy data or files until their durable owner is confirmed",async()=>{
    await legacy();
    await pool.query("TRUNCATE items, pantry_standard_items, zones, shopping_list_items, shopping_lists");
    await expect(verify()).rejects.toThrow(/including disabled modules/);
    expect((await pool.query("SELECT version FROM monura_module_migrations WHERE module_id='pantry' ORDER BY version")).rows).toEqual([{version:1},{version:2}]);
    // Files alone also require confirmation, without initializing the disabled owner.
    await pool.query(`DROP TABLE ${getModuleOwnedTables("budget").join(",")}`);
    // A partially prepared nullable owner column cannot count as completed ownership.
    for(const table of getModuleOwnedTables("vehicles")) await pool.query(`ALTER TABLE ${table} ADD COLUMN household_id UUID`);
    await expect(verify()).rejects.toThrow(/including disabled modules/);
    await pool.query(`DROP TABLE ${getModuleOwnedTables("vehicles").join(",")}`);
    await pool.query("DELETE FROM monura_module_migrations WHERE module_id IN ('budget','vehicles')");
    await expect(verify()).rejects.toThrow(/legacy files/);
    await confirm(); await verify();
    expect(await readFile(documentPath)).toEqual(documentBytes);
    expect((await pool.query("SELECT tablename FROM pg_tables WHERE schemaname=$1 AND tablename='vehicles'",[schema])).rows).toEqual([]);
  });
  it("resumes a failed module backfill using the same anchor without replaying access grants",async()=>{
    await legacy(); await confirm();
    await pool.query(`CREATE FUNCTION fail_upgrade_migration() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'synthetic migration failure'; END; $$;
      CREATE TRIGGER reject_upgrade_migration BEFORE INSERT ON monura_module_migrations FOR EACH ROW WHEN (NEW.module_id='planning' AND NEW.version=2) EXECUTE FUNCTION fail_upgrade_migration()`);
    await expect(verify()).rejects.toThrow("synthetic migration failure");
    expect((await pool.query("SELECT household_id FROM items WHERE id=31")).rows).toEqual([{ household_id:a }]);
    expect((await pool.query("SELECT version FROM monura_module_migrations WHERE module_id='planning'")).rows).toEqual([{ version:1 }]);
    await pool.query("DROP TRIGGER reject_upgrade_migration ON monura_module_migrations");
    await confirm(); await verify(); expect((await pool.query("SELECT household_id FROM shopping_lists WHERE id=41")).rows).toEqual([{ household_id:a }]);
    expect(await readFile(documentPath)).toEqual(documentBytes);
  });
  it("rejects changed file contents and failed file inventory before confirmation, then resumes explicitly",async()=>{
    await legacy(); const plan = await planHouseholdUpgrade(request);
    await writeFile(documentPath,Buffer.alloc(documentBytes.length,65));
    await expect(applyHouseholdUpgrade(request,plan.planHash)).rejects.toThrow(/plan changed/);
    await writeFile(documentPath,documentBytes);
    const link=path.join(files.root,"vehicles","unsafe-link"); await symlink(documentPath,link);
    await expect(planHouseholdUpgrade(request)).rejects.toThrow(/Unsupported entry/);
    expect((await pool.query("SELECT * FROM monura_legacy_household")).rows).toEqual([]);
    await rm(link); await confirm(); await verify();
  });
  it("keeps household/global disablement separate and purges exactly one module across all households",async()=>{
    await legacy(); await confirm(); await verify(); const b=await secondHousehold();
    await assign(a,["planning"]); await expect(run(a,"pantry",fetchItems)).rejects.toThrow();
    expect(await run(b,"pantry",fetchItems)).toEqual([]); await assign(a,["pantry","planning"]);
    process.env.MONURA_ENABLED_MODULES="planning"; await expect(run(b,"pantry",fetchItems)).rejects.toThrow();
    const grants=(await pool.query("SELECT * FROM monura_household_modules ORDER BY household_id,module_id")).rows;
    const purge=await planModuleDataPurge("pantry"); expect(purge.scope).toBe("all-households"); await purgeModuleData("pantry",purge.planHash);
    expect((await pool.query("SELECT * FROM monura_household_modules ORDER BY household_id,module_id")).rows).toEqual(grants);
    expect((await pool.query("SELECT id FROM shopping_lists")).rows).toEqual([{ id:41 }]);
    expect(await readFile(documentPath)).toEqual(documentBytes);
    process.env.MONURA_ENABLED_MODULES="pantry,planning"; await verify();
    expect(await run(a,"pantry",fetchItems)).toEqual([]); expect(await run(b,"pantry",fetchItems)).toEqual([]);
    expect((await pool.query("SELECT COUNT(*)::int AS n FROM monura_households")).rows[0].n).toBe(2);
  });
  it.each(["login","inheritance","core-read","schema-create"])("refuses unsafe role state: %s",async unsafe=>{
    await confirm(); await verify();
    if(unsafe==="login") await pool.query(`ALTER ROLE ${role} LOGIN`);
    if(unsafe==="inheritance") {
      await pool.query(`CREATE ROLE ${role}_parent NOLOGIN`);
      await pool.query(`GRANT ${role}_parent TO ${role}`);
    }
    if(unsafe==="core-read") await pool.query(`GRANT SELECT ON monura_identities TO ${role}`);
    if(unsafe==="schema-create") await pool.query(`GRANT CREATE ON SCHEMA ${schema} TO ${role}`);
    await expect(provisionHouseholdDatabaseRole()).rejects.toThrow();
    await expect(verifyHouseholdDatabaseRole()).rejects.toThrow();
    let called=false; await expect(run(a,"pantry",async()=>{called=true;})).rejects.toThrow(); expect(called).toBe(false);
  });
  it("denies a background operation without explicit membership/context before invoking external work",async()=>{
    await confirm(); await verify(); let calls=0;
    await expect(run(randomUUID(),"pantry",async()=>{calls++;})).rejects.toThrow();
    await expect(run(a,"pantry",async()=>{calls++;},"synthetic-unknown-registration")).rejects.toThrow(); expect(calls).toBe(0);
  });

  // The normal DB suites need only a URL. CI and the operator verification also
  // provide their disposable service container to test real pg_dump/pg_restore.
  it.skipIf(!process.env.MONURA_TEST_POSTGRES_TOOLS_CONTAINER)("restores real PostgreSQL archives, stable identities, different grants and legacy document bytes",async()=>{
    await legacy(); await confirm(); process.env.MONURA_ENABLED_MODULES=MODULE_IDS.filter(id=>id !== "recipes").join(","); await verify();
    await assign(a,MODULE_IDS.filter(id=>id !== "recipes")); const b=await secondHousehold(["vehicles"]);
    const ingredient=await run(a,"planning",c=>planning.createPlanningIngredient(c,{name:"Archive rice",unit:"g"}));
    const linkStock=await run(a,"pantry",readPantryStock), standard=linkStock.catalog[0];
    await run(a,"planning",c=>planning.setPlanningPantryLink(c,ingredient.id,{expected_revision:1,standard_item_id:standard.id,reference_id:standard.referenceId},linkStock));
    const recipe=await run(a,"planning",c=>planning.createRecipe(c,{title:"Archived procurement recipe",base_servings:"1",ingredients:[{ingredient_id:ingredient.id,quantity:"2000",unit:"g"}]}));
    await run(a,"planning",c=>planning.createPlannedMeal(c,{recipe_id:recipe.id,scheduled_on:"2026-10-19",target_servings:"1"}));
    const procurement=await run(a,"planning",c=>planning.createProcurementRun(c,{start_on:"2026-10-19",end_on:"2026-11-01",shopping_list_id:41}));
    const prepared=await run(a,"planning",c=>planning.prepareProcurementPreview(c,procurement.id,{expected_revision:1}));
    const stock=await run(a,"pantry",readPantryStock);
    const preview=await run(a,"planning",c=>planning.saveProcurementPreview(c,prepared!.input,stock,prepared!.decisions));
    const confirmPayload={preview_id:preview.id,expected_revision:1,acknowledgements:preview.result.requiredAcknowledgements,expiry_decisions:[],purchase_decisions:[]};
    const pending=await run(a,"planning",c=>planning.prepareProcurementConfirmation(c,procurement.id,confirmPayload));
    const confirmStock=await run(a,"pantry",readPantryStock);
    const receipt=await run(a,"planning",c=>planning.confirmProcurementPreview(c,pending!.input!,confirmStock,pending!.payload));
    const generated=(await pool.query("SELECT * FROM shopping_list_items WHERE source='recipe_run' ORDER BY id")).rows;
    expect(generated).toHaveLength(1);
    const identities=(await pool.query("SELECT * FROM monura_identities ORDER BY id")).rows;
    const grants=(await pool.query("SELECT * FROM monura_household_modules ORDER BY household_id,module_id")).rows;
    const pantryReferences=(await pool.query("SELECT household_id,id,reference_id FROM pantry_standard_items ORDER BY household_id,id")).rows;
    const container=process.env.MONURA_TEST_POSTGRES_TOOLS_CONTAINER!;
    if(!/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$/.test(container)) throw new Error("Invalid disposable tools container.");
    const url=new URL(process.env.MONURA_TEST_DATABASE_URL!);
    function pgTool(command:string,args:string[],input?:Buffer) {
      const result=spawnSync("docker",["exec","-i","--env","PGPASSWORD",container,command,"--host=127.0.0.1",`--username=${decodeURIComponent(url.username)}`,`--dbname=${url.pathname.slice(1)}`,...args],
        { input,env:{...process.env,PGPASSWORD:decodeURIComponent(url.password)},timeout:15000,maxBuffer:32*1024*1024 });
      if(result.error || result.status!==0) throw new Error(`Disposable ${command} failed: ${result.error?.message ?? result.stderr.toString()}`);
      return result.stdout;
    }
    const dump=pgTool("pg_dump",[`--schema=${schema}`,"--format=custom","--no-owner","--no-privileges"]);
    // Keep archive flags separate: no shell interpolation and no owner/ACL restoration.
    expect(dump.length).toBeGreaterThan(0);
    const archive=spawnSync("tar",["-C",files.root,"-czf","-","."],{maxBuffer:32*1024*1024,timeout:15000});
    expect(archive.status).toBe(0);
    setDatabasePoolForTesting(null);
    await admin.query(`DROP SCHEMA ${schema} CASCADE`); await admin.query(`DROP ROLE ${role}`);
    await rm(files.root,{recursive:true,force:true});
    pgTool("pg_restore",["--exit-on-error","--no-owner","--no-privileges"],dump);
    await mkdir(files.root,{recursive:true});
    const extract=spawnSync("tar",["-C",files.root,"-xzf","-"],{input:archive.stdout,timeout:15000});
    expect(extract.status).toBe(0);
    setDatabasePoolForTesting(pool as unknown as DatabasePool,{advisoryLocks:true,schemaValidation:true}); await verify();
    expect((await pool.query("SELECT * FROM monura_identities ORDER BY id")).rows).toEqual(identities);
    expect((await pool.query("SELECT * FROM monura_household_modules ORDER BY household_id,module_id")).rows).toEqual(grants);
    expect((await pool.query("SELECT household_id,id,reference_id FROM pantry_standard_items ORDER BY household_id,id")).rows).toEqual(pantryReferences);
    expect((await pool.query("SELECT * FROM shopping_list_items WHERE source='recipe_run' ORDER BY id")).rows).toEqual(generated);
    expect((await run(a,"planning",c=>planning.prepareProcurementConfirmation(c,procurement.id,confirmPayload)))!.replay).toEqual(receipt);
    await expect(pool.query("UPDATE planning_procurement_previews SET confirmation='{}'::jsonb WHERE id=$1",[preview.id])).rejects.toThrow("immutable");
    expect((await run(a,"vehicles",c=>getVehicleDocumentFile(c,10,11)))!.bytes).toEqual(documentBytes);
    expect(await run(b,"vehicles",c=>getVehicleDocumentFile(c,10,11))).toBeNull();
    await expect(run(b,"pantry",fetchItems)).rejects.toThrow();
    resetModuleDatabaseReadinessForTesting(); await verify(); await confirm();
    expect((await pool.query("SELECT * FROM monura_household_modules ORDER BY household_id,module_id")).rows).toEqual(grants);
  }, COMPLETE_UPGRADE_TIMEOUT);
});
