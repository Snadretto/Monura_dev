import { describe, expect, it } from "vitest";
import { normalizeRecipesHandoverRequest, recipesPlanDigest } from "@/lib/server/core/operator-recipes-handover";
import { normalizeRecipesLifecycleRequest } from "@/lib/server/core/operator-recipes-lifecycle";
import { parseRecipesHandoverCommand } from "@/scripts/recipes-handover";

describe("explicit Recipes operator review boundary", () => {
  const householdId = "00000000-0000-4000-8000-000000000089";
  const input = { initialize: ["planning", "recipes"] as Array<"planning" | "recipes">, householdModuleChanges: [{ householdId, enableRecipes: false }], reason: "Explicit preservation" };
  it("requires an explicit household choice rather than inferring a grant from data", () => {
    expect(normalizeRecipesHandoverRequest({ ...input, householdModuleChanges: [] }).householdModuleChanges).toEqual([]);
    expect(normalizeRecipesHandoverRequest(input).householdModuleChanges).toEqual([{ householdId, enableRecipes: false }]);
    expect(() => normalizeRecipesHandoverRequest({ ...input, householdModuleChanges: [...input.householdModuleChanges, ...input.householdModuleChanges] })).toThrow("Duplicate");
    expect(() => normalizeRecipesHandoverRequest({ ...input, membership: true } as never)).toThrow("explicit initialization");
    expect(() => normalizeRecipesHandoverRequest({ ...input, initialize: ["core"] } as never)).toThrow();
  });
  it("binds timestamps and content while canonicalizing JSONB key order for resumption", () => {
    const date = new Date("2026-11-08T12:00:00Z");
    expect(recipesPlanDigest({ request: input, date })).toBe(recipesPlanDigest(JSON.parse(JSON.stringify({ date, request: input }))));
    expect(recipesPlanDigest({ date })).not.toBe(recipesPlanDigest({ date: new Date("2026-11-08T12:00:01Z") }));
    expect(recipesPlanDigest({ rowCount: 1, content: "original" })).not.toBe(recipesPlanDigest({ rowCount: 1, content: "changed" }));
  });
  it("accepts only the two explicit extracted lifecycle owners", () => {
    expect(normalizeRecipesLifecycleRequest({ moduleId: "recipes", operation: "purge", reason: "Reviewed exact owner" }).moduleId).toBe("recipes");
    expect(() => normalizeRecipesLifecycleRequest({ moduleId: "core", operation: "purge", reason: "Invalid" } as never)).toThrow();
    expect(() => normalizeRecipesLifecycleRequest({ moduleId: "planning", operation: "purge", reason: "" })).toThrow();
  });
  it("requires a reviewed hash, complete backup paths and stopped-writer attestation on every apply", () => {
    for (const action of ["plan", "lifecycle-plan"]) expect(parseRecipesHandoverCommand([action]).action).toBe(action);
    for (const action of ["apply", "lifecycle-apply"]) {
      const args = [action, "a".repeat(64), "/synthetic-backup", "/synthetic-config.env", "--writers-stopped"];
      expect(parseRecipesHandoverCommand(args).action).toBe(action);
      expect(() => parseRecipesHandoverCommand(args.slice(0, 4))).toThrow("Usage");
      expect(() => parseRecipesHandoverCommand([action, "bad-hash", ...args.slice(2)])).toThrow("Usage");
    }
  });
});
