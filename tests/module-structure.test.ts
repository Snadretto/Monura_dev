import fs from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import {
  getDefaultStats,
  getModuleSummaries,
  moduleRegistry,
  normalizeModuleId
} from "@/lib/client/helpers";

function readProjectFile(relativePath: string): string {
  return fs.readFileSync(path.join(process.cwd(), relativePath), "utf8");
}

describe("top-level module structure", () => {
  it("keeps alerts and zones inside the Pantry workspace", () => {
    expect(moduleRegistry.map((module) => module.id)).toEqual([
      "home",
      "pantry",
      "planning",
      "budget"
    ]);
    expect(getModuleSummaries(getDefaultStats())).toHaveLength(4);
    expect(normalizeModuleId("alerts")).toBe("pantry");
    expect(normalizeModuleId("zones")).toBe("pantry");
  });

  it("renders Pantry-owned inventory, alert, and zone views while retaining Planning expiry guidance", () => {
    const component = readProjectFile("components/monura-app.tsx");

    expect(component).toContain('aria-label="Pantry sections"');
    expect(component).toContain('data-pantry-section="inventory"');
    expect(component).toContain('data-pantry-section="zones"');
    expect(component).toContain("alerts={pantryAlerts.slice(0, 10)}");
    expect(component).toContain("<h2>Expiry timeline</h2>");
    expect(component).not.toContain('data-module="alerts"');
    expect(component).not.toContain('data-module="zones"');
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
