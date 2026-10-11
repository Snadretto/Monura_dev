import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { createHouseholdApiClient } from "@/lib/client/api-client";
import { MonuraApp } from "@/components/monura-app";
import { ThemeProvider } from "@/components/theme-provider";
import { resolveEffectiveModuleManifest, type ModuleId } from "@/lib/modules";

const TEST_USER = {
  username: "module-tester",
  displayName: "Module Tester",
  email: "module-tester@example.com"
};

function renderShell(enabledModuleIds: ModuleId[]): string {
  return renderToStaticMarkup(
    <ThemeProvider><MonuraApp
      session={{ authenticated: true, user: TEST_USER, logoutUrl: "/auth/logout", households: [{id:"a",name:"Household A"}], activeHousehold: {id:"a",name:"Household A"}, contextRevision: "revision-a", csrfToken: "synthetic", isInstanceAdmin:false }}
      apiClient={createHouseholdApiClient({contextRevision:"revision-a",csrfToken:"synthetic"})}
      saving={false} onSelectHousehold={() => {}}
      manifest={resolveEffectiveModuleManifest(enabledModuleIds)}
    /></ThemeProvider>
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
