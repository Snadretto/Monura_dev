import { spawnSync } from "node:child_process";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import {
  MODULE_IDS,
  parseEnabledModuleIds,
  resolveEffectiveModuleManifest
} from "@/lib/modules";
import {
  getEffectiveModuleManifest,
  getEnabledModuleIds,
  isModuleEnabled,
  validateRuntimeModuleConfig
} from "@/lib/server/module-config";

const originalEnabledModules = process.env.MONURA_ENABLED_MODULES;
const MODULE_SELECTIONS = Array.from(
  { length: 2 ** MODULE_IDS.length - 1 },
  (_, maskIndex) =>
    MODULE_IDS.filter((_, index) => ((maskIndex + 1) & (1 << index)) !== 0).join(",")
);

afterEach(() => {
  if (originalEnabledModules === undefined) {
    delete process.env.MONURA_ENABLED_MODULES;
  } else {
    process.env.MONURA_ENABLED_MODULES = originalEnabledModules;
  }
});

describe("module configuration parser", () => {
  it("keeps the pre-Vehicles legacy default when the setting is absent", () => {
    expect(parseEnabledModuleIds(undefined)).toEqual(["pantry", "planning", "budget"]);
    expect(MODULE_IDS).toEqual(["pantry", "planning", "budget", "vehicles", "recipes"]);
  });

  it("trims, lowercases, deduplicates, and restores catalog order", () => {
    expect(parseEnabledModuleIds(" Vehicles, Budget, planning, PANTRY, budget ")).toEqual([
      "pantry",
      "planning",
      "budget",
      "vehicles"
    ]);
    expect(parseEnabledModuleIds(" BUDGET ")).toEqual(["budget"]);
  });

  it.each(["", "   ", ",", "pantry,", ",pantry", "pantry,,budget"])(
    "rejects an explicitly empty selection or token: %j",
    (rawValue) => {
      expect(() => parseEnabledModuleIds(rawValue)).toThrow("MONURA_ENABLED_MODULES");
    }
  );

  it("rejects unknown module names without accepting partial matches", () => {
    expect(() => parseEnabledModuleIds("pantry,unknown")).toThrow("unknown module: unknown");
    expect(() => parseEnabledModuleIds("plan")).toThrow("unknown module: plan");
  });
});

describe("effective module manifest", () => {
  it("returns only enabled module manifests and namespaced capabilities", () => {
    const manifest = resolveEffectiveModuleManifest(["planning"]);

    expect(manifest).toEqual({
      schemaVersion: 1,
      enabledModuleIds: ["planning"],
      modules: [
        {
          id: "planning",
          label: "Planning",
          metadata: {
            symbol: "PL",
            caption: "Shopping lists",
            description: "Create and maintain shopping lists independently of Pantry.",
            href: "/#planning"
          },
          capabilities: ["planning.shopping-lists"]
        }
      ],
      extensions: [],
      capabilities: ["planning.shopping-lists"]
    });
    expect(JSON.parse(JSON.stringify(manifest))).toEqual(manifest);
  });

  it.each([
    { enabled: ["pantry"] as const, active: false },
    { enabled: ["planning"] as const, active: false },
    { enabled: ["budget"] as const, active: false },
    { enabled: ["pantry", "budget"] as const, active: false },
    { enabled: ["planning", "budget"] as const, active: false },
    { enabled: ["planning", "pantry"] as const, active: true },
    { enabled: ["budget", "planning", "pantry"] as const, active: true }
  ])(
    "derives the Pantry-owned Planning extension for $enabled only when both are enabled",
    ({ enabled, active }) => {
      const manifest = resolveEffectiveModuleManifest(enabled);
      expect(manifest.extensions.map((extension) => extension.id)).toEqual(
        active ? ["pantry-planning"] : []
      );

      if (active) {
        expect(manifest.extensions[0]).toMatchObject({
          ownerModuleId: "pantry",
          hostModuleId: "planning",
          requiredModuleIds: ["pantry", "planning"]
        });
      }
    }
  );

  it("canonicalizes resolver input and does not mutate the catalog", () => {
    const selected = ["budget", "pantry"] as const;
    const firstManifest = resolveEffectiveModuleManifest(selected);
    firstManifest.modules[0].label = "Changed by a caller";
    firstManifest.enabledModuleIds.reverse();

    const secondManifest = resolveEffectiveModuleManifest(selected);
    expect(secondManifest.enabledModuleIds).toEqual(["pantry", "budget"]);
    expect(secondManifest.modules[0].label).toBe("Pantry");
  });
});

describe("runtime module configuration", () => {
  it.each(MODULE_SELECTIONS)("accepts %s in the standalone production pre-start validator", (enabledModules) => {
    const result = spawnSync(process.execPath, ["scripts/validate-runtime-config.mjs"], {
      cwd: path.resolve(process.cwd()),
      env: {
        ...process.env,
        MONURA_ENABLED_MODULES: enabledModules,
        MONURA_KEYCLOAK_URL: "https://keycloak.example.com",
        MONURA_KEYCLOAK_REDIRECT_URI: "https://monura.example.com/auth/callback"
      },
      encoding: "utf8"
    });

    expect(result.status, result.stderr).toBe(0);
  });

  it("reads the deployment environment as the authoritative module selection", () => {
    process.env.MONURA_ENABLED_MODULES = "budget, planning";

    expect(getEnabledModuleIds()).toEqual(["planning", "budget"]);
    expect(getEffectiveModuleManifest().enabledModuleIds).toEqual(["planning", "budget"]);
    expect(isModuleEnabled("planning")).toBe(true);
    expect(isModuleEnabled("pantry")).toBe(false);
    expect(validateRuntimeModuleConfig().enabledModuleIds).toEqual(["planning", "budget"]);
  });

  it("recomputes integrations across enable and disable transitions without stored state", () => {
    const readExtensions = () =>
      getEffectiveModuleManifest().extensions.map((extension) => extension.id);

    process.env.MONURA_ENABLED_MODULES = "planning";
    expect(readExtensions()).toEqual([]);

    process.env.MONURA_ENABLED_MODULES = "planning,budget";
    expect(readExtensions()).toEqual([]);

    process.env.MONURA_ENABLED_MODULES = "pantry,budget";
    expect(readExtensions()).toEqual([]);

    process.env.MONURA_ENABLED_MODULES = "budget,planning,pantry";
    expect(readExtensions()).toEqual(["pantry-planning"]);

    process.env.MONURA_ENABLED_MODULES = "planning,budget";
    expect(readExtensions()).toEqual([]);
  });

  it("makes the standalone pre-start validator fail on invalid module configuration", () => {
    const result = spawnSync(process.execPath, ["scripts/validate-runtime-config.mjs"], {
      cwd: path.resolve(process.cwd()),
      env: {
        ...process.env,
        MONURA_ENABLED_MODULES: "pantry,not-a-module",
        MONURA_KEYCLOAK_URL: "https://keycloak.example.com",
        MONURA_KEYCLOAK_REDIRECT_URI: "https://monura.example.com/auth/callback"
      },
      encoding: "utf8"
    });

    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain("MONURA_ENABLED_MODULES");
    expect(result.stderr).toContain("not-a-module");
  });
});
