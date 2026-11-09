import { defineConfig, devices } from "@playwright/test";

if (!process.env.MONURA_RECIPES_UI_BASE_URL || !process.env.MONURA_RECIPES_UI_ARTIFACTS) {
  throw new Error("Use npm run test:recipes:browser for the isolated component harness.");
}
export default defineConfig({
  testDir: ".", testMatch: "*.browser.ts", fullyParallel: false, workers: 1, retries: 0,
  timeout: 45_000, expect: { timeout: 10_000 },
  outputDir: `${process.env.MONURA_RECIPES_UI_ARTIFACTS}/browser`,
  reporter: [["list"], ["json", { outputFile: `${process.env.MONURA_RECIPES_UI_ARTIFACTS}/results.json` }]],
  use: { baseURL: process.env.MONURA_RECIPES_UI_BASE_URL, locale: "en-US", trace: "retain-on-failure", screenshot: "only-on-failure" },
  projects: [
    { name: "desktop-light", use: { ...devices["Desktop Chrome"], colorScheme: "light" } },
    { name: "mobile-dark", use: { ...devices["Pixel 5"], colorScheme: "dark" } }
  ]
});
