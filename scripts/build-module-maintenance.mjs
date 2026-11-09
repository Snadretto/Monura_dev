import { mkdir } from "node:fs/promises";
import path from "node:path";

import { build } from "esbuild";

const outputDirectory = path.resolve(".next", "standalone", "scripts");
const outputFile = path.join(outputDirectory, "module-maintenance.mjs");

await mkdir(outputDirectory, { recursive: true });
await build({
  entryPoints: [path.resolve("scripts", "recipes-handover.ts")],
  outfile: path.join(outputDirectory, "recipes-handover.mjs"),
  bundle: true, format: "esm", platform: "node", target: "node24", packages: "external",
  sourcemap: false, logLevel: "info", tsconfig: path.resolve("tsconfig.json")
});
await build({
  entryPoints: [path.resolve("scripts", "household-upgrade.ts")],
  outfile: path.join(outputDirectory, "household-upgrade.mjs"),
  bundle: true, format: "esm", platform: "node", target: "node24", packages: "external",
  sourcemap: false, logLevel: "info", tsconfig: path.resolve("tsconfig.json")
});
await build({
  entryPoints: [path.resolve("scripts", "module-maintenance.ts")],
  outfile: outputFile,
  bundle: true,
  format: "esm",
  platform: "node",
  target: "node24",
  packages: "external",
  sourcemap: false,
  logLevel: "info",
  tsconfig: path.resolve("tsconfig.json")
});

await build({
  entryPoints: [path.resolve("scripts", "instance-admin.ts")],
  outfile: path.join(outputDirectory, "instance-admin.mjs"),
  bundle: true,
  format: "esm",
  platform: "node",
  target: "node24",
  packages: "external",
  sourcemap: false,
  logLevel: "info",
  tsconfig: path.resolve("tsconfig.json")
});
