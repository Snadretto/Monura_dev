import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { MODULE_IDS } from "./module-config.mjs";

const methods = new Set(["GET", "HEAD", "OPTIONS", "POST", "PUT", "PATCH", "DELETE"]);
const owners = ["core", ...MODULE_IDS];
const actionPattern = /^[a-z][a-z0-9_-]*(\.[a-z0-9_-]+)+$/;
const sourceExtension = /\.(?:[cm]?[jt]sx?)$/;
const object = value => value !== null && typeof value === "object" && !Array.isArray(value);
const nonempty = value => typeof value === "string" && value.trim().length > 0;

function files(root, directory) {
  const absolute = path.join(root, directory);
  if (!existsSync(absolute)) return [];
  return readdirSync(absolute, { withFileTypes: true }).flatMap(entry => {
    const file = path.posix.join(directory, entry.name);
    if (entry.isSymbolicLink()) throw new Error(`Review linked entry explicitly instead of skipping it: ${file}`);
    return entry.isDirectory() ? files(root, file) : entry.isFile() ? [file] : [];
  }).sort();
}

// Parse exports, not source-text regexes: comments, helper functions and type-only
// re-exports cannot silently become API handlers. No application code is imported.
export function discoverEntrypoints(root) {
  const app = files(root, "app");
  const routes = app.filter(file => /\/route\.[cm]?[jt]sx?$/.test(file)).map(file => {
    const source = ts.createSourceFile(file, readFileSync(path.join(root, file), "utf8"), ts.ScriptTarget.Latest, true);
    if (source.parseDiagnostics.length) throw new Error(`Cannot parse route: ${file}`);
    const exported = new Set();
    const targets = new Set();
    for (const node of source.statements) {
      if (ts.isExportDeclaration(node)) {
        if (node.isTypeOnly) continue;
        if (!node.exportClause || !ts.isNamedExports(node.exportClause)) {
          throw new Error(`Unbounded route re-export must use explicit handler names: ${file}`);
        }
        for (const element of node.exportClause.elements) {
          if (!element.isTypeOnly && methods.has(element.name.text)) {
            exported.add(element.name.text);
            if (node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
              const specifier = node.moduleSpecifier.text;
              const base = specifier.startsWith("@/") ? specifier.slice(2) : specifier.startsWith(".") ? path.posix.normalize(path.posix.join(path.posix.dirname(file), specifier)) : null;
              const target = base && [base, ...[".ts", ".tsx", ".js", ".jsx", ".mts", ".mjs"].map(extension => base + extension)].find(candidate => existsSync(path.join(root, candidate)));
              if (!target || !target.startsWith("app/")) throw new Error(`Unresolved handler re-export: ${file}`);
              targets.add(target);
            }
          }
        }
      } else if (node.modifiers?.some(modifier => modifier.kind === ts.SyntaxKind.ExportKeyword)) {
        if (ts.isFunctionDeclaration(node) && node.name && methods.has(node.name.text)) exported.add(node.name.text);
        if (ts.isVariableStatement(node)) {
          for (const declaration of node.declarationList.declarations) {
            if (ts.isIdentifier(declaration.name) && methods.has(declaration.name.text)) exported.add(declaration.name.text);
          }
        }
      }
    }
    if (!exported.size) throw new Error(`Route has no inventoried HTTP handlers: ${file}`);
    if (targets.size > 1) throw new Error(`Multiple handler owners need an explicit per-method contract: ${file}`);
    return { file, methods: [...exported].sort(), ...(targets.size ? { aliasOf: [...targets][0] } : {}) };
  });
  return {
    routes,
    pages: app.filter(file => /\/page\.[cm]?[jt]sx?$/.test(file)),
    jobs: [...files(root, "installation").filter(file => file.endsWith(".sh")),
      ...files(root, "scripts").filter(file => (sourceExtension.test(file) || file.endsWith(".sh")) && !/\.d\.[cm]?ts$/.test(file)),
      ...files(root, ".github/workflows").filter(file => /\.ya?ml$/.test(file))].sort()
  };
}

