import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

// Keep local and CI selection in one place. Extra arguments remain Vitest arguments.
const suites = {
  all: [],
  unit: ["--exclude=tests/postgres-*"],
  postgres: ["tests/postgres-"],
  budget: ["tests/budget-"],
  pantry: ["tests/pantry-", "tests/monura-service.test.ts"],
  planning: ["tests/planning-", "tests/monura-service.test.ts", "tests/pantry-planning-extension.test.tsx"],
  vehicles: ["tests/vehicles-"],
  core: ["tests/core-", "tests/household-", "tests/oidc-", "tests/auth-", "tests/keycloak-",
    "tests/instance-admin-cli.test.ts", "tests/api-client.test.ts", "tests/modules-route.test.ts"]
};

const args = process.argv.slice(2);
const suiteArgument = args[0]?.startsWith("--suite=") ? args.shift() : null;
const suite = suiteArgument ? suiteArgument.slice("--suite=".length) : "all";
if (!Object.hasOwn(suites, suite)) {
  console.error(`Unknown test suite. Choose one of: ${Object.keys(suites).join(", ")}.`);
  process.exit(1);
}

const postgresConfigured = Boolean(process.env.MONURA_TEST_DATABASE_URL?.trim());
if (suite === "postgres" && !postgresConfigured && !args.some(arg => arg === "--help" || arg === "-h")) {
  console.error("test:postgres requires MONURA_TEST_DATABASE_URL pointing to a disposable PostgreSQL 16 database. See docs/development.md.");
  process.exit(1);
}

const vitestArgs = ["run", ...suites[suite]];
if (suite === "postgres" || (suite === "all" && postgresConfigured)) {
  // Different schemas still share the database-wide migration advisory locks.
  vitestArgs.push("--no-file-parallelism", "--testTimeout=30000", "--hookTimeout=30000");
}
vitestArgs.push(...args);

const environment = { ...process.env };
if (Number(process.versions.node.split(".")[0]) >= 26 &&
    process.allowedNodeEnvironmentFlags.has("--no-experimental-webstorage")) {
  // Pass through NODE_OPTIONS so Vitest's worker processes receive the flag too.
  environment.NODE_OPTIONS = `${environment.NODE_OPTIONS || ""} --no-experimental-webstorage`.trim();
}

const child = spawn(process.execPath, [fileURLToPath(new URL("../node_modules/vitest/vitest.mjs", import.meta.url)), ...vitestArgs], {
  cwd: fileURLToPath(new URL("../", import.meta.url)),
  env: environment,
  stdio: "inherit"
});
process.once("SIGINT", () => child.kill("SIGINT"));
process.once("SIGTERM", () => child.kill("SIGTERM"));
child.once("error", error => {
  console.error(`Could not start Vitest: ${error.message}`);
  process.exitCode = 1;
});
child.once("exit", (code, signal) => {
  process.exitCode = code ?? (signal === "SIGINT" ? 130 : signal === "SIGTERM" ? 143 : 1);
});
