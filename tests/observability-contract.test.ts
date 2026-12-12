import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { discoverEntrypoints, renderCoverage, validateContract } from "../scripts/check-observability.mjs";
import coverage from "../docs/observability/coverage.json";

const root = process.cwd();
const inventory = discoverEntrypoints(root);
const fixtures: string[] = [];
afterEach(() => fixtures.splice(0).forEach(directory => rmSync(directory, { recursive: true, force: true })));
function fixture(files: Record<string, string>) {
  const directory = mkdtempSync(path.join(os.tmpdir(), "monura-observability-"));
  fixtures.push(directory);
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(directory, file)), { recursive: true });
    writeFileSync(path.join(directory, file), text);
  }
  return directory;
}

describe("observability inventory gate", () => {
  it("covers the production catalog, actual exports and reviewed non-HTTP surfaces with a current matrix", () => {
    expect(validateContract(root, coverage, inventory)).toEqual([]);
    expect(readFileSync(path.join(root, "docs/observability/coverage.md"), "utf8")).toBe(renderCoverage(coverage));
  });

  it("rejects a new route instead of auto-populating or silently ignoring it", () => {
    const changed = structuredClone(inventory);
    changed.routes.push({ file: "app/api/unreviewed/route.ts", methods: ["GET"] });
    expect(validateContract(root, coverage, changed)).toContain("Unmapped active route: app/api/unreviewed/route.ts");
  });

  it("rejects new HTTP methods, including aliases on an existing route", () => {
    const changed = structuredClone(inventory);
    const route = changed.routes.find(row => row.file === "app/api/health/route.ts")!;
    route.methods.push("POST");
    expect(validateContract(root, coverage, changed)).toContain("HTTP method drift: app/api/health/route.ts");
  });

  it("rejects deleted routes and newly exposed pages or operational commands", () => {
    const changed = structuredClone(inventory);
    const deleted = changed.routes.shift()!;
    changed.pages.push("app/new-page/page.tsx");
    changed.jobs.push("scripts/new-production-job.mjs");
    expect(validateContract(root, coverage, changed)).toEqual(expect.arrayContaining([
      `Stale route: ${deleted.file}`,
      "Unmapped page: app/new-page/page.tsx",
      "Unmapped operational/tooling entry: scripts/new-production-job.mjs"
    ]));
  });

  it("rejects mismatched canonical aliases rather than attributing Recipes traffic to Planning", () => {
    const changed = structuredClone(coverage);
    const alias = changed.routes.find(row => "aliasOf" in row)!;
    alias.owner = "planning";
    expect(validateContract(root, changed, inventory).some(error => error.startsWith("Invalid canonical alias:"))).toBe(true);
    const sourceChange = structuredClone(inventory);
    sourceChange.routes.find(row => row.aliasOf)!.aliasOf = "app/api/health/route.ts";
    expect(validateContract(root, coverage, sourceChange).some(error => error.startsWith("Canonical alias drift:"))).toBe(true);
  });

  it("rejects missing measurements, stale evidence and unknown owner/action definitions", () => {
    const changed = structuredClone(coverage);
    changed.routes[0].profile = "not-defined";
    changed.routes[0].methods = { GET: "core.directory.unclassified" } as typeof changed.routes[0]["methods"];
    changed.surfaces[0].evidence = ["tests/missing-contract.test.ts"];
    expect(validateContract(root, changed, inventory)).toEqual(expect.arrayContaining([
      `Missing route owner/profile: ${changed.routes[0].file}`,
      `Invalid method/action: ${changed.routes[0].file} GET`,
      `Missing surface source/evidence/measurement: ${changed.surfaces[0].id}`
    ]));
  });

  it("rejects identity labels, unbounded series and profiles claiming installed telemetry", () => {
    const changed = structuredClone(coverage);
    changed.signals["http.requests"].labels.push("user_id");
    changed.signals["sql.calls"].maxSeries = 5001;
    changed.profiles.api.state = "verified";
    expect(validateContract(root, changed, inventory)).toEqual(expect.arrayContaining([
      "Invalid signal/privacy/cardinality definition: http.requests",
      "Invalid signal/privacy/cardinality definition: sql.calls",
      "Invalid planned measurement profile: api"
    ]));
  });

  it("requires explicit stable bindings for UI actions that have no HTTP request", () => {
    const changed = structuredClone(coverage);
    const browser = changed.surfaces.find(row => row.profile === "browser")!;
    browser.actions = [];
    expect(validateContract(root, changed, inventory)).toContain(`Missing/invalid UI action mapping: ${browser.id}`);
  });

  it("parses functions, variable handlers, local/external aliases, JS and type-only exports without running application code", () => {
    const directory = fixture({
      "app/api/direct/route.ts": `
        throw new Error("never execute the application");
        // export async function DELETE() {}
        async function POST() {}
        export async function GET() {}
        export const PATCH = () => null;
        export { PATCH as PUT };
        export type { POST as OPTIONS };
      `,
      "app/api/alias/route.ts": 'export { GET } from "@/app/api/direct/route";',
      "app/api/other/route.mjs": "export const OPTIONS = () => null;",
      "app/other/page.jsx": "export default function Page() {}"
    });
    expect(discoverEntrypoints(directory)).toEqual({
      routes: [
        { file: "app/api/alias/route.ts", methods: ["GET"], aliasOf: "app/api/direct/route.ts" },
        { file: "app/api/direct/route.ts", methods: ["GET", "PATCH", "PUT"] },
        { file: "app/api/other/route.mjs", methods: ["OPTIONS"] }
      ], pages: ["app/other/page.jsx"], jobs: []
    });
  });

  it("fails closed on wildcard route re-exports whose HTTP surface is not explicit", () => {
    const directory = fixture({ "app/api/hidden/route.ts": 'export * from "./handlers";' });
    expect(() => discoverEntrypoints(directory)).toThrow("Unbounded route re-export");
  });

  it("returns a clear failure for an invalid manifest schema", () => {
    expect(validateContract(root, { schemaVersion: 99 }, inventory)).toEqual(["Invalid observability contract schema"]);
  });

  it.each(["routes", "surfaces"])("rejects a malformed %s row with a diagnostic rather than a property-access crash", key => {
    const changed: Record<string, unknown> = structuredClone(coverage);
    changed[key] = [null];
    expect(validateContract(root, changed, inventory)).toContain(key === "routes" ? "Invalid route row" : "Invalid surface row");
  });
});
