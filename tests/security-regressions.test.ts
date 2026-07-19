import { readFileSync } from "node:fs";
import path from "node:path";

import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

import {
  shouldUseSecureCookies,
  validateProductionSecurityConfig
} from "@/lib/server/config";
import { buildDatabasePoolConfig } from "@/lib/server/db";
import { ValidationError } from "@/lib/server/errors";
import { handleRouteError } from "@/lib/server/http";

function readRepositoryFile(filePath: string): string {
  return readFileSync(path.resolve(process.cwd(), filePath), "utf8");
}

const originalEnabledModules = process.env.MONURA_ENABLED_MODULES;

afterAll(() => {
  if (originalEnabledModules === undefined) {
    delete process.env.MONURA_ENABLED_MODULES;
  } else {
    process.env.MONURA_ENABLED_MODULES = originalEnabledModules;
  }
});

describe.each([
  ["single-module", "planning"],
  ["all-modules", "pantry,planning,budget,vehicles"]
])("security regressions in %s mode", (_label, enabledModules) => {
  beforeEach(() => {
    process.env.MONURA_ENABLED_MODULES = enabledModules;
  });

  it("rejects insecure production OIDC endpoints and always secures production cookies", () => {
    expect(() =>
      validateProductionSecurityConfig(
        "production",
        "http://keycloak.example.com",
        "https://monura.example.com/auth/callback"
      )
    ).toThrow("MONURA_KEYCLOAK_URL");
    expect(() =>
      validateProductionSecurityConfig(
        "production",
        "https://keycloak.example.com",
        "http://monura.example.com/auth/callback"
      )
    ).toThrow("MONURA_KEYCLOAK_REDIRECT_URI");
    expect(() =>
      validateProductionSecurityConfig(
        "production",
        "https://keycloak.example.com",
        "https://monura.example.com/auth/callback"
      )
    ).not.toThrow();

    expect(shouldUseSecureCookies("production", "http://localhost/auth/callback")).toBe(true);
    expect(shouldUseSecureCookies("development", "http://localhost/auth/callback")).toBe(false);
  });

  it("validates PostgreSQL certificates unless TLS is explicitly disabled", () => {
    expect(buildDatabasePoolConfig("", "verify-full").ssl).toEqual({
      rejectUnauthorized: true
    });
    expect(buildDatabasePoolConfig("", "disable").ssl).toBe(false);
    expect(() => buildDatabasePoolConfig("", "prefer")).toThrow("MONURA_DB_SSLMODE");
    expect(() =>
      buildDatabasePoolConfig(
        "postgresql://monura:secret@db.example.com/monura?sslmode=no-verify"
      )
    ).toThrow("sslmode");
    expect(() =>
      buildDatabasePoolConfig(
        "postgresql://monura:secret@db.example.com/monura?ssl=no-verify"
      )
    ).toThrow("sslmode=verify-full");
  });

  it("returns generic 500 responses while preserving validated 4xx errors", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const internalResponse = handleRouteError(new Error("relation budget_settings is missing"));
    const validationResponse = handleRouteError(new ValidationError("Invalid field."));

    expect(internalResponse.status).toBe(500);
    expect(await internalResponse.json()).toEqual({ error: "Internal server error." });
    expect(validationResponse.status).toBe(400);
    expect(await validationResponse.json()).toEqual({ error: "Invalid field." });
    expect(log).toHaveBeenCalledOnce();

    log.mockRestore();
  });

  it("ships hardened browser headers and no public demo credentials", () => {
    const nextConfig = readRepositoryFile("next.config.mjs");
    const dockerfile = readRepositoryFile("Dockerfile");
    const runtimeValidator = readRepositoryFile("scripts/validate-runtime-config.mjs");
    const login = readRepositoryFile("components/login-preview.tsx");
    const realm = JSON.parse(readRepositoryFile("keycloak/realm/monura-realm.json")) as {
      sslRequired?: string;
      clients?: Array<{
        baseUrl?: string;
        rootUrl?: string;
        redirectUris?: string[];
        webOrigins?: string[];
      }>;
      users?: unknown[];
    };

    expect(nextConfig).toContain("Content-Security-Policy");
    expect(nextConfig).toContain("Strict-Transport-Security");
    expect(nextConfig).toContain("X-Frame-Options");
    expect(nextConfig).toContain("X-Content-Type-Options");
    expect(nextConfig).toContain("Referrer-Policy");
    expect(dockerfile).toContain('CMD ["node", "scripts/start-standalone.mjs"]');
    expect(runtimeValidator).toContain('requireHttpsUrl("MONURA_KEYCLOAK_URL"');
    expect(runtimeValidator).toContain('"MONURA_KEYCLOAK_REDIRECT_URI"');
    expect(login).not.toContain(["monura", "demo"].join("-"));
    expect(realm.sslRequired).toBe("external");
    expect(realm.users).toEqual([]);

    const clientUrls = [
      realm.clients?.[0]?.baseUrl,
      realm.clients?.[0]?.rootUrl,
      ...(realm.clients?.[0]?.redirectUris || []),
      ...(realm.clients?.[0]?.webOrigins || [])
    ];
    expect(clientUrls.every((url) => url?.startsWith("https://"))).toBe(true);
  });
});
