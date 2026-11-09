// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import React from "react";
import { cleanup, render } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { ModuleHost } from "@/components/modules/module-host";
import { getEnabledModuleRegistry, getModuleSummaries, normalizeModuleId } from "@/lib/client/shell-navigation";
import type { PublicModuleManifest } from "@/lib/modules";

afterEach(cleanup);
it("does not mount unassigned Recipes while making explicitly assigned Recipes navigable", () => {
  const module: PublicModuleManifest = { id: "recipes", label: "Recipes", metadata: { symbol: "RC", caption: "Recipes", description: "Synthetic", href: "/#recipes" }, capabilities: ["recipes.recipe-book"] };
  const apiClient = vi.fn(), noChange = vi.fn();
  const { container } = render(<ModuleHost activeModule="recipes" apiClient={apiClient} initialUser={{ username: "synthetic", displayName: "Synthetic", email: "synthetic@example.invalid" }}
    manifest={{ schemaVersion: 1, enabledModuleIds: [], modules: [], extensions: [], capabilities: module.capabilities }}
    pantrySection="inventory" pantryOpenItemRequest={null} onPantryOpenItemRequestHandled={noChange} onPantrySectionChange={noChange} />);
  expect(container).toBeEmptyDOMElement(); expect(apiClient).not.toHaveBeenCalled();
  expect(getEnabledModuleRegistry([module]).map(row => row.id)).toEqual(["home", "recipes"]);
  expect(getModuleSummaries([module])[0].meta[0]).toBe("1 module");
  expect(normalizeModuleId("recipes", [])).toBe("home");
  expect(normalizeModuleId("recipes", ["recipes"])).toBe("recipes");
});
