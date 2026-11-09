import { describe, expect, it } from "vitest";

import { MODULE_IDS, MODULE_EXTENSION_CATALOG, isModuleRuntimeReady, type ModuleId } from "@/lib/modules";
import { AuthenticationError, ModuleUnavailableError, ValidationError } from "@/lib/server/errors";
import { subjectIdentityFromValidatedClaims } from "@/lib/server/households/identity";
import { assertHouseholdModuleAvailable, getInstalledModuleIds, resolveHouseholdModuleManifest, validateHouseholdModuleSelection } from "@/lib/server/households/module-policy";

describe("stable household identities", () => {
  const issuer = "https://identity.example.test/realms/monura";

  it("uses exact issuer/subject, not mutable username or email", () => {
    const first = subjectIdentityFromValidatedClaims({ iss: issuer, sub: "subject-A", preferred_username: "old", email: "old@example.test" }, issuer);
    const renamed = subjectIdentityFromValidatedClaims({ iss: issuer, sub: "subject-A", preferred_username: "new", email: "new@example.test" }, issuer);
    expect(first).toEqual({ issuer, subject: "subject-A" });
    expect(renamed).toEqual(first);
    expect(Object.isFrozen(first)).toBe(true);
    expect(subjectIdentityFromValidatedClaims({ iss: issuer, sub: "subject-B", preferred_username: "old" }, issuer)).not.toEqual(first);
  });

  it.each([
    {}, { iss: issuer }, { sub: "subject-A" }, { iss: `${issuer}/`, sub: "subject-A" },
    { iss: issuer, sub: "" }, { iss: issuer, sub: 42 }, { iss: issuer, sub: "a\nb" },
    { iss: issuer, sub: "x".repeat(256) }
  ])("rejects incomplete or mismatched subject identity: %j", claims => {
    expect(() => subjectIdentityFromValidatedClaims(claims, issuer)).toThrow(AuthenticationError);
  });
});

describe("household module availability", () => {
  it("separates installed built-ins from global enablement and protects the registry", () => {
    const installed = getInstalledModuleIds();
    expect(installed).toEqual(MODULE_IDS);
    installed.pop();
    expect(getInstalledModuleIds()).toEqual(MODULE_IDS);
  });

  it("validates assignments against actual installed modules and canonicalizes order", () => {
    expect(validateHouseholdModuleSelection(["planning", "pantry", "planning"])).toEqual(["pantry", "planning"]);
    expect(validateHouseholdModuleSelection([])).toEqual([]);
    for (const input of [undefined, null, "pantry", ["core"], ["PANTRY"], ["unknown"], [42], ["budget", "unknown"]]) {
      expect(() => validateHouseholdModuleSelection(input)).toThrow(ValidationError);
    }
    expect(() => validateHouseholdModuleSelection(["budget"], ["pantry"])).toThrow(ValidationError);
    expect(validateHouseholdModuleSelection(["pantry"], ["pantry"])).toEqual(["pantry"]);
  });

  it("gives separate households separate manifests and integrations", () => {
    const available = { globallyEnabled: MODULE_IDS };
    const a = resolveHouseholdModuleManifest(["pantry", "planning"], available);
    const b = resolveHouseholdModuleManifest(["budget", "vehicles"], available);
    expect(a.enabledModuleIds).toEqual(["pantry", "planning"]);
    expect(a.extensions.map(item => item.id)).toEqual(["pantry-planning"]);
    expect(b.enabledModuleIds).toEqual(["budget", "vehicles"]);
    expect(b.extensions).toEqual([]);
    expect(() => assertHouseholdModuleAvailable("pantry", ["budget", "vehicles"], available)).toThrow(ModuleUnavailableError);
  });

  it("does not implicitly assign newly installed modules", () => {
    expect(resolveHouseholdModuleManifest(["planning"], { installed: MODULE_IDS, globallyEnabled: MODULE_IDS }).enabledModuleIds).toEqual(["planning"]);
  });

  it("keeps missing/restored and globally disabled modules inaccessible without deleting assignments", () => {
    const assigned = ["pantry", "planning"];
    expect(resolveHouseholdModuleManifest(assigned, { installed: ["planning"], globallyEnabled: MODULE_IDS }).enabledModuleIds).toEqual(["planning"]);
    const disabled = resolveHouseholdModuleManifest(assigned, { globallyEnabled: ["planning"] });
    expect(disabled.enabledModuleIds).toEqual(["planning"]);
    expect(disabled.extensions).toEqual([]);
    expect(assigned).toEqual(["pantry", "planning"]);
    expect(() => assertHouseholdModuleAvailable("pantry", assigned, { globallyEnabled: ["planning"] })).toThrow(ModuleUnavailableError);
  });

  it("returns an empty manifest instead of falling back to global defaults", () => {
    const empty = { schemaVersion: 1, enabledModuleIds: [], modules: [], extensions: [], capabilities: [] };
    expect(resolveHouseholdModuleManifest([], { globallyEnabled: MODULE_IDS })).toEqual(empty);
    expect(resolveHouseholdModuleManifest(["uninstalled-future-module"], { globallyEnabled: MODULE_IDS })).toEqual(empty);
    expect(resolveHouseholdModuleManifest(["pantry"], { globallyEnabled: [] })).toEqual(empty);
    expect(resolveHouseholdModuleManifest(["pantry"], { installed: [], globallyEnabled: MODULE_IDS })).toEqual(empty);
  });

  it("enforces the intersection for every global/household selection including empty subsets", () => {
    const subsets: ModuleId[][] = Array.from({ length: 2 ** MODULE_IDS.length }, (_, mask) => MODULE_IDS.filter((_, index) => (mask & (1 << index)) !== 0));
    for (const globallyEnabled of subsets) {
      for (const assigned of subsets) {
        const manifest = resolveHouseholdModuleManifest(assigned, { globallyEnabled });
        const expected = MODULE_IDS.filter(id => globallyEnabled.includes(id) && assigned.includes(id) && isModuleRuntimeReady(id));
        expect(manifest.enabledModuleIds).toEqual(expected);
        expect(manifest.modules.map(item => item.id)).toEqual(expected);
        expect(manifest.extensions.map(row => row.id)).toEqual(MODULE_EXTENSION_CATALOG.filter(row => row.requiredModuleIds.every(id => expected.includes(id))).map(row => row.id));
      }
    }
  });
});
