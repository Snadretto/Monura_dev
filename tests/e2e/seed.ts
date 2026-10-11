import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { closeDatabasePool, ensureDatabase } from "@/lib/server/db";
import { planHouseholdUpgrade, applyHouseholdUpgrade } from "@/lib/server/core/operator-household-upgrade";
import { provisionHouseholdDatabaseRole } from "@/lib/server/households/database-role";

// Invoked only by the runner against the PostgreSQL container it just created.
const fixture = JSON.parse(await readFile(process.env.MONURA_E2E_FIXTURE!, "utf8"));
const { households, users, authURL, realm } = fixture;
const request = { householdId: households.a, householdName: "Household A", issuer: `${authURL}/realms/${realm}`,
  adminSubject: users.admin.subject, memberSubjects: [users["a-only"].subject, users.both.subject],
  reason: "Synthetic integrated acceptance fixture" };
try {
  const plan = await planHouseholdUpgrade(request);
  await applyHouseholdUpgrade(request, plan.planHash);
  await ensureDatabase();
  await provisionHouseholdDatabaseRole();
  const pool = new Pool({ connectionString: process.env.MONURA_DB_DSN, ssl: false });
  try {
    await pool.query("INSERT INTO monura_households (id,name) VALUES ($1,'Household B'),($2,'Empty household')", [households.b, households.empty]);
    await pool.query("INSERT INTO monura_household_modules (household_id,module_id) SELECT $1,module_id FROM monura_household_modules WHERE household_id=$2", [households.b, households.a]);
    for (const name of ["b-only", "empty"]) {
      await pool.query("INSERT INTO monura_identities (id,issuer,subject) VALUES ($1,$2,$3)", [randomUUID(), request.issuer, users[name].subject]);
    }
    for (const [name, household] of [["b-only", households.b], ["both", households.b], ["both", households.empty], ["empty", households.empty]]) {
      await pool.query("INSERT INTO monura_household_memberships (household_id,identity_id) SELECT $1,id FROM monura_identities WHERE issuer=$2 AND subject=$3", [household, request.issuer, users[name].subject]);
    }
  } finally { await pool.end(); }
} finally { await closeDatabasePool(); }
