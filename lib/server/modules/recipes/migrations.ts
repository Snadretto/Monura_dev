import type { ModuleMigration } from "@/lib/server/db";
import { defineSqlMigration } from "@/lib/server/module-migration";
import { verifyOwnedSchema } from "@/lib/server/owned-schema";
import { RECIPES_V1_STATEMENTS } from "./schema-v1";
import { RECIPES_TABLES } from "./ownership";
import contract from "./schema-v1-contract.json";

export const RECIPES_OWNED_TABLES = RECIPES_TABLES;
export const RECIPES_MIGRATIONS: readonly ModuleMigration[] = [{
  ...defineSqlMigration({ version: 1, name: "create-independent-household-recipes", checksum: "1312c9f62eb8f2be01b85746d025abb87456edc16fa8bffb00896654d7047102", statements: RECIPES_V1_STATEMENTS }),
  async verify(database, options) {
    if (options.schemaValidation) await verifyOwnedSchema(database, RECIPES_TABLES, contract, "recipes@1");
  }
}];
