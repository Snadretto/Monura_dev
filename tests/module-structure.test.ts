import fs from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import {
  getEnabledModuleRegistry,
  getModuleSummaries,
  normalizeModuleId
} from "@/lib/client/shell-navigation";
import { resolveEffectiveModuleManifest } from "@/lib/modules";

function readProjectFile(relativePath: string): string {
  return fs.readFileSync(path.join(process.cwd(), relativePath), "utf8");
}

describe("top-level module structure", () => {
  it("keeps alerts and zones inside the Pantry workspace", () => {
    const manifest = resolveEffectiveModuleManifest(["pantry", "planning", "budget", "vehicles"]);

    expect(getEnabledModuleRegistry(manifest.modules).map((module) => module.id)).toEqual([
      "home",
      "pantry",
      "planning",
      "budget",
      "vehicles"
    ]);
    expect(getModuleSummaries(manifest.modules, true)).toHaveLength(5);
    expect(normalizeModuleId("alerts", manifest.enabledModuleIds)).toBe("pantry");
    expect(normalizeModuleId("zones", manifest.enabledModuleIds)).toBe("pantry");
  });

  it("keeps disabled modules out of navigation and normalizes their hashes to Home", () => {
    const manifest = resolveEffectiveModuleManifest(["planning"]);
    const summaries = getModuleSummaries(manifest.modules);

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
    expect(normalizeModuleId("vehicles", manifest.enabledModuleIds)).toBe("home");
    expect(normalizeModuleId("planning", manifest.enabledModuleIds)).toBe("planning");
  });

  it("renders Pantry-owned inventory, alert, and zone views while retaining Planning expiry guidance", () => {
    const pantry = readProjectFile("components/modules/pantry/pantry-app.tsx");
    const extension = readProjectFile(
      "components/modules/pantry/pantry-planning-extension.tsx"
    );

    expect(pantry).toContain('aria-label="Pantry sections"');
    expect(pantry).toContain('data-pantry-section="inventory"');
    expect(pantry).toContain('data-pantry-section="zones"');
    expect(pantry).toContain("alerts={pantryAlerts.slice(0, 10)}");
    expect(extension).toContain("<h2>Expiry timeline</h2>");
    expect(extension).toContain('data-extension="pantry-planning"');
    expect(pantry).not.toContain('data-module="alerts"');
    expect(pantry).not.toContain('data-module="zones"');
  });

  it("keeps core and module request ownership in separate component entries", () => {
    const shell = readProjectFile("components/household-workspace.tsx");
    const host = readProjectFile("components/modules/module-host.tsx");
    const pantry = readProjectFile("components/modules/pantry/pantry-app.tsx");
    const planning = readProjectFile("components/modules/planning/planning-app.tsx");
    const vehicles = readProjectFile("components/modules/vehicles/vehicles-app.tsx");
    const extension = readProjectFile(
      "components/modules/pantry/pantry-planning-extension.tsx"
    );

    expect(shell).toContain('requestJson<HouseholdSessionPayload>("/api/session"');
    expect(shell).toContain('<EffectiveModuleManifest>("/api/modules")');
    expect(shell).not.toMatch(/\/api\/(?:items|zones|overview|shopping|budget|pantry-standard-items)/);
    expect(host).toContain('extension.id === "pantry-planning"');
    expect(host).toContain('moduleLabel="Pantry guidance"');
    expect(host.indexOf('moduleLabel="Pantry guidance"')).toBeLessThan(
      host.indexOf("<PantryPlanningExtension apiClient={apiClient} />")
    );
    expect(pantry).toMatch(/\/api\/(?:items|zones|overview|pantry-standard-items)/);
    expect(pantry).not.toMatch(/\/api\/(?:shopping|budget)/);
    expect(planning).toMatch(/\/api\/shopping-/);
    expect(planning).not.toMatch(/\/api\/(?:items|zones|overview|budget|pantry-standard-items)/);
    expect(vehicles).toContain('"/api/vehicles"');
    expect(vehicles).not.toMatch(/\/api\/(?:items|zones|overview|shopping|budget|pantry-standard-items)/);
    expect(extension).toContain('apiClient<{ items: PantryItem[] }>("/api/items"');
    expect(extension).not.toMatch(/\/api\/(?:shopping|budget)/);
  });

  it("canonicalizes runtime hashes through the enabled-module guard", () => {
    const component = readProjectFile("components/monura-app.tsx");

    expect(component).toContain('window.location.hash.slice(1) || "home"');
    expect(component).toContain("normalizeModuleId(");
    expect(component).toContain("replaceHash(normalizedModuleId);");
    expect(component).toContain('window.addEventListener("hashchange", synchronizeHash)');
  });

  it("places the reusable item catalog directly below the Storage zones banner", () => {
    const component = readProjectFile("components/modules/pantry/pantry-app.tsx");
    const bannerPosition = component.indexOf("<h1>Storage zones</h1>");
    const catalogPosition = component.indexOf("<h2>Reusable item catalog</h2>");
    const zoneManagerPosition = component.indexOf('<div className="zone-manager-layout">');

    expect(bannerPosition).toBeGreaterThan(-1);
    expect(catalogPosition).toBeGreaterThan(bannerPosition);
    expect(zoneManagerPosition).toBeGreaterThan(catalogPosition);
  });
});