export function validateContract(root, contract, inventory = discoverEntrypoints(root)) {
  const errors = [];
  if (!object(contract) || contract.schemaVersion !== 1 || !Array.isArray(contract.routes) ||
      !Array.isArray(contract.surfaces) || !object(contract.profiles) || !object(contract.signals) ||
      !object(contract.owners) || !Array.isArray(contract.dashboards) || !Array.isArray(contract.actionClasses)) {
    return ["Invalid observability contract schema"];
  }
  const safeFile = file => typeof file === "string" && !path.isAbsolute(file) &&
    !file.split(/[\\/]/).includes("..") && existsSync(path.join(root, file)) && statSync(path.join(root, file)).isFile();
  if (JSON.stringify(Object.keys(contract.owners).sort()) !== JSON.stringify([...owners].sort())) errors.push("Owners must match Core and the production module catalog");
  for (const [id, owner] of Object.entries(contract.owners)) {
    if (!object(owner) || !Array.isArray(owner.evidence) || !owner.evidence.length || !owner.evidence.every(safeFile)) errors.push(`Missing owner evidence: ${id}`);
  }
  const allowedLabels = ["service", "owner", "action", "route", "method", "outcome", "status_class", "error_type", "dependency", "operation", "layer", "device_class", "database", "table", "scope"];
  for (const [id, signal] of Object.entries(contract.signals)) {
    if (!object(signal) || !["direct", "sampled", "derived"].includes(signal.measurement) ||
        !["unit", "boundary", "aggregation", "uncertainty"].every(key => nonempty(signal[key])) ||
        !Array.isArray(signal.labels) || !signal.labels.every(label => allowedLabels.includes(label)) ||
        !Number.isInteger(signal.maxSeries) || signal.maxSeries < 1 || signal.maxSeries > 5000) errors.push(`Invalid signal/privacy/cardinality definition: ${id}`);
  }
  for (const [id, profile] of Object.entries(contract.profiles)) {
    if (!object(profile) || !nonempty(profile.boundary) || !nonempty(profile.limit) ||
        profile.state !== "planned" || !Array.isArray(profile.signals) || !profile.signals.length ||
        !profile.signals.every(signal => Object.hasOwn(contract.signals, signal)) ||
        !contract.dashboards.includes(profile.dashboard) || !/^#\d+$/.test(profile.implementation)) errors.push(`Invalid planned measurement profile: ${id}`);
  }
  const rows = new Map();
  for (const row of contract.routes) {
    if (!object(row) || !nonempty(row.file) || !object(row.methods)) { errors.push("Invalid route row"); continue; }
    if (rows.has(row.file)) errors.push(`Duplicate route: ${row.file}`);
    rows.set(row.file, row);
    if (!owners.includes(row.owner) || !Object.hasOwn(contract.profiles, row.profile)) errors.push(`Missing route owner/profile: ${row.file}`);
    for (const [method, action] of Object.entries(row.methods)) {
      if (!methods.has(method) || !nonempty(action) || !actionPattern.test(action) || !action.startsWith(`${row.owner}.`) ||
          !contract.actionClasses.includes(action.split(".").at(-1))) errors.push(`Invalid method/action: ${row.file} ${method}`);
    }
    if (row.aliasOf) {
      const canonical = contract.routes.find(item => object(item) && item.file === row.aliasOf);
      if (!canonical || canonical.aliasOf || canonical.owner !== row.owner || JSON.stringify(canonical.methods) !== JSON.stringify(row.methods)) errors.push(`Invalid canonical alias: ${row.file}`);
    }
  }
  for (const route of inventory.routes) {
    const row = rows.get(route.file);
    if (!row) errors.push(`Unmapped active route: ${route.file}`);
    else {
      if (JSON.stringify(Object.keys(row.methods).sort()) !== JSON.stringify(route.methods)) errors.push(`HTTP method drift: ${route.file}`);
      if (row.aliasOf !== route.aliasOf) errors.push(`Canonical alias drift: ${route.file}`);
    }
  }
  for (const file of rows.keys()) if (!inventory.routes.some(route => route.file === file)) errors.push(`Stale route: ${file}`);
  const ids = new Set();
  for (const row of contract.surfaces) {
    if (!object(row)) { errors.push("Invalid surface row"); continue; }
    if (!actionPattern.test(row.id) || ids.has(row.id)) errors.push(`Invalid/duplicate surface ID: ${row.id}`);
    ids.add(row.id);
    if (!nonempty(row.description) || !owners.includes(row.owner) || !Object.hasOwn(contract.profiles, row.profile) ||
        !["page", "browser", "service", "dependency", "storage", "lazy", "job", "tooling", "support"].includes(row.kind) ||
        !Array.isArray(row.sources) || !row.sources.length || !row.sources.every(safeFile) ||
        !Array.isArray(row.evidence) || !row.evidence.length || !row.evidence.every(safeFile)) errors.push(`Missing surface source/evidence/measurement: ${row.id}`);
  }
  for (const row of contract.surfaces.filter(object)) {
    if (row.profile === "browser" && (!Array.isArray(row.actions) || !row.actions.length ||
        !row.actions.every(action => nonempty(action) && actionPattern.test(action) && action.startsWith(`${row.owner}.`) && contract.actionClasses.includes(action.split(".").at(-1))))) errors.push(`Missing/invalid UI action mapping: ${row.id}`);
  }
  const actions = [...contract.routes.flatMap(row => object(row) && object(row.methods) ? Object.values(row.methods) : []),
    ...contract.surfaces.flatMap(row => object(row) && Array.isArray(row.actions) ? row.actions : [])];
  if (rows.size > 256 || new Set(actions).size > 512) errors.push("Route/action catalog exceeds proposed cardinality budget; review #99 before extending");
  for (const file of inventory.pages) if (!contract.surfaces.some(row => object(row) && row.kind === "page" && Array.isArray(row.sources) && row.sources.includes(file))) errors.push(`Unmapped page: ${file}`);
  for (const row of contract.surfaces.filter(row => object(row) && row.kind === "page")) {
    for (const file of row.sources ?? []) if (/\/page\./.test(file) && !inventory.pages.includes(file)) errors.push(`Stale page: ${file}`);
  }
  for (const file of inventory.jobs) if (!contract.surfaces.some(row => object(row) && ["job", "tooling", "support"].includes(row.kind) && Array.isArray(row.sources) && row.sources.includes(file))) errors.push(`Unmapped operational/tooling entry: ${file}`);
  return errors;
}

export function renderCoverage(contract) {
  const link = file => `[${file}](../../${file})`;
  const profileText = id => {
    const profile = contract.profiles[id];
    return `${id}: ${profile.signals.join(", ")} → ${profile.dashboard}; ${profile.implementation}`;
  };
  const counts = owners.map(owner => `${owner}: ${contract.routes.filter(row => row.owner === owner).length}`).join("; ");
  return ["# Observability coverage matrix (#98)", "",
    "Generated from [coverage.json](coverage.json) by `npm run observability:matrix`. Review the manifest; generation never adds unknown routes.", "",
    "All measurement profiles are **planned**, not implemented telemetry. Existing evidence covers application contracts, not live signal delivery. See [measurement contract](measurement-contract.md) for boundaries, privacy, budgets and future telemetry tests.", "",
    `${contract.routes.length} route files; ${contract.routes.reduce((sum, row) => sum + Object.keys(row.methods).length, 0)} explicit HTTP handlers (including aliases); ${counts}.`, "",
    "## HTTP entrypoints", "",
    "Each file is the ingress measurement point. Resolve its profile below for signals, dashboard, limits and implementation issue; owner evidence is linked separately. Aliases share action IDs with canonical Recipes handlers. Implicit framework HEAD/OPTIONS use the matched route template and an allowlisted fallback action; they are not additional business actions.", "",
    "| Source / measurement point | Owner | Method → action | Profile | Alias |", "| --- | --- | --- | --- | --- |",
    ...contract.routes.map(row => `| ${link(row.file)} | ${row.owner} | ${Object.entries(row.methods).map(([method, action]) => `${method} → ${action}`).join("<br>")} | ${row.profile} | ${row.aliasOf ? link(row.aliasOf) : "—"} |`), "",
    "## Browser, services, dependencies and operations", "",
    "| ID / owner / kind | Boundary and existing behavior | Sources / measurement points | Profile | Existing contract evidence |", "| --- | --- | --- | --- | --- |",
    ...contract.surfaces.map(row => `| ${row.id} / ${row.owner} / ${row.kind} | ${row.description} | ${row.sources.map(link).join("<br>")} | ${row.profile} | ${row.evidence.map(link).join("<br>")} |`), "",
    "## UI-only action bindings", "",
    "UI interactions that perform business requests reuse the corresponding stable HTTP action ID above, with the separate browser timing boundary. The following additional static IDs cover local-only interactions and page/bridge lifetimes; never derive an action label from editor/filter contents.", "",
    "| Surface | Additional browser action IDs |", "| --- | --- |",
    ...contract.surfaces.filter(row => row.actions).map(row => `| ${row.id} | ${row.actions.join(", ")} |`), "",
    "## Measurement profiles (all planned)", "",
    "| Profile → signals → dashboard / implementation | Boundary | Limits |", "| --- | --- | --- |",
    ...Object.entries(contract.profiles).map(([id, profile]) => `| ${profileText(id)} | ${profile.boundary} | ${profile.limit} |`), "",
    "## Signal definitions and proposed budgets", "",
    "Signal IDs are measurement-contract concepts, not already exported Prometheus names. Concrete counters/gauges/histograms must retain these units and boundaries. The proposed ceiling is 5,000 active series per family (including histogram buckets) and 30,000 overall, subject to #99; these limits are not deployed.", "",
    "| Signal | Unit / method | Boundary | Aggregation | Uncertainty / limits | Allowed dimensions / proposed series ceiling |", "| --- | --- | --- | --- | --- | --- |",
    ...Object.entries(contract.signals).map(([id, signal]) => `| ${id} | ${signal.unit} / ${signal.measurement} | ${signal.boundary} | ${signal.aggregation} | ${signal.uncertainty} | ${signal.labels.join(", ")} / ${signal.maxSeries} |`), "",
    "## Existing owner evidence", "",
    ...Object.entries(contract.owners).map(([id, owner]) => `- ${id}: ${owner.evidence.map(link).join(", ")}.`), "",
    "Telemetry acceptance remains pending in #103–#115: synthetic traces/counters, redaction, disabled-module isolation, cancellation, failure/drop behavior and bounded series. This matrix does not claim that those tests already exist.", ""
  ].join("\n");
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    if (process.argv.slice(2).some(arg => arg !== "--write")) throw new Error("Usage: node scripts/check-observability.mjs [--write]");
    const root = fileURLToPath(new URL("../", import.meta.url));
    const contract = JSON.parse(readFileSync(path.join(root, "docs/observability/coverage.json"), "utf8"));
    const errors = validateContract(root, contract);
    if (errors.length) throw new Error(errors.join("\n"));
    const output = renderCoverage(contract);
    const target = path.join(root, "docs/observability/coverage.md");
    if (process.argv.includes("--write")) writeFileSync(target, output);
    else if (!existsSync(target) || readFileSync(target, "utf8") !== output) throw new Error("Coverage matrix is stale; review coverage.json and run npm run observability:matrix");
    console.log(`Observability contract verified: ${contract.routes.length} routes, ${contract.surfaces.length} other surfaces; telemetry remains planned.`);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
