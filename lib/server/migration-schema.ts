import type {
  DatabaseExecutor,
  DatabaseRow,
  MigrationVerificationOptions,
  ModuleMigration
} from "@/lib/server/db";

export type SchemaColumnContract = readonly [
  name: string,
  dataType: string,
  nullable: boolean
];

export type SchemaTableContract = {
  name: string;
  columns: readonly SchemaColumnContract[];
  optionalColumns?: readonly SchemaColumnContract[];
  defaults?: Readonly<Record<string, string>>;
  primaryKey: readonly string[];
};

export type SchemaForeignKeyContract = {
  table: string;
  column: string;
  referencedTable: string;
  referencedColumn: string;
  deleteRule: "CASCADE" | "RESTRICT" | "SET NULL" | "NO ACTION";
};

export type SchemaIndexContract = {
  name: string;
  table: string;
  unique: boolean;
  definitionIncludes: readonly string[];
};

export type MigrationSchemaContract = {
  tables: readonly SchemaTableContract[];
  foreignKeys?: readonly SchemaForeignKeyContract[];
  indexes?: readonly SchemaIndexContract[];
};

export function defineSchemaTable(
  name: string,
  columnTypes: Readonly<Record<string, string>>,
  options: {
    defaults?: Readonly<Record<string, string>>;
    nullable?: readonly string[];
    optionalColumns?: readonly SchemaColumnContract[];
    primaryKey: readonly string[];
  }
): SchemaTableContract {
  const nullable = new Set(options.nullable ?? []);
  const optionalColumns = options.optionalColumns ?? [];
  const requiredNames = new Set(Object.keys(columnTypes));
  const optionalNames = new Set(optionalColumns.map(([columnName]) => columnName));
  for (const columnName of nullable) {
    if (!requiredNames.has(columnName)) {
      throw new Error(`Schema contract ${name} marks unknown column ${columnName} nullable.`);
    }
  }
  for (const columnName of optionalNames) {
    if (requiredNames.has(columnName)) {
      throw new Error(`Schema contract ${name} declares duplicate column ${columnName}.`);
    }
  }
  for (const columnName of Object.keys(options.defaults ?? {})) {
    if (!requiredNames.has(columnName) && !optionalNames.has(columnName)) {
      throw new Error(`Schema contract ${name} declares a default for unknown column ${columnName}.`);
    }
  }
  return {
    name,
    columns: Object.entries(columnTypes).map(
      ([columnName, dataType]) => [columnName, dataType, nullable.has(columnName)] as const
    ),
    defaults: options.defaults,
    optionalColumns,
    primaryKey: options.primaryKey
  };
}

export function withSchemaVerification<T extends ModuleMigration>(
  migration: T,
  label: string,
  contract: MigrationSchemaContract
): T {
  return {
    ...migration,
    async verify(database, options) {
      await migration.verify?.(database, options);
      await assertMigrationSchema(database, label, contract, options);
    }
  };
}

type ColumnRow = DatabaseRow & {
  column_name: string;
  column_default: string | null;
  data_type: string;
  is_nullable: string;
};

type ForeignKeyRow = DatabaseRow & {
  table_name: string;
  column_name: string;
  referenced_table_name: string;
  referenced_column_name: string;
  delete_rule: string;
};

