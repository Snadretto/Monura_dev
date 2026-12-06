import { createServer } from "node:http";
import { readFile, mkdir, mkdtemp } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";
import { build } from "esbuild";

// Real browser/layout and captured-client checks for the staged frontend. API
// responses are synthetic fixtures; the module catalog is the production catalog. This is NOT a release
// server or a substitute for real PostgreSQL/Keycloak acceptance.
const root = fileURLToPath(new URL("../", import.meta.url));
if (Number(process.versions.node.split(".")[0]) !== 24) throw new Error("Use Node 24.");
await mkdir(path.join(root, "data"), { recursive: true });
const artifacts = await mkdtemp(path.join(root, "data", "recipes-ui-e2e-"));
const output = path.join(artifacts, "ui.js");
await build({ entryPoints: [path.join(root, "tests/e2e/recipes-ui/entry.tsx")], outfile: output,
  bundle: true, platform: "browser", format: "iife", target: "chrome120", jsx: "automatic",
  define: { "process.env.NODE_ENV": '"production"' },
  alias: { "next/dynamic": path.join(root, "tests/e2e/recipes-ui/dynamic.tsx") },
  logLevel: "silent" });
const assets = new Map([
  ["/brave-search-logo.svg", { type: "image/svg+xml", body: await readFile(path.join(root, "public/brave-search-logo.svg")) }],
  ["/ui.js", { type: "text/javascript", body: await readFile(output) }],
  ["/globals.css", { type: "text/css", body: await readFile(path.join(root, "app/globals.css")) }],
  ["/workspace.css", { type: "text/css", body: await readFile(path.join(root, "app/workspace.css")) }],
  ["/assets/monura_icon_dark.svg", { type: "image/svg+xml", body: await readFile(path.join(root, "public/assets/monura_icon_dark.svg")) }],
  ["/assets/monura_icon_light.svg", { type: "image/svg+xml", body: await readFile(path.join(root, "public/assets/monura_icon_light.svg")) }],
  ["/", { type: "text/html", body: Buffer.from('<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Recipes UI acceptance</title><link rel="stylesheet" href="/globals.css"><link rel="stylesheet" href="/workspace.css"></head><body><div id="root"></div><script src="/ui.js"></script></body></html>') }]
]);
const server = createServer((request, response) => {
  const asset = assets.get(request.url?.split("?")[0]);
  response.writeHead(asset ? 200 : 404, { "Content-Type": asset?.type || "text/plain", "Cache-Control": "no-store" });
  response.end(asset?.body || "No test fixture for this path.");
});
let browser;
function interrupt(signal) { browser?.kill(signal); }
process.on("SIGINT", interrupt); process.on("SIGTERM", interrupt);
try {
  await new Promise((resolve, reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", resolve); });
  const baseURL = `http://127.0.0.1:${server.address().port}`;
  console.log(`Private synthetic browser artifacts: ${path.relative(root, artifacts)}`);
  browser = spawn(process.execPath, ["node_modules/@playwright/test/cli.js", "test", "--config", "tests/e2e/recipes-ui/playwright.config.ts", ...process.argv.slice(2)],
    { cwd: root, env: { ...process.env, MONURA_RECIPES_UI_BASE_URL: baseURL, MONURA_RECIPES_UI_ARTIFACTS: artifacts }, stdio: "inherit" });
  process.exitCode = await new Promise((resolve, reject) => { browser.once("error", reject); browser.once("close", code => resolve(code ?? 1)); });
} finally {
  await new Promise(resolve => server.close(resolve));
  process.off("SIGINT", interrupt); process.off("SIGTERM", interrupt);
}
