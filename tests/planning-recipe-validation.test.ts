import { describe, expect, it } from "vitest";
import {
  expectedRevision, planningId, recipeSearchFilters, validateRecipeInput, validateRecipeUpdate
} from "@/lib/server/modules/planning/recipe-validation";

const ingredientId = "00000000-0000-4000-8000-000000000001";
const recipe = () => ({ title: "Rice", base_servings: "2", instructions: "Cook slowly.", source_url: null,
  ingredients: [{ ingredient_id: ingredientId, quantity: "300", unit: "g", note: "" }] });

describe("recipe API validation", () => {
  it("normalizes decimal strings and known units without changing meaning", () => {
    const payload = recipe();
    payload.base_servings = "002.500";
    payload.ingredients[0].quantity = "000.500";
    payload.ingredients[0].unit = " KG ";
    expect(validateRecipeInput(payload)).toMatchObject({ base_servings: "2.5", ingredients: [{ quantity: "0.5", unit: "kg" }] });
  });

  it("keeps unquantified ingredients as explicit notes", () => {
    expect(validateRecipeInput({ ...recipe(), ingredients: [{ ingredient_id: ingredientId, quantity: null, unit: null, note: "to taste" }] }))
      .toMatchObject({ ingredients: [{ quantity: null, unit: null, note: "to taste" }] });
  });

  it.each([0, null, "0", "-1", "0.0001", "1e3", "1,5", "1000.001", "", true])("rejects invalid portions %j", value => {
    expect(() => validateRecipeInput({ ...recipe(), base_servings: value })).toThrow();
  });

  it.each([0, null, "0", "-1", "1.0001", "1000000.001", true, "Infinity", ""]) ("rejects invalid measured quantities %j", value => {
    const payload = recipe();
    expect(() => validateRecipeInput({ ...payload, ingredients: [{ ...payload.ingredients[0], quantity: value }] })).toThrow();
  });

  it.each([
    { quantity: null, unit: "g", note: "to taste" },
    { quantity: null, unit: null, note: "" },
    { quantity: "1", unit: null },
    { quantity: "1", unit: "pack" },
    { quantity: "1", unit: "g", note: null },
    { note: "to taste" },
    { quantity: "1", unit: "g", household_id: ingredientId }
  ])("rejects ambiguous or forged ingredient data %j", fields => {
    expect(() => validateRecipeInput({ ...recipe(), ingredients: [{ ingredient_id: ingredientId, ...fields }] })).toThrow();
  });

  it("bounds row count, text and sources", () => {
    expect(() => validateRecipeInput({ ...recipe(), ingredients: [] })).toThrow();
    expect(() => validateRecipeInput({ ...recipe(), ingredients: Array(201).fill(recipe().ingredients[0]) })).toThrow();
    expect(() => validateRecipeInput({ ...recipe(), title: "x".repeat(121) })).toThrow();
    expect(() => validateRecipeInput({ ...recipe(), instructions: "x".repeat(20001) })).toThrow();
    expect(() => validateRecipeInput({ ...recipe(), instructions: null })).toThrow();
    expect(() => validateRecipeInput({ ...recipe(), source_url: "https://example.invalid/" + "x".repeat(2048) })).toThrow();
    expect(validateRecipeInput({ ...recipe(), ingredients: Array(200).fill(recipe().ingredients[0]) }).ingredients).toHaveLength(200);
  });

  it.each(["javascript:alert(1)", "file:///etc/passwd", "ftp://example.invalid/recipe", "https://user:secret@example.invalid/recipe", "not a URL"])(
    "rejects an unsafe source link %s", source => expect(() => validateRecipeInput({ ...recipe(), source_url: source })).toThrow()
  );

  it("stores a source link without fetching it and accepts an explicit source reset", () => {
    expect(validateRecipeInput({ ...recipe(), source_url: "https://recipes.example.invalid/rice" }).source_url)
      .toBe("https://recipes.example.invalid/rice");
    expect(validateRecipeUpdate({ expected_revision: 1, source_url: null })).toEqual({ expected_revision: 1, source_url: null });
  });

  it("requires a strict revision and a real update, while allowing archive-only updates", () => {
    for (const revision of [undefined, "1", 0, -1, 1.5, 2147483648]) {
      expect(() => validateRecipeUpdate({ expected_revision: revision, title: "New" })).toThrow();
    }
    expect(() => validateRecipeUpdate({ expected_revision: 1 })).toThrow();
    expect(() => validateRecipeUpdate({ expected_revision: 1, archived: "true" })).toThrow();
    expect(validateRecipeUpdate({ expected_revision: 1, archived: true })).toEqual({ expected_revision: 1, archived: true });
    expect(expectedRevision(1)).toBe(1);
  });

  it("rejects malformed IDs, generated fields and foreign ownership inputs", () => {
    for (const id of ["1", `${ingredientId}suffix`, undefined, 1]) expect(() => planningId(id)).toThrow();
    for (const extra of [{ id: ingredientId }, { revision: 1 }, { household_id: ingredientId }, { archived: true }]) {
      expect(() => validateRecipeInput({ ...recipe(), ...extra })).toThrow();
    }
    expect(planningId(ingredientId.toUpperCase())).toBe(ingredientId);
  });

  it("validates search/archive modes separately from recipe edits", () => {
    expect(recipeSearchFilters()).toEqual({ search: "", archived: "false" });
    expect(recipeSearchFilters(" rice ", "all")).toEqual({ search: "rice", archived: "all" });
    expect(() => recipeSearchFilters("", "yes")).toThrow();
    expect(() => recipeSearchFilters("x".repeat(121))).toThrow();
  });
});
