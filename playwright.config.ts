import { defineConfig, devices } from "@playwright/test";

// Start through npm run test:e2e: the runner owns isolated infrastructure and fixtures.
if (!process.env.MONURA_E2E_FIXTURE || !process.env.MONURA_E2E_BASE_URL) {
  throw new Error("Use npm run test:e2e; never run household acceptance against an existing installation.");
}

export default defineConfig({
  testDir: "./tests/e2e",
  testMatch: process.env.MONURA_E2E_RESTORE_CHECK ? "**/recipes-restored.browser.ts" : "**/*.spec.ts",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 60_000,
  expect: { timeout: 15_000 },
  outputDir: `${process.env.MONURA_E2E_ARTIFACTS}/${process.env.MONURA_E2E_RESTORE_CHECK ? "browser-restored" : process.env.MONURA_E2E_PROJECT ? `browser-${process.env.MONURA_E2E_PROJECT}` : "browser"}`,
  reporter: [["list"], ["json", { outputFile: `${process.env.MONURA_E2E_ARTIFACTS}/${process.env.MONURA_E2E_RESTORE_CHECK ? "results-restored.json" : process.env.MONURA_E2E_PROJECT ? `results-${process.env.MONURA_E2E_PROJECT}.json` : "results.json"}` }]],
  use: {
    baseURL: process.env.MONURA_E2E_BASE_URL,
    locale: "en-US",
    trace: "retain-on-failure",
    screenshot: "only-on-failure"
  },
  projects: [
    { name: "desktop-light", use: { ...devices["Desktop Chrome"], colorScheme: "light" } },
    { name: "mobile-dark", testIgnore: "**/api-boundaries.spec.ts", use: { ...devices["Pixel 5"], colorScheme: "dark" } }
  ]
});
