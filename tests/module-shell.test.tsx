import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { MonuraApp } from "@/components/monura-app";
import { resolveEffectiveModuleManifest, type ModuleId } from "@/lib/modules";

const TEST_USER = {
  username: "module-tester",
  displayName: "Module Tester",
  email: "module-tester@example.com"
};

function renderShell(enabledModuleIds: ModuleId[]): string {
  return renderToStaticMarkup(
    <MonuraApp
      initialUser={TEST_USER}
      initialManifest={resolveEffectiveModuleManifest(enabledModuleIds)}
    />
  );
}

describe("manifest-driven module shell", () => {
  it("does not expose disabled launchers or Pantry actions before client navigation", () => {
    const markup = renderShell(["planning"]);

    expect(markup).toContain('data-module-loading="navigation"');
    expect(markup).toContain(">Home</button>");
    expect(markup).toContain(">Planning</button>");
    expect(markup).not.toContain(">Pantry</button>");
    expect(markup).not.toContain(">Budget</button>");
    expect(markup).not.toContain(">Vehicles</button>");
    expect(markup).not.toContain('data-extension="pantry-planning"');
    expect(markup).not.toContain("Add pantry item");
  });

  it("advertises Pantry guidance only when the effective manifest enables the extension", () => {
    expect(renderShell(["pantry", "planning"])).toContain("Lists + Pantry");
    expect(renderShell(["pantry", "planning"])).toContain("restock guidance");
    expect(renderShell(["pantry"])).not.toContain("Lists + Pantry");
    expect(renderShell(["planning"])).not.toContain("Lists + Pantry");
  });
});
