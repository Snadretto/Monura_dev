import fs from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import {
  getEnabledModuleRegistry,
  getDefaultStats,
  getModuleSummaries,
  normalizeModuleId
} from "@/lib/client/helpers";
import { resolveEffectiveModuleManifest } from "@/lib/modules";

function readProjectFile(relativePath: string): string {
  return fs.readFileSync(path.join(process.cwd(), relativePath), "utf8");
}

describe("top-level module structure", () => {
  it("keeps alerts and zones inside the Pantry workspace", () => {
    const manifest = resolveEffectiveModuleManifest(["pantry", "planning", "budget"]);

    expect(getEnabledModuleRegistry(manifest.modules).map((module) => module.id)).toEqual([
      "home",
      "pantry",
      "planning",
      "budget"
    ]);
    expect(getModuleSummaries(getDefaultStats(), manifest.modules, true)).toHaveLength(4);
    expect(normalizeModuleId("alerts", manifest.enabledModuleIds)).toBe("pantry");
    expect(normalizeModuleId("zones", manifest.enabledModuleIds)).toBe("pantry");
  });

  it("keeps disabled modules out of navigation and normalizes their hashes to Home", () => {
    const manifest = resolveEffectiveModuleManifest(["planning"]);
    const summaries = getModuleSummaries(getDefaultStats(), manifest.modules);

    expect(getEnabledModuleRegistry(manifest.modules).map((module) => module.id)).toEqual([
      "home",
      "planning"
    ]);
    expect(summaries[0]).toMatchObject({
      id: "home",
      badge: "Core",
      meta: ["1 module", "secure workspace"]
    });
    expect(summaries[1]).toMatchObject({
      id: "planning",
      badge: "Lists",
      meta: ["shopping lists", "trip planning"]
    });
    expect(normalizeModuleId("pantry", manifest.enabledModuleIds)).toBe("home");
    expect(normalizeModuleId("alerts", manifest.enabledModuleIds)).toBe("home");
    expect(normalizeModuleId("zones", manifest.enabledModuleIds)).toBe("home");
    expect(normalizeModuleId("budget", manifest.enabledModuleIds)).toBe("home");
    expect(normalizeModuleId("planning", manifest.enabledModuleIds)).toBe("planning");
  });

  it("renders Pantry-owned inventory, alert, and zone views while retaining Planning expiry guidance", () => {
    const component = readProjectFile("components/monura-app.tsx");

    expect(component).toContain('aria-label="Pantry sections"');
    expect(component).toContain('data-pantry-section="inventory"');
    expect(component).toContain('data-pantry-section="zones"');
    expect(component).toContain("alerts={pantryAlerts.slice(0, 10)}");
    expect(component).toContain("<h2>Expiry timeline</h2>");
    expect(component).toContain('data-extension="pantry-planning"');
    expect(component).not.toContain('data-module="alerts"');
    expect(component).not.toContain('data-module="zones"');
  });

  it("gates module DOM and aggregate fetches with the effective manifest", () => {
    const component = readProjectFile("components/monura-app.tsx");

    expect(component).toContain("{pantryEnabled ? (");
    expect(component).toContain("{planningEnabled ? (");
    expect(component).toContain("{budgetEnabled ? (");
    expect(component).toContain("if (pantryEnabled) {");
    expect(component).toContain("if (planningEnabled) {");
    expect(component).toContain("initialManifest.enabledModuleIds");
  });

  it("canonicalizes runtime hashes through the enabled-module guard", () => {
    const component = readProjectFile("components/monura-app.tsx");

    expect(component).toContain(
      'setActiveModule(window.location.hash.slice(1) || "home");'
    );
    expect(component).not.toContain(
      'setActiveModule(window.location.hash.slice(1) || "home", { updateHash: false })'
    );
  });

  it("places the reusable item catalog directly below the Storage zones banner", () => {
    const component = readProjectFile("components/monura-app.tsx");
    const bannerPosition = component.indexOf("<h1>Storage zones</h1>");
    const catalogPosition = component.indexOf("<h2>Reusable item catalog</h2>");
    const zoneManagerPosition = component.indexOf('<div className="zone-manager-layout">');

    expect(bannerPosition).toBeGreaterThan(-1);
    expect(catalogPosition).toBeGreaterThan(bannerPosition);
    expect(zoneManagerPosition).toBeGreaterThan(catalogPosition);
  });
});
