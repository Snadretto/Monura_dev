import { MODULE_IDS, type ModuleId } from "@/lib/modules";
import { createHash, randomUUID } from "node:crypto";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { Pool } from "pg";
import { ensureCoreDatabase, ensureModuleDatabase, ensureDatabase, setDatabasePoolForTesting, type DatabasePool } from "@/lib/server/db";
import { withHouseholdTransaction, type HouseholdContext, type HouseholdTransactionOptions } from "@/lib/server/households/context";
import { planRecipesHandover, applyRecipesHandover } from "@/lib/server/core/operator-recipes-handover";
import { KEYCLOAK_REALM, KEYCLOAK_URL } from "@/lib/server/config";

// Real owning migration, Core authorization, restricted role/RLS and production
// catalog. Handover and fresh runtime are explicit independent fixture inputs.
export async function postgresRecipesFixture(selected: ModuleId[] = ["recipes"], initialization: "handover" | "runtime" = "handover") {
  const enabled = MODULE_IDS.filter(id => selected.includes(id));
  const url = process.env.MONURA_TEST_DATABASE_URL;
  if (!url) throw new Error("An explicit disposable database is required.");
  const suffix = randomUUID().replaceAll("-", ""), schema = `monura_recipes_api_${suffix}`, role = `monura_recipes_api_role_${suffix}`;
  const admin = new Pool({ connectionString: url, ssl: false, max: 2 });
  const pool = new Pool({ connectionString: url, ssl: false, max: 8, application_name: schema, options: `-c search_path=${schema} -c jit=off` });
  const a = randomUUID(), b = randomUUID(), c = randomUUID();
  const identities = Object.fromEntries(["a-only", "b-only", "both", "planning-only", "admin"].map(subject => [subject, randomUUID()]));
  const issuer = `${KEYCLOAK_URL}/realms/${KEYCLOAK_REALM}`;
  const saved = { role: process.env.MONURA_HOUSEHOLD_DB_ROLE, modules: process.env.MONURA_ENABLED_MODULES };
  const directory = await mkdtemp("/tmp/monura-recipes-api-");
  async function reset() {
    setDatabasePoolForTesting(null);
    await admin.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`); await admin.query(`CREATE SCHEMA ${schema}`);
    process.env.MONURA_HOUSEHOLD_DB_ROLE = role; process.env.MONURA_ENABLED_MODULES = enabled.join(",");
    setDatabasePoolForTesting(pool as unknown as DatabasePool, { advisoryLocks: true, schemaValidation: true });
    await ensureCoreDatabase();
    await pool.query("INSERT INTO monura_households (id,name) VALUES ($1,'A'),($2,'B'),($3,'Planning only')", [a,b,c]);
    for (const [subject,id] of Object.entries(identities)) await pool.query("INSERT INTO monura_identities (id,issuer,subject,is_instance_admin) VALUES ($1,$2,$3,$4)", [id,issuer,subject,subject === "admin"]);
    for (const [subject,households] of [["a-only",[a]],["b-only",[b]],["both",[a,b]],["planning-only",[c]]] as const) {
      for (const household of households) await pool.query("INSERT INTO monura_household_memberships (household_id,identity_id) VALUES ($1,$2)", [household,identities[subject]]);
    }
    for (const household of [a,b]) for (const moduleId of enabled) await pool.query("INSERT INTO monura_household_modules (household_id,module_id) VALUES ($1,$2)", [household,moduleId]);
    await pool.query("INSERT INTO monura_household_modules (household_id,module_id) VALUES ($1,'planning')", [c]);
    if (initialization === "runtime") {
      await ensureDatabase(enabled);
      await grant();
      return;
    }
    const backup = path.join(directory,"backup"); await mkdir(backup,{recursive:true});
    // Synthetic archive headers for fixture preparation only. Real archive and
    // matching-program restore is independently covered by #89's full suite.
    const files = { "monura.dump":"PGDMPsynthetic", "keycloak.dump":"PGDMPsynthetic", "monura-uploads.tar.gz":"synthetic", "deployment-info.txt":"synthetic",
      "backup-manifest.env":`MONURA_BACKUP_FORMAT_VERSION=2\nMONURA_BACKUP_GIT_REVISION=${"a".repeat(40)}\nMONURA_ENABLED_MODULES=${enabled.join(",")}\n` };
    for (const [name,bytes] of Object.entries(files)) await writeFile(path.join(backup,name),bytes);
    await writeFile(path.join(backup,"SHA256SUMS"), Object.entries(files).map(([name,bytes])=>`${createHash("sha256").update(bytes).digest("hex")}  ${name}\n`).join(""));
    await writeFile(path.join(backup,"COMPLETE"),"");
    const configuration = path.join(directory,"private.env"); await writeFile(configuration,`MONURA_ENABLED_MODULES=${enabled.join(",")}\n`,{mode:0o600});
    if (enabled.includes("pantry")) await ensureModuleDatabase("pantry",["pantry"]);
    const request = { initialize: enabled.filter((id): id is "recipes" | "planning" => id === "recipes" || id === "planning"), householdModuleChanges: [], reason: "Synthetic explicit Recipes-only API fixture" };
    const plan = await planRecipesHandover(request);
    await applyRecipesHandover(request,plan.planHash,{directory:backup,configurationFile:configuration},true);
  }
  async function run<T>(householdId: string, moduleId: ModuleId, work: (context: HouseholdContext)=>Promise<T>, subject = "both", options: HouseholdTransactionOptions = {}) {
    const revision = `synthetic-${householdId}`;
    return withHouseholdTransaction({identity:{issuer,subject},householdId,revision},moduleId,revision,work,options);
  }
  async function close() {
    setDatabasePoolForTesting(null); await pool.end(); await admin.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`); await admin.query(`DROP ROLE IF EXISTS ${role}`); await admin.end();
    await rm(directory,{recursive:true,force:true});
    for (const [key,value] of [["MONURA_HOUSEHOLD_DB_ROLE",saved.role],["MONURA_ENABLED_MODULES",saved.modules]]) {
      if (value === undefined) delete process.env[key!]; else process.env[key!] = value;
    }
  }
  async function grant() { await (await import("@/lib/server/households/database-role")).provisionHouseholdDatabaseRole(); }
  return { admin,pool,schema,role,a,b,c,identities,issuer,reset,run,close,grant };
}
