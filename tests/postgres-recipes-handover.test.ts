import { createHash, randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { Pool } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { build } from "esbuild";
import { ensureCoreDatabase, ensureModuleDatabase, resetModuleDatabaseReadinessForTesting, setDatabasePoolForTesting, type DatabasePool } from "@/lib/server/db";
import { planRecipesHandover, applyRecipesHandover, appendOwnerMigration, lockRecipesMaintenance, recipesInventory, type RecipesHandoverRequest, PLANNING_EXTRACTION_MIGRATIONS } from "@/lib/server/core/operator-recipes-handover";
import { planRecipesLifecycle, applyRecipesLifecycle, type RecipesLifecycleRequest } from "@/lib/server/core/operator-recipes-lifecycle";
import { verifyRecipesBackup } from "@/lib/server/core/recipes-handover-backup";
import { readRecipesHandoverState, verifyRecipesRuntimeRelease } from "@/lib/server/core/recipes-handover-state";
import { LEGACY_RECIPE_TABLES, RECIPES_TABLE_PAIRS, RECIPES_TABLES, RETAINED_PLANNING_TABLES } from "@/lib/server/modules/recipes/ownership";
import { RECIPES_MIGRATIONS } from "@/lib/server/modules/recipes/migrations";
import { PLANNING_RECIPES_HANDOVER_MIGRATION } from "@/lib/server/modules/planning/recipes-handover-migration";
import { provisionHouseholdDatabaseRole } from "@/lib/server/households/database-role";
import { assertHouseholdDatabaseBoundary } from "@/lib/server/households/rls";
import { withHouseholdTransaction, queryHouseholdDatabase } from "@/lib/server/households/context";
import { KEYCLOAK_URL, KEYCLOAK_REALM } from "@/lib/server/config";

import { seedLegacyPlanningSchema } from "./helpers/legacy-planning-schema";

const suite = process.env.MONURA_TEST_DATABASE_URL ? describe.sequential : describe.skip;
suite("PostgreSQL atomic Recipes ownership transfer and independent lifecycle", () => {
  const suffix = randomUUID().replaceAll("-", ""), schema = `monura_recipes_${suffix}`, role = `monura_recipes_role_${suffix}`;
  const a = randomUUID(), b = randomUUID(), c = randomUUID(), identity = randomUUID();
  const issuer = `${KEYCLOAK_URL}/realms/${KEYCLOAK_REALM}`;
  const request: RecipesHandoverRequest = { initialize: ["recipes", "planning"], householdModuleChanges: [{ householdId: a, enableRecipes: true }], reason: "Synthetic explicit owner handover" };
  const saved = { modules: process.env.MONURA_ENABLED_MODULES, role: process.env.MONURA_HOUSEHOLD_DB_ROLE };
  let admin: Pool, pool: Pool, root: string;
  const backup = () => ({ directory: path.join(root, "backup"), configurationFile: path.join(root, "private-configuration.env") });
  const db = () => pool as unknown as DatabasePool;
  const sha = (bytes: Buffer | string) => createHash("sha256").update(bytes).digest("hex");
  async function makeBackup() {
    await mkdir(backup().directory, { recursive: true });
    const files: Record<string, string | Buffer> = {
      "monura.dump": "PGDMPsynthetic-unit-fixture", "keycloak.dump": "PGDMPsynthetic-unit-fixture",
      "monura-uploads.tar.gz": Buffer.from([31, 139, 8, 0]), "deployment-info.txt": "Synthetic isolated deployment",
      "backup-manifest.env": `MONURA_BACKUP_FORMAT_VERSION=2\nMONURA_BACKUP_GIT_REVISION=${"a".repeat(40)}\nMONURA_ENABLED_MODULES=${process.env.MONURA_ENABLED_MODULES}\n`
    };
    for (const [name, bytes] of Object.entries(files)) await writeFile(path.join(backup().directory, name), bytes);
    await writeFile(path.join(backup().directory, "SHA256SUMS"), Object.entries(files).map(([name, bytes]) => `${sha(bytes)}  ${name}\n`).join(""));
    await writeFile(path.join(backup().directory, "COMPLETE"), "");
    await writeFile(backup().configurationFile, `MONURA_ENABLED_MODULES=${process.env.MONURA_ENABLED_MODULES}\nSYNTHETIC_ONLY=fixture\n`, { mode: 0o600 });
  }
  beforeAll(async () => {
    admin = new Pool({ connectionString: process.env.MONURA_TEST_DATABASE_URL, ssl: false, max: 2 });
    pool = new Pool({ connectionString: process.env.MONURA_TEST_DATABASE_URL, ssl: false, max: 8, application_name: schema, options: `-c search_path=${schema} -c jit=off` });
    root = await mkdtemp("/tmp/monura-recipes-handover-");
  });
  beforeEach(async () => {
    setDatabasePoolForTesting(null);
    await admin.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`); await admin.query(`DROP ROLE IF EXISTS ${role}`);
    await admin.query(`CREATE SCHEMA ${schema}`);
    process.env.MONURA_ENABLED_MODULES = "planning"; process.env.MONURA_HOUSEHOLD_DB_ROLE = role;
    setDatabasePoolForTesting(db(), { advisoryLocks: true, schemaValidation: true });
    await ensureCoreDatabase();
    await pool.query("INSERT INTO monura_households (id,name,is_active) VALUES ($1,'A',true),($2,'Disabled B',false),($3,'Unassigned C',true)", [a, b, c]);
    await pool.query("INSERT INTO monura_identities (id,issuer,subject) VALUES ($1,$2,'synthetic-member')", [identity, issuer]);
    await pool.query("INSERT INTO monura_household_memberships (household_id,identity_id) VALUES ($1,$2)", [a, identity]);
    await pool.query("INSERT INTO monura_household_modules (household_id,module_id,is_enabled) VALUES ($1,'planning',true),($2,'planning',false)", [a, b]);
    await rm(root, { recursive: true, force: true }); await makeBackup();
  });
  afterAll(async () => {
    setDatabasePoolForTesting(null); await pool?.end();
    await admin?.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`); await admin?.query(`DROP ROLE IF EXISTS ${role}`); await admin?.end();
    await rm(root, { recursive: true, force: true });
    for (const [key, value] of [["MONURA_ENABLED_MODULES", saved.modules], ["MONURA_HOUSEHOLD_DB_ROLE", saved.role]]) {
      if (value === undefined) delete process.env[key!]; else process.env[key!] = value;
    }
  });
  async function rows(table: string) { return (await pool.query(`SELECT to_jsonb(t)::text AS value FROM ${table} t ORDER BY to_jsonb(t)::text`)).rows; }
  async function ledger() { return (await pool.query("SELECT to_jsonb(t)::text AS value FROM monura_module_migrations t WHERE module_id='planning' AND version<=6 ORDER BY version")).rows; }
  async function legacy() {
    await seedLegacyPlanningSchema(db());
    await ensureModuleDatabase("planning", ["planning"]);
    for (const household of [a, b, c]) {
      const ingredient = randomUUID(), recipe = randomUUID(), line = randomUUID(), meal = randomUUID();
      await pool.query(`INSERT INTO planning_ingredients (id,household_id,name,unit,dimension,revision,pantry_standard_item_id,pantry_reference_id,created_at,updated_at)
        VALUES ($1,$2,'Ei','pcs','count',7,21,$3,'original-created','original-updated')`, [ingredient, household, randomUUID()]);
      await pool.query(`INSERT INTO planning_recipes (id,household_id,title,base_servings,instructions,source_url,archived,revision,created_at,updated_at)
        VALUES ($1,$2,'Synthetic Swiss dish',4.125,'Preserve these instructions','https://example.invalid/source',true,9,'recipe-created','recipe-updated')`, [recipe, household]);
      await pool.query(`INSERT INTO planning_recipe_ingredients (id,household_id,recipe_id,ingredient_id,dimension,ingredient_name,sort_order,quantity,unit,note)
        VALUES ($1,$2,$3,$4,'count','Original ingredient label',0,2.125,'pcs','Preserve note')`, [line, household, recipe, ingredient]);
      await pool.query(`INSERT INTO planning_meals (id,household_id,recipe_id,scheduled_on,target_servings,recipe_revision,title,base_servings,instructions,source_url,revision,created_at,updated_at)
        VALUES ($1,$2,$3,'2026-11-09',7.5,3,'Older frozen title',2,'Original snapshot text',null,5,'meal-created','meal-updated')`, [meal, household, recipe]);
      await pool.query(`INSERT INTO planning_meal_ingredients (id,household_id,meal_id,recipe_ingredient_id,ingredient_id,dimension,ingredient_name,sort_order,quantity,unit,note)
        VALUES ($1,$2,$3,$4,$5,'count','Older ingredient label',0,null,null,'As needed')`, [randomUUID(), household, meal, line, ingredient]);
      await pool.query("INSERT INTO planning_starter_recipe_imports VALUES ($1,'synthetic-template',3,$2)", [household, recipe]);
      await pool.query("INSERT INTO planning_starter_ingredient_links VALUES ($1,'synthetic-ingredient',$2)", [household, ingredient]);
      const list = (await pool.query<{ id: number }>("INSERT INTO shopping_lists (household_id,name,created_at,updated_at) VALUES ($1,'Retained list','created','updated') RETURNING id", [household])).rows[0].id;
      const run = randomUUID();
      await pool.query(`INSERT INTO planning_procurement_runs (id,household_id,start_on,end_on,shopping_list_id,status,revision,created_at,updated_at)
        VALUES ($1,$2,'2026-11-09','2026-11-15',$3,'closed',6,'run-created','run-updated')`, [run, household, list]);
      await pool.query(`INSERT INTO shopping_list_items (household_id,shopping_list_id,name,created_at,updated_at) VALUES ($1,$2,'Manual note','created','updated')`, [household, list]);
      await pool.query(`INSERT INTO shopping_list_items (household_id,shopping_list_id,name,amount,unit,is_checked,source,run_id,ingredient_id,structured_quantity,provenance,purchase_generation,created_at,updated_at)
        VALUES ($1,$2,'Historical purchase','3','pcs',true,'recipe_run',$3,$4,3,$5::jsonb,$6,'created','updated')`,
      [household, list, run, ingredient, JSON.stringify([{ ingredient_name: "Original label", meal_id: meal }]), randomUUID()]);
      await pool.query(`INSERT INTO planning_procurement_previews (id,household_id,run_id,identity_id,context_revision,run_revision,input_fingerprint,stock_fingerprint,inputs,stock,decisions,result,created_at,expires_at,confirmation_payload,confirmation,confirmed_at)
        VALUES ($1,$2,$3,$4,'original-session',5,$5,$5,'{"snapshot":"preserved"}','[]','{}','{}','created','expires','{}','{"receipt":"original"}','confirmed')`, [randomUUID(), household, run, identity, "a".repeat(64)]);
    }
    await provisionHouseholdDatabaseRole(["planning"]);
  }
  async function transfer(input = request) {
    const plan = await planRecipesHandover(input);
    const result = await applyRecipesHandover(input, plan.planHash, backup(), true);
    return { plan, result };
  }
  async function lifecycle(moduleId: RecipesLifecycleRequest["moduleId"], operation: RecipesLifecycleRequest["operation"]) {
    const input = { moduleId, operation, reason: "Synthetic reviewed independent lifecycle" };
    await makeBackup();
    const plan = await planRecipesLifecycle(input);
    return applyRecipesLifecycle(input, plan.planHash, backup(), true);
  }
  async function verifyEndSchemas() {
    await RECIPES_MIGRATIONS[0].verify?.(db(), { schemaValidation: true });
    await PLANNING_RECIPES_HANDOVER_MIGRATION.verify?.(db(), { schemaValidation: true });
  }
  it("preserves every column, inactive/unassigned household, ledger and historical purchase without implicit rights", async () => {
    await legacy();
    const before = await Promise.all(LEGACY_RECIPE_TABLES.map(rows)), historical = await Promise.all(RETAINED_PLANNING_TABLES.map(rows));
    const originalLedger = await ledger(), members = await rows("monura_household_memberships");
    process.env.MONURA_ENABLED_MODULES="planning,recipes";
    await expect(ensureModuleDatabase("recipes")).rejects.toThrow("reviewed offline");
    process.env.MONURA_ENABLED_MODULES="planning";
    const { plan, result } = await transfer();
    expect(result.changed).toBe(true); expect(plan.globallyConfiguredModuleIds).toEqual(["planning"]);
    expect(await Promise.all(RECIPES_TABLES.map(rows))).toEqual(before);
    expect(await Promise.all(RETAINED_PLANNING_TABLES.map(rows))).toEqual(historical);
    expect(await ledger()).toEqual(originalLedger); expect(await rows("monura_household_memberships")).toEqual(members);
    expect((await pool.query("SELECT household_id,is_enabled FROM monura_household_modules WHERE module_id='recipes'")).rows).toEqual([{ household_id: a, is_enabled: true }]);
    expect((await pool.query("SELECT household_id FROM monura_household_audit WHERE action='household.modules.changed'")).rows).toEqual([{ household_id: a }]);
    expect(process.env.MONURA_ENABLED_MODULES).toBe("planning");
    await verifyEndSchemas();
    const connection = await pool.connect();
    try {
      await connection.query("BEGIN"); await connection.query(`SET LOCAL ROLE ${role}`);
      await assertHouseholdDatabaseBoundary(connection as unknown as DatabasePool, role, schema, "recipes");
      await connection.query("SELECT set_config('monura.household_id',$1,true),set_config('monura.module_id','recipes',true)", [a]);
      expect((await connection.query("SELECT household_id FROM recipes_recipes")).rows).toEqual([{ household_id: a }]);
      expect((await connection.query("SELECT * FROM shopping_lists")).rows).toEqual([]);
      await connection.query("ROLLBACK");
    } finally { connection.release(); }
    const revision = "synthetic-context";
    expect(await withHouseholdTransaction({ identity: { issuer, subject: "synthetic-member" }, householdId: a, revision }, "planning", revision, async () => 1)).toBe(1);
    resetModuleDatabaseReadinessForTesting("planning");
    await expect(ensureModuleDatabase("planning", ["planning"])).resolves.toBeUndefined();
    await verifyEndSchemas();
  });
  it("rolls back copy, DDL, grants, assignment and ledgers on failure; resumes exact journal and replays idempotently", async () => {
    await legacy(); const before = await Promise.all(LEGACY_RECIPE_TABLES.map(rows)); const oldLedger = await ledger();
    const plan = await planRecipesHandover(request);
    await pool.query(`CREATE FUNCTION fail_handover() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.module_id='planning' AND NEW.version=7 THEN RAISE EXCEPTION 'synthetic crash'; END IF; RETURN NEW; END $$;
      CREATE TRIGGER fail_handover BEFORE INSERT ON monura_module_migrations FOR EACH ROW EXECUTE FUNCTION fail_handover()`);
    await expect(applyRecipesHandover(request, plan.planHash, backup(), true)).rejects.toThrow("synthetic crash");
    expect(await Promise.all(LEGACY_RECIPE_TABLES.map(rows))).toEqual(before); expect(await ledger()).toEqual(oldLedger);
    expect((await pool.query("SELECT 1 FROM pg_tables WHERE schemaname=current_schema() AND tablename=ANY($1::text[])", [RECIPES_TABLES])).rows).toEqual([]);
    expect((await readRecipesHandoverState(db())).prepared).toBeTruthy(); expect((await readRecipesHandoverState(db())).completed).toBeUndefined();
    resetModuleDatabaseReadinessForTesting("planning");
    await expect(ensureModuleDatabase("planning",["planning"])).rejects.toThrow("ownership handover is in maintenance");
    await expect(verifyRecipesRuntimeRelease(db())).rejects.toThrow("Complete or resume");
    expect((await planRecipesHandover(request)).planHash).toBe(plan.planHash);
    await expect(applyRecipesHandover({ ...request, reason: "different" }, plan.planHash, backup(), true)).rejects.toThrow("original reviewed request");
    await pool.query("DROP TRIGGER fail_handover ON monura_module_migrations; DROP FUNCTION fail_handover()");
    expect((await applyRecipesHandover(request, plan.planHash, backup(), true)).changed).toBe(true);
    expect((await applyRecipesHandover(request, plan.planHash, backup(), true)).changed).toBe(false);
    expect((await pool.query("SELECT 1 FROM monura_household_audit WHERE action='operator.recipes-handover.completed'")).rows).toHaveLength(1);
  });
  it("rejects changed data at identical row counts, target collisions and immutable ledger changes", async () => {
    await legacy(); const plan = await planRecipesHandover(request);
    await pool.query("UPDATE planning_recipes SET instructions='changed without adding a row' WHERE household_id=$1", [a]);
    await expect(applyRecipesHandover(request, plan.planHash, backup(), true)).rejects.toThrow("plan changed");
    expect((await readRecipesHandoverState(db())).prepared).toBeUndefined();
    const connection = await pool.connect();
    try { await connection.query("BEGIN"); await appendOwnerMigration(connection as unknown as DatabasePool, "recipes", RECIPES_MIGRATIONS[0]); await connection.query("COMMIT"); }
    finally { connection.release(); }
    await pool.query("INSERT INTO recipes_ingredients SELECT * FROM planning_ingredients");
    await expect(planRecipesHandover(request)).rejects.toThrow("target collision");
    await pool.query("UPDATE monura_module_migrations SET checksum=$1 WHERE module_id='planning' AND version=1", ["f".repeat(64)]);
    await expect(planRecipesHandover(request)).rejects.toThrow("Immutable planning migration history");
  });
  it("requires complete backup checksums/private configuration and an explicit maintenance precondition", async () => {
    await legacy(); const plan = await planRecipesHandover(request);
    await expect(applyRecipesHandover(request, plan.planHash, backup(), false)).rejects.toThrow("stopped application writers");
    await chmod(backup().configurationFile, 0o644);
    await expect(verifyRecipesBackup(backup())).rejects.toThrow("0600");
    await chmod(backup().configurationFile, 0o600);
    await writeFile(path.join(backup().directory, "monura.dump"), "PGDMPtampered");
    await expect(applyRecipesHandover(request, plan.planHash, backup(), true)).rejects.toThrow("checksum verification failed");
    expect((await readRecipesHandoverState(db())).prepared).toBeUndefined();
  });
  it("rejects an RLS-filtered operator inventory instead of treating hidden source data as empty", async () => {
    await legacy();
    const limited = `${role}_operator`;
    await admin.query(`CREATE ROLE ${limited} NOLOGIN NOSUPERUSER NOBYPASSRLS`);
    const connection = await pool.connect();
    try {
      await pool.query(`GRANT USAGE ON SCHEMA ${schema} TO ${limited}; GRANT ALL PRIVILEGES ON ALL TABLES IN SCHEMA ${schema} TO ${limited}`);
      await connection.query("BEGIN"); await connection.query(`SET LOCAL ROLE ${limited}`);
      expect((await connection.query("SELECT COUNT(*)::int AS count FROM planning_recipes")).rows).toEqual([{ count: 0 }]);
      await lockRecipesMaintenance(connection as unknown as DatabasePool);
      await expect(recipesInventory(connection as unknown as DatabasePool)).rejects.toThrow("row-level security");
      await connection.query("ROLLBACK");
      await connection.query("BEGIN"); await connection.query(`SET LOCAL ROLE ${limited}`);
      await expect(PLANNING_RECIPES_HANDOVER_MIGRATION.up(connection as unknown as DatabasePool)).rejects.toThrow("row-level security");
    } finally {
      await connection.query("ROLLBACK"); connection.release();
      await admin.query(`DROP OWNED BY ${limited}; DROP ROLE ${limited}`);
    }
    expect((await pool.query("SELECT COUNT(*)::int AS count FROM planning_recipes")).rows).toEqual([{ count: 3 }]);
    expect((await readRecipesHandoverState(db())).prepared).toBeUndefined();
  });
  it.each(["recipes", "planning"] as const)("initializes %s-only without leaving the other owner's schema", async owner => {
    await transfer({ initialize: [owner], householdModuleChanges: [], reason: "Synthetic fresh independent installation" });
    const names = (await pool.query<{ tablename: string }>("SELECT tablename FROM pg_tables WHERE schemaname=current_schema() AND (tablename LIKE 'recipes_%' OR tablename LIKE 'planning_%' OR tablename LIKE 'shopping_%') ORDER BY tablename")).rows.map(row => row.tablename);
    expect(names).toEqual([...(owner === "recipes" ? RECIPES_TABLES : RETAINED_PLANNING_TABLES)].sort());
    expect((await pool.query("SELECT module_id,version FROM monura_module_migrations ORDER BY module_id,version")).rows).toEqual(owner === "recipes" ? [{ module_id: "recipes", version: 1 }] : PLANNING_EXTRACTION_MIGRATIONS.map(m => ({ module_id: "planning", version: m.version })));
  });
  it("purges/reinstalls Planning through immutable v1-v6 intermediates while preserving all Recipes data", async () => {
    await legacy(); await transfer(); const recipes = await Promise.all(RECIPES_TABLES.map(rows));
    process.env.MONURA_ENABLED_MODULES = "recipes";
    expect((await lifecycle("planning", "purge")).changed).toBe(true);
    expect(await Promise.all(RECIPES_TABLES.map(rows))).toEqual(recipes);
    expect((await lifecycle("planning", "reinstall")).changed).toBe(true);
    expect(await Promise.all(RECIPES_TABLES.map(rows))).toEqual(recipes);
    expect((await pool.query("SELECT 1 FROM pg_class WHERE relnamespace=current_schema()::regnamespace AND relname=ANY($1::text[])", [LEGACY_RECIPE_TABLES])).rows).toEqual([]);
    await verifyEndSchemas();
  });
  it("purges/reinstalls Recipes without changing Planning history or external ingredient UUIDs", async () => {
    await legacy(); await transfer(); const historical = await Promise.all(RETAINED_PLANNING_TABLES.map(rows));
    expect((await lifecycle("recipes", "purge")).changed).toBe(true);
    expect(await Promise.all(RETAINED_PLANNING_TABLES.map(rows))).toEqual(historical);
    expect((await lifecycle("recipes", "reinstall")).changed).toBe(true);
    expect(await Promise.all(RETAINED_PLANNING_TABLES.map(rows))).toEqual(historical);
    expect(await rows("recipes_recipes")).toEqual([]); await verifyEndSchemas();
  });
  it("blocks Recipes purge for configured pending Recipes or active procurement runs", async () => {
    await legacy(); await transfer(); process.env.MONURA_ENABLED_MODULES = "planning,recipes";
    const input = { moduleId: "recipes", operation: "purge", reason: "Synthetic exact disabled target" } as const;
    await expect(planRecipesLifecycle(input)).rejects.toThrow("Disable the exact configured module");
    process.env.MONURA_ENABLED_MODULES = "planning";
    await pool.query("UPDATE planning_procurement_runs SET status='active' WHERE household_id=$1", [a]);
    await expect(planRecipesLifecycle(input)).rejects.toThrow("Resolve active Planning");
  });
  it("waits for an admitted Planning transaction before publishing the durable admission barrier", async () => {
    await legacy(); const plan = await planRecipesHandover(request);
    let admitted!: () => void, release!: () => void;
    const entered = new Promise<void>(resolve => { admitted = resolve; });
    const held = new Promise<void>(resolve => { release = resolve; });
    const revision = "synthetic-held-context";
    const domain = withHouseholdTransaction({ identity: { issuer, subject: "synthetic-member" }, householdId: a, revision }, "planning", revision, async context => {
      await queryHouseholdDatabase(context, "planning", "SELECT id FROM shopping_lists"); admitted(); await held;
    });
    await entered;
    const applying = applyRecipesHandover(request, plan.planHash, backup(), true);
    // Wait for an actual PostgreSQL relation-lock wait, not a timing assumption.
    let waiting = false;
    try {
      for (let attempt = 0; attempt < 100 && !waiting; attempt++) {
        waiting = Boolean((await admin.query("SELECT 1 FROM pg_stat_activity WHERE application_name=$1 AND wait_event_type='Lock' AND wait_event='relation'", [schema])).rows.length);
        if (!waiting) await new Promise(resolve => setTimeout(resolve, 20));
      }
      expect(waiting).toBe(true);
      expect((await pool.query("SELECT 1 FROM pg_tables WHERE schemaname=current_schema() AND tablename='planning_recipes'")).rows).toHaveLength(1);
    } finally { release(); }
    await domain; expect((await applying).changed).toBe(true);
  });
  it("runs the actual bundled operator CLI with explicit review and owning runtime", async () => {
    await mkdir(path.resolve("data"), { recursive: true });
    const directory = await mkdtemp(path.resolve("data", "recipes-handover-cli-"));
    try {
      const cli = path.join(directory, "recipes-handover.mjs");
      await build({ entryPoints: [path.resolve("scripts/recipes-handover.ts")], outfile: cli, bundle: true, format: "esm", platform: "node", target: "node24", packages: "external", logLevel: "silent" });
      const database = new URL(process.env.MONURA_TEST_DATABASE_URL!); database.searchParams.set("options", `-c search_path=${schema}`);
      const env = { ...process.env, MONURA_DB_DSN: database.href, MONURA_DB_SSLMODE: "disable", MONURA_HOUSEHOLD_DB_ROLE: role, MONURA_ENABLED_MODULES: "planning", MONURA_UPLOAD_ROOT:path.join(directory,"uploads") };
      const input = JSON.stringify({ initialize: ["recipes"], householdModuleChanges: [], reason: "Synthetic actual CLI installation" });
      const plan = JSON.parse(execFileSync(process.execPath, [cli, "plan"], { input, env, timeout: 20000 }).toString());
      const result = JSON.parse(execFileSync(process.execPath, [cli, "apply", plan.planHash, backup().directory, backup().configurationFile, "--writers-stopped"], { input, env, timeout: 20000 }).toString());
      expect(result).toMatchObject({ completed: true, changed: true });
      expect((await pool.query("SELECT module_id,version FROM monura_module_migrations")).rows).toEqual([{ module_id: "recipes", version: 1 }]);
      const maintenance = path.join(directory,"module-maintenance.mjs");
      await build({entryPoints:[path.resolve("scripts/module-maintenance.ts")],outfile:maintenance,bundle:true,format:"esm",platform:"node",target:"node24",packages:"external",logLevel:"silent"});
      expect(JSON.parse(execFileSync(process.execPath,[maintenance,"verify-recipes-release"],{env:{...env,MONURA_ENABLED_MODULES:"recipes"},timeout:20000}).toString())).toEqual({verified:true,enabledModuleIds:["recipes"]});
    } finally { await rm(directory, { recursive: true, force: true }); }
  });
  it.skipIf(!process.env.MONURA_TEST_POSTGRES_TOOLS_CONTAINER)("restores both actual archives, uploads/configuration and verifies the matching published old operator", async () => {
    await legacy();
    const keycloakSchema = `monura_recipes_kc_${suffix}`, container = process.env.MONURA_TEST_POSTGRES_TOOLS_CONTAINER!;
    const url = new URL(process.env.MONURA_TEST_DATABASE_URL!);
    const sourceRevision = "6cfc1c0e78aad9463b13623496773c006a5d0065";
    const tool = (program: string, args: string[], input?: Buffer) => execFileSync("docker", ["exec", "-i", "-e", "PGPASSWORD", container, program,
      `--username=${decodeURIComponent(url.username)}`, `--dbname=${url.pathname.slice(1)}`, ...args],
    { input, env: { ...process.env, PGPASSWORD: decodeURIComponent(url.password) }, timeout: 15000, maxBuffer: 64 * 1024 * 1024 });
    const original = await Promise.all(LEGACY_RECIPE_TABLES.map(rows)), originalLedger = await ledger();
    const configurationBytes = await readFile(backup().configurationFile);
    const uploads = path.join(root, "uploads"); await mkdir(uploads); await writeFile(path.join(uploads, "synthetic.pdf"), "%PDF synthetic protected bytes");
    await admin.query(`CREATE SCHEMA ${keycloakSchema}; CREATE TABLE ${keycloakSchema}.synthetic_accounts(subject text PRIMARY KEY,revision integer); INSERT INTO ${keycloakSchema}.synthetic_accounts VALUES ('synthetic-member',7)`);
    let oldSource: string | undefined;
    try {
      await writeFile(path.join(backup().directory, "monura.dump"), tool("pg_dump", ["--format=custom", "--no-owner", "--no-privileges", `--schema=${schema}`]));
      await writeFile(path.join(backup().directory, "keycloak.dump"), tool("pg_dump", ["--format=custom", "--no-owner", "--no-privileges", `--schema=${keycloakSchema}`]));
      await writeFile(path.join(backup().directory, "monura-uploads.tar.gz"), execFileSync("tar", ["-C", uploads, "-czf", "-", "."]));
      const manifestFile = path.join(backup().directory, "backup-manifest.env");
      await writeFile(manifestFile, (await readFile(manifestFile, "utf8")).replace("a".repeat(40), sourceRevision));
      const names = ["monura.dump", "keycloak.dump", "monura-uploads.tar.gz", "deployment-info.txt", "backup-manifest.env"];
      await writeFile(path.join(backup().directory, "SHA256SUMS"), (await Promise.all(names.map(async name => `${sha(await readFile(path.join(backup().directory, name)))}  ${name}\n`))).join(""));
      for (const name of ["monura.dump", "keycloak.dump"]) tool("pg_restore", ["--list"], await readFile(path.join(backup().directory, name)));
      const { plan } = await transfer(); expect(plan.planningVersion).toBe(6);
      await admin.query(`UPDATE ${keycloakSchema}.synthetic_accounts SET revision=99`);
      await writeFile(path.join(uploads, "synthetic.pdf"), "changed after backup");
      const liveConfiguration = path.join(root, "live.env"); await writeFile(liveConfiguration, "changed synthetic configuration", { mode: 0o600 });
      await admin.query(`DROP SCHEMA ${schema} CASCADE; DROP SCHEMA ${keycloakSchema} CASCADE`);
      tool("pg_restore", ["--exit-on-error", "--no-owner", "--no-privileges"], await readFile(path.join(backup().directory, "monura.dump")));
      tool("pg_restore", ["--exit-on-error", "--no-owner", "--no-privileges"], await readFile(path.join(backup().directory, "keycloak.dump")));
      await rm(uploads, { recursive: true }); await mkdir(uploads);
      execFileSync("tar", ["-C", uploads, "-xzf", "-"], { input: await readFile(path.join(backup().directory, "monura-uploads.tar.gz")) });
      await writeFile(liveConfiguration, await readFile(backup().configurationFile), { mode: 0o600 });
      expect(await Promise.all(LEGACY_RECIPE_TABLES.map(rows))).toEqual(original); expect(await ledger()).toEqual(originalLedger);
      expect((await readRecipesHandoverState(db())).prepared).toBeUndefined();
      expect((await admin.query(`SELECT revision FROM ${keycloakSchema}.synthetic_accounts`)).rows).toEqual([{ revision: 7 }]);
      expect(await readFile(path.join(uploads, "synthetic.pdf"), "utf8")).toBe("%PDF synthetic protected bytes");
      expect(await readFile(liveConfiguration)).toEqual(configurationBytes);
      // Compile/run the actual immutable #88 program, not a current-code emulator.
      await mkdir(path.resolve("data"), { recursive: true }); oldSource = await mkdtemp(path.resolve("data", "recipes-old-runtime-"));
      execFileSync("tar", ["-C", oldSource, "-xf", "-"], { input: execFileSync("git", ["archive", sourceRevision, "lib", "scripts", "tsconfig.json"], { maxBuffer: 32 * 1024 * 1024 }) });
      const cli = path.join(oldSource, "module-maintenance.mjs");
      await build({ entryPoints: [path.join(oldSource, "scripts/module-maintenance.ts")], tsconfig: path.join(oldSource, "tsconfig.json"), outfile: cli, bundle: true, platform: "node", format: "esm", target: "node24", packages: "external", logLevel: "silent" });
      const database = new URL(process.env.MONURA_TEST_DATABASE_URL!); database.searchParams.set("options", `-c search_path=${schema}`);
      const output = execFileSync(process.execPath, [cli, "verify"], { timeout: 20000, env: { ...process.env, MONURA_DB_DSN: database.href, MONURA_DB_SSLMODE: "disable", MONURA_ENABLED_MODULES: "planning", MONURA_HOUSEHOLD_DB_ROLE: role, MONURA_UPLOAD_ROOT: uploads } });
      expect(JSON.parse(output.toString())).toEqual({ verified: true, enabledModuleIds: ["planning"] });
    } finally { await admin.query(`DROP SCHEMA IF EXISTS ${keycloakSchema} CASCADE`); if (oldSource) await rm(oldSource, { recursive: true, force: true }); }
  }, 60000);
  it.each([
    ["recipes numeric precision", "ALTER TABLE recipes_recipes ALTER COLUMN base_servings TYPE numeric(8,3)"],
    ["recipes CHECK", "ALTER TABLE recipes_ingredients DROP CONSTRAINT recipes_ingredients_pantry_pair_valid"],
    ["recipes RLS", "ALTER TABLE recipes_meals NO FORCE ROW LEVEL SECURITY"],
    ["recipes composite FK", "ALTER TABLE recipes_meal_ingredients DROP CONSTRAINT recipes_meal_ingredients_ingredient_fkey"],
    ["recipes unique index", "DROP INDEX idx_recipes_ingredients_name"],
    ["planning origin CHECK", "ALTER TABLE shopping_list_items DROP CONSTRAINT shopping_items_origin_valid"],
    ["planning run FK", "ALTER TABLE shopping_list_items DROP CONSTRAINT shopping_items_run_fkey"],
    ["planning immutable trigger", "ALTER TABLE planning_procurement_previews DISABLE TRIGGER monura_planning_preview_immutable"]
  ])("retains full owning drift detection: %s", async (_name, sql) => {
    await transfer(); await pool.query(sql);
    await expect(verifyEndSchemas()).rejects.toThrow("Schema drift detected");
  });
});