function normalized(value: string): string {
  return value.toLowerCase().replace(/["\s]+/g, "");
}

function defaultMatches(actual: string | null, expected: string): boolean {
  if (expected === "@sequence") {
    return actual !== null && normalized(actual).startsWith("nextval(");
  }
  return actual !== null && normalized(actual) === normalized(expected);
}

function schemaDrift(label: string, detail: string): Error {
  return new Error(`Schema drift detected for migration ${label}: ${detail}`);
}

async function assertColumns(
  database: DatabaseExecutor,
  label: string,
  table: SchemaTableContract,
  strict: boolean
): Promise<void> {
  const result = await database.query<ColumnRow>(
    `SELECT column_name, data_type, is_nullable, column_default
     FROM information_schema.columns
     WHERE table_schema = current_schema() AND table_name = $1
     ORDER BY column_name ASC`,
    [table.name]
  );

  const actual = result.rows.map((row) => [
    String(row.column_name),
    String(row.data_type),
    String(row.is_nullable) === "YES"
  ] as const);
  const expected = [...table.columns].sort(([left], [right]) => left.localeCompare(right));
  const optional = [...(table.optionalColumns ?? [])].sort(([left], [right]) =>
    left.localeCompare(right)
  );
  const actualByName = new Map(actual.map((column) => [column[0], column]));
  const defaultsByName = new Map(
    result.rows.map((row) => [String(row.column_name), row.column_default])
  );
  const allowedNames = new Set([...expected, ...optional].map(([name]) => name));
  const unexpectedNames = actual
    .map(([name]) => name)
    .filter((name) => !allowedNames.has(name));
  if (unexpectedNames.length > 0) {
    throw schemaDrift(
      label,
      `table ${table.name} has unexpected columns ${JSON.stringify(unexpectedNames)}.`
    );
  }

  if (!strict) {
    const missingNames = expected
      .map(([name]) => name)
      .filter((name) => !actualByName.has(name));
    if (missingNames.length > 0) {
      throw schemaDrift(
        label,
        `table ${table.name} is missing required columns ${JSON.stringify(missingNames)}.`
      );
    }
    return;
  }

  const columnsToValidate = [
    ...expected,
    ...optional.filter(([name]) => actualByName.has(name))
  ];
  const differences = columnsToValidate.flatMap((expectedColumn) => {
    const actualColumn = actualByName.get(expectedColumn[0]);
    return JSON.stringify(actualColumn) === JSON.stringify(expectedColumn)
      ? []
      : [{ expected: expectedColumn, received: actualColumn ?? null }];
  });
  if (differences.length > 0) {
    throw schemaDrift(
      label,
      `table ${table.name} required columns differ: ${JSON.stringify(differences)}.`
    );
  }

  const defaultDifferences = Object.entries(table.defaults ?? {}).flatMap(
    ([columnName, expectedDefault]) => {
      const actualDefault = defaultsByName.get(columnName) ?? null;
      return defaultMatches(actualDefault, expectedDefault)
        ? []
        : [{ column: columnName, expected: expectedDefault, received: actualDefault }];
    }
  );
  if (defaultDifferences.length > 0) {
    throw schemaDrift(
      label,
      `table ${table.name} defaults differ: ${JSON.stringify(defaultDifferences)}.`
    );
  }
}

async function assertPrimaryKey(
  database: DatabaseExecutor,
  label: string,
  table: SchemaTableContract
): Promise<void> {
  const result = await database.query<{ column_name: string } & DatabaseRow>(
    `SELECT kcu.column_name
     FROM information_schema.table_constraints tc
     JOIN information_schema.key_column_usage kcu
       ON kcu.constraint_catalog = tc.constraint_catalog
      AND kcu.constraint_schema = tc.constraint_schema
      AND kcu.constraint_name = tc.constraint_name
     WHERE tc.table_schema = current_schema()
       AND tc.table_name = $1
       AND tc.constraint_type = 'PRIMARY KEY'
     ORDER BY kcu.ordinal_position ASC`,
    [table.name]
  );
  const actual = result.rows.map((row) => String(row.column_name));

  if (JSON.stringify(actual) !== JSON.stringify(table.primaryKey)) {
    throw schemaDrift(
      label,
      `table ${table.name} primary key differs; expected ${JSON.stringify(table.primaryKey)}, received ${JSON.stringify(actual)}.`
    );
  }
}

async function assertForeignKeys(
  database: DatabaseExecutor,
  label: string,
  tableName: string,
  expectedForeignKeys: readonly SchemaForeignKeyContract[]
): Promise<void> {
  const result = await database.query<ForeignKeyRow>(
    `SELECT
       kcu.table_name,
       kcu.column_name,
       ccu.table_name AS referenced_table_name,
       ccu.column_name AS referenced_column_name,
       rc.delete_rule
     FROM information_schema.table_constraints tc
     JOIN information_schema.key_column_usage kcu
       ON kcu.constraint_catalog = tc.constraint_catalog
      AND kcu.constraint_schema = tc.constraint_schema
      AND kcu.constraint_name = tc.constraint_name
     JOIN information_schema.referential_constraints rc
       ON rc.constraint_catalog = tc.constraint_catalog
      AND rc.constraint_schema = tc.constraint_schema
      AND rc.constraint_name = tc.constraint_name
     JOIN information_schema.constraint_column_usage ccu
       ON ccu.constraint_catalog = rc.unique_constraint_catalog
      AND ccu.constraint_schema = rc.unique_constraint_schema
      AND ccu.constraint_name = rc.unique_constraint_name
     WHERE tc.table_schema = current_schema()
       AND tc.table_name = $1
       AND tc.constraint_type = 'FOREIGN KEY'
     ORDER BY kcu.column_name ASC`,
    [tableName]
  );

  const actual = result.rows.map((row) => ({
    table: String(row.table_name),
    column: String(row.column_name),
    referencedTable: String(row.referenced_table_name),
    referencedColumn: String(row.referenced_column_name),
    deleteRule: String(row.delete_rule)
  }));
  const expected = [...expectedForeignKeys]
    .filter((foreignKey) => foreignKey.table === tableName)
    .sort((left, right) => left.column.localeCompare(right.column));
  const missing = expected.filter(
    (expectedForeignKey) =>
      !actual.some(
        (actualForeignKey) =>
          JSON.stringify(actualForeignKey) === JSON.stringify(expectedForeignKey)
      )
  );

  if (missing.length > 0) {
    throw schemaDrift(
      label,
      `table ${tableName} is missing required foreign keys ${JSON.stringify(missing)}; received ${JSON.stringify(actual)}.`
    );
  }
}

async function assertIndexes(
  database: DatabaseExecutor,
  label: string,
  tableName: string,
  expectedIndexes: readonly SchemaIndexContract[]
): Promise<void> {
  const result = await database.query<{
    indexname: string;
    indexdef: string;
  } & DatabaseRow>(
    `SELECT indexname, indexdef
     FROM pg_indexes
     WHERE schemaname = current_schema() AND tablename = $1`,
    [tableName]
  );
  const indexes = new Map(
    result.rows.map((row) => [String(row.indexname), String(row.indexdef)])
  );

  for (const expected of expectedIndexes.filter((index) => index.table === tableName)) {
    const definition = indexes.get(expected.name);
    if (!definition) {
      throw schemaDrift(label, `table ${tableName} is missing index ${expected.name}.`);
    }
    const normalizedDefinition = normalized(definition);
    const uniqueMatches = normalizedDefinition.startsWith("createuniqueindex") === expected.unique;
    const fragmentsMatch = expected.definitionIncludes.every((fragment) =>
      normalizedDefinition.includes(normalized(fragment))
    );
    if (!uniqueMatches || !fragmentsMatch) {
      throw schemaDrift(
        label,
        `index ${expected.name} has an unexpected definition: ${definition}.`
      );
    }
  }
}

export async function assertMigrationSchema(
  database: DatabaseExecutor,
  label: string,
  contract: MigrationSchemaContract,
  options: MigrationVerificationOptions
): Promise<void> {
  for (const table of contract.tables) {
    await assertColumns(database, label, table, options.schemaValidation);
  }

  // pg-mem provides reliable column metadata but not PostgreSQL constraint/index
  // catalogs. Production and real-PostgreSQL tests always enable the full checks.
  if (!options.schemaValidation) {
    return;
  }

  const foreignKeys = contract.foreignKeys ?? [];
  const indexes = contract.indexes ?? [];
  for (const table of contract.tables) {
    await assertPrimaryKey(database, label, table);
    await assertForeignKeys(database, label, table.name, foreignKeys);
  }
  for (const tableName of new Set(indexes.map((index) => index.table))) {
    await assertIndexes(database, label, tableName, indexes);
  }
}
