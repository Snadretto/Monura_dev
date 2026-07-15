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
  it("does not render disabled module workspaces, launchers, or Pantry actions", () => {
    const markup = renderShell(["planning"]);

    expect(markup).toContain('data-module="home"');
    expect(markup).toContain('data-module="planning"');
    expect(markup).not.toContain('data-module="pantry"');
    expect(markup).not.toContain('data-module="budget"');
    expect(markup).not.toContain('data-extension="pantry-planning"');
    expect(markup).not.toContain("Add pantry item");
  });

  it("renders the Pantry-owned Planning extension only when the manifest enables it", () => {
    expect(renderShell(["pantry", "planning"])).toContain(
      'data-extension="pantry-planning"'
    );
    expect(renderShell(["pantry"])).not.toContain('data-extension="pantry-planning"');
    expect(renderShell(["planning"])).not.toContain('data-extension="pantry-planning"');
  });
});
