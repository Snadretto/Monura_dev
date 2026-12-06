import path from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: {
      "@": path.resolve(__dirname)
    }
  },
  test: {
    // Only the active root app: local Docker release copies under data/ can
    // contain their own tests and must never be collected as this checkout.
    include: ["tests/**/*.test.{ts,tsx}"],
    environment: "node",
    exclude: ["**/node_modules/**", "**/.git/**", "tests/e2e/**"]
  }
});
