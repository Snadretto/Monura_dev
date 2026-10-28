import { readFileSync } from "node:fs";
import path from "node:path";
import ts from "typescript";
import { describe, expect, it, vi } from "vitest";
import { calculatePlanningDemand } from "@/lib/planning-demand";
import type {
  PantryStandardItem, PantryStockPositionInput, PlannedMeal, PlanningDemandQuantity,
  PlanningDemandStock, PlanningExpiryApproval, PlanningIngredient, ProcurementRun, RecipeIngredient
} from "@/lib/types";

const referenceId = "00000000-0000-4000-8000-000000000076";
const ingredient: PlanningIngredient = {
  id: "rice", name: "Rice", unit: "g", revision: 1, pantryStandardItemId: 1,
  pantryReferenceId: referenceId, createdAt: "2026-10-01T00:00:00Z", updatedAt: "2026-10-01T00:00:00Z"
};
const catalogItem: PantryStandardItem = {
  id: 1, referenceId, name: "Rice in Pantry", unit: "kg", category: "Pantry",
  createdAt: "2026-10-01T00:00:00Z", updatedAt: "2026-10-01T00:00:00Z"
};
const run: ProcurementRun = {
  id: "run", startOn: "2026-10-19", endOn: "2026-11-01", shoppingListId: 1,
  status: "active", revision: 3, createdAt: "2026-10-18T00:00:00Z", updatedAt: "2026-10-18T00:00:00Z"
};
function line(quantity: string | null = "300", unit: RecipeIngredient["unit"] = "g", extra: Partial<RecipeIngredient> = {}): RecipeIngredient {
  return { id: "line", ingredientId: "rice", ingredientName: "Saved rice", quantity, unit, note: "", ...extra };
}
function meal(id = "a", quantity = "300", baseServings = "2", targetServings = "4", extra: Partial<PlannedMeal> = {}): PlannedMeal {
  return {
    id, scheduledOn: "2026-10-19", targetServings, revision: 2,
    recipeSnapshot: { schemaVersion: 1, recipeId: `recipe-${id}`, recipeRevision: 4, title: `Recipe ${id}`,
      baseServings, instructions: "Cook", sourceUrl: null, ingredients: [line(quantity)] },
    createdAt: "2026-10-18T00:00:00Z", updatedAt: "2026-10-18T00:00:00Z", ...extra
  };
}
function position(id: number, quantity = "0.2", unit = "kg", bestBefore: string | null = null): PantryStockPositionInput {
  return { id, standardItemId: 1, name: "Rice", storageZone: `Zone ${id}`, quantity, unit, bestBefore };
}
function stock(positions: PantryStockPositionInput[] = [], catalog = [catalogItem]): PlanningDemandStock {
  return { readAt: "2026-10-18T12:00:00Z", catalog, positions };
}
type Input = Parameters<typeof calculatePlanningDemand>[0];
function calculate(extra: Partial<Input> = {}) {
  return calculatePlanningDemand({ run, meals: [meal(), meal("b", "250", "1", "1", { scheduledOn: "2026-10-27" })],
    ingredients: [ingredient], stock: stock([position(1), position(2, "300", "g")]), ...extra });
}
const fraction = (numerator: string, denominator = "1") => ({ numerator, denominator });
function exact(value: PlanningDemandQuantity | null | undefined, numerator: string, denominator = "1") {
  expect(value?.exact).toEqual(fraction(numerator, denominator));
}
const reviewCodes = (result: ReturnType<typeof calculate>) => result.reviews.map(review => review.code);
function approval(p: PantryStockPositionInput, scheduledOn = "2026-10-27"): PlanningExpiryApproval {
  return { positionId: p.id, standardItemId: p.standardItemId!, referenceId, quantity: p.quantity,
    unit: p.unit, bestBefore: p.bestBefore!, scheduledOn };
}
function freeze<T>(value: T): T {
  if (value && typeof value === "object") {
    Object.values(value).forEach(freeze); Object.freeze(value);
  }
  return value;
}

describe("whole-run exact ingredient demand", () => {
  it("calculates the contract's 850 − 500 = 350 g across two recipes, zones and weeks", () => {
    const result = calculate(), rice = result.ingredients[0];
    expect(result).toMatchObject({ schemaVersion: 1, run: { id: "run", revision: 3, startOn: "2026-10-19", endOn: "2026-11-01" }, stockUnavailable: false, stockReadAt: "2026-10-18T12:00:00Z", reviews: [] });
    exact(rice.totalDemand, "850"); exact(rice.readStock, "500"); exact(rice.eligibleStock, "500");
    exact(rice.allocatedStock, "500"); exact(rice.shortage, "350"); exact(rice.purchase, "350"); exact(rice.roundingExtra, "0");
    exact(rice.sources[0].demand, "600"); exact(rice.sources[0].shortage, "100"); exact(rice.sources[1].shortage, "250");
    expect(rice.sources[0]).toMatchObject({ mealId: "a", mealRevision: 2, recipeId: "recipe-a", recipeRevision: 4,
      recipeTitle: "Recipe a", ingredientName: "Saved rice", baseServings: "2", targetServings: "4", recipeLineId: "line" });
    expect(rice.sources[0].allocations.map(value => value.positionId)).toEqual([1, 2]);
    expect(rice.sources[1].allocations).toEqual([]);
  });

  it.each([
    ["0.5", "kg", "250", "250", "0"],
    ["0.250", "kg", "250", "0", "0"],
    ["100", "g", "100", "0", "150"],
    ["0", "g", "0", "0", "250"]
  ])("allocates %s %s without negative shortages or counting surplus twice", (quantity, unit, used, remaining, shortage) => {
    const rice = calculate({ meals: [meal("a", "250", "1", "1")], stock: stock([position(1, quantity, unit)]) }).ingredients[0];
    exact(rice.allocatedStock, used); exact(rice.remainingStock, remaining); exact(rice.remainingEligibleStock, remaining);
    exact(rice.shortage, shortage); exact(rice.purchase, shortage);
  });

  it("uses the whole run, includes its endpoint dates, and ignores meals outside it", () => {
    const result = calculate({ meals: [meal("before", "999", "1", "1", { scheduledOn: "2026-10-18" }),
      meal("first", "600", "1", "1"), meal("last", "250", "1", "1", { scheduledOn: run.endOn }),
      meal("after", "999", "1", "1", { scheduledOn: "2026-11-02" })] });
    exact(result.ingredients[0].shortage, "350");
    expect(result.ingredients[0].sources.map(source => source.mealId)).toEqual(["first", "last"]);
    expect(calculate({ meals: [] })).toMatchObject({ ingredients: [], reviews: [] });
  });

  it("aggregates exact thirds before rounding instead of summing displayed decimals", () => {
    const result = calculate({ meals: [meal("c", "1", "3", "1"), meal("a", "1", "3", "1"), meal("b", "1", "3", "1")], stock: stock() });
    const rice = result.ingredients[0];
    rice.sources.forEach(source => exact(source.demand, "1", "3"));
    exact(rice.totalDemand, "1"); exact(rice.shortage, "1"); exact(rice.purchase, "1"); exact(rice.roundingExtra, "0");
    expect(rice.sources.map(source => source.demand?.display)).toEqual(["0.333", "0.333", "0.333"]);
  });

  it.each([
    ["g", "1", "3", "1", "1", "3", "0.333", "0.334", "1", "1500"],
    ["pcs", "1", "2", "1", "1", "2", "0.5", "1", "1", "2"],
    ["g", "0.001", "1000", "0.001", "1", "1000000000", "<0.001", "0.001", "999999", "1000000000"]
  ] as const)("rounds only the final purchase for %s %s / %s × %s", (unit, amount, base, target, numerator, denominator, display, purchase, extraN, extraD) => {
    const rice = calculate({ meals: [{ ...meal("a", amount, base, target), recipeSnapshot: { ...meal().recipeSnapshot, baseServings: base, ingredients: [line(amount, unit)] } }],
      ingredients: [{ ...ingredient, unit }], stock: stock([], [{ ...catalogItem, unit }]) }).ingredients[0];
    exact(rice.shortage, numerator, denominator); expect(rice.shortage?.display).toBe(display);
    expect(rice.purchase?.display).toBe(purchase); exact(rice.roundingExtra, extraN, extraD);
  });

  it("subtracts fractional stock before rounding a piece purchase", () => {
    const rice = calculate({ meals: [{ ...meal("a", "1", "2", "1"), recipeSnapshot: { ...meal().recipeSnapshot, ingredients: [line("1", "pcs")] } }],
      ingredients: [{ ...ingredient, unit: "pcs" }], stock: stock([position(1, "0.25", "pcs")], [{ ...catalogItem, unit: "pcs" }]) }).ingredients[0];
    exact(rice.totalDemand, "1", "2"); exact(rice.allocatedStock, "1", "4"); exact(rice.shortage, "1", "4"); exact(rice.purchase, "1"); exact(rice.roundingExtra, "3", "4");
  });

  it("subtracts stock from an exact third before applying the final gram rounding", () => {
    const rice = calculate({ meals: [meal("a", "1", "3", "1")], stock: stock([position(1, "0.15", "g")]) }).ingredients[0];
    exact(rice.allocatedStock, "3", "20"); exact(rice.shortage, "11", "60");
    expect(rice.purchase?.display).toBe("0.184"); exact(rice.roundingExtra, "1", "1500");
  });

  it("normalizes compatible recipe units and never merges different ingredient identities by name", () => {
    const oil: PlanningIngredient = { ...ingredient, id: "oil", name: "Rice", unit: "ml", pantryStandardItemId: 2, pantryReferenceId: "oil-reference" };
    const m = meal("a", "1", "1", "1");
    m.recipeSnapshot = { ...m.recipeSnapshot, ingredients: [line("0.2", "kg"), line("300", "g", { id: "other-line" }),
      line("0.5", "l", { id: "oil-line", ingredientId: "oil", ingredientName: "Rice" })] };
    const result = calculate({ meals: [m], ingredients: [ingredient, oil], stock: stock([position(1, "0.25", "kg"), { ...position(2, "200", "ml"), standardItemId: 2 }],
      [catalogItem, { ...catalogItem, id: 2, referenceId: "oil-reference", unit: "ml" }]) });
    expect(result.ingredients.map(value => [value.ingredientId, value.baseUnit])).toEqual([["oil", "ml"], ["rice", "g"]]);
    exact(result.ingredients[0].shortage, "300"); exact(result.ingredients[1].totalDemand, "500"); exact(result.ingredients[1].shortage, "250");
  });

  it("keeps note-only and mixed ingredients visible with their individual meal/line provenance", () => {
    const salt = { ...ingredient, id: "salt", name: "Salt", unit: "pcs" as const, pantryStandardItemId: null, pantryReferenceId: null };
    const m = meal();
    m.recipeSnapshot = { ...m.recipeSnapshot, ingredients: [line(), line(null, null, { id: "rice-note", note: "optional extra" }),
      line(null, null, { id: "salt-note", ingredientId: "salt", ingredientName: "Salt", note: "to taste" })] };
    const result = calculate({ meals: [m], ingredients: [ingredient, salt] });
    const rice = result.ingredients[0], note = result.ingredients[1];
    exact(rice.totalDemand, "600"); exact(rice.shortage, "100");
    expect(note).toMatchObject({ totalDemand: null, shortage: null, purchase: null, roundingExtra: null });
    expect(note.sources[0]).toMatchObject({ demand: null, allocatedStock: null, shortage: null, note: "to taste", allocations: [] });
    expect(result.reviews.filter(value => value.code === "unquantified").map(value => [value.ingredientId, value.mealId, value.recipeLineId])).toEqual([["rice", "a", "rice-note"], ["salt", "a", "salt-note"]]);
    expect(note.reviewIds).toContain(result.reviews.find(value => value.recipeLineId === "salt-note")!.id);
  });
});

describe("stock eligibility and explicit review", () => {
  it.each(["unmapped", "missing_reference", "incompatible_unit"] as const)("retains the full known demand with %s", code => {
    const result = calculate({ ingredients: [{ ...ingredient, ...(code === "unmapped" ? { pantryReferenceId: null, pantryStandardItemId: null } : {}) }],
      stock: stock([position(1)], [{ ...catalogItem, ...(code === "missing_reference" ? { referenceId: "reused-id" } : code === "incompatible_unit" ? { unit: "pack" } : {}) }]) });
    const rice = result.ingredients[0];
    exact(rice.totalDemand, "850"); exact(rice.allocatedStock, "0"); exact(rice.shortage, "850");
    expect(rice.readStock).toBeNull(); expect(rice.eligibleStock).toBeNull(); expect(reviewCodes(result)).toContain(code);
  });

  it("distinguishes a known empty inventory from an unavailable read, without inventing zero stock", () => {
    const empty = calculate({ stock: stock() }).ingredients[0];
    exact(empty.readStock, "0"); exact(empty.shortage, "850");
    const missing = calculate({ stock: null });
    expect(missing).toMatchObject({ stockUnavailable: true, stockReadAt: null });
    expect(missing.ingredients[0]).toMatchObject({ totalDemand: { display: "850" }, readStock: null, eligibleStock: null, allocatedStock: null, shortage: null, purchase: null });
    expect(missing.ingredients[0].sources.every(value => value.shortage === null && value.allocatedStock === null)).toBe(true);
    expect(reviewCodes(missing)).toContain("stock_unavailable");
  });

  it("does not use free stock or a matching name to invent a reference", () => {
    const result = calculate({ stock: stock([{ ...position(1, "1000", "g"), standardItemId: null }]) });
    exact(result.ingredients[0].readStock, "0"); exact(result.ingredients[0].shortage, "850");
  });

  it.each(["NaN", "Infinity", "-1", "0.0001", "1000000000001", "1e3"])("excludes invalid legacy quantity %s but retains valid stock and demand", quantity => {
    const result = calculate({ stock: stock([position(1, quantity, "g"), position(2, "50", "g")]) });
    exact(result.ingredients[0].readStock, "50"); exact(result.ingredients[0].shortage, "800");
    expect(result.ingredients[0].positions.find(value => value.position.id === 1)).toMatchObject({ position: { quantity }, readQuantity: null, allocatedQuantity: null });
    expect(result.reviews).toContainEqual(expect.objectContaining({ code: "invalid_stock_quantity", positionId: 1, ingredientId: "rice" }));
  });

  it("excludes incompatible positions and invalid dates without discarding the remaining requirement", () => {
    const result = calculate({ stock: stock([position(1, "10", "pack"), position(2, "100", "g", "2026-02-30"), position(3, "50", "g")]) });
    exact(result.ingredients[0].readStock, "150"); exact(result.ingredients[0].eligibleStock, "50"); exact(result.ingredients[0].shortage, "800");
    expect(reviewCodes(result)).toEqual(["incompatible_unit", "invalid_best_before"]);
  });

  it("allocates earliest best-before first, then undated stock, with numeric position-ID ties", () => {
    const rice = calculate({ meals: [meal("a", "35", "1", "1")], stock: stock([position(20, "10", "g"), position(12, "10", "g", "2026-10-20"),
      position(2, "10", "g", "2026-10-20"), position(30, "10", "g", "2026-10-19")]) }).ingredients[0];
    expect(rice.sources[0].allocations.map(value => value.positionId)).toEqual([30, 2, 12, 20]);
    exact(rice.positions.find(value => value.position.id === 20)!.remainingQuantity, "5");
  });

  it("uses the remaining 100 g only after a matching approval for the later cooking date", () => {
    const p = position(1, "700", "g", "2026-10-20");
    const input = { stock: stock([p]) };
    const unapproved = calculate(input), rice = unapproved.ingredients[0];
    exact(rice.readStock, "700"); exact(rice.eligibleStock, "700"); exact(rice.allocatedStock, "600");
    exact(rice.remainingStock, "100"); exact(rice.shortage, "250");
    expect(unapproved.reviews).toContainEqual(expect.objectContaining({ code: "expiry_review", positionId: 1, mealId: "b", scheduledOn: "2026-10-27", expiryApproved: false }));
    const approved = calculate({ ...input, expiryApprovals: [approval(p)] });
    exact(approved.ingredients[0].allocatedStock, "700"); exact(approved.ingredients[0].shortage, "150");
    expect(approved.ingredients[0].sources[1].allocations[0]).toMatchObject({ positionId: 1, expiryApproved: true, quantity: { display: "100" } });
    expect(approved.reviews[0].expiryApproved).toBe(true);
  });

  it("allows expiry on the cooking day and no date, but excludes earlier dates", () => {
    const result = calculate({ meals: [meal("a", "10", "1", "1")], stock: stock([position(1, "1", "g", "2026-10-18"),
      position(2, "2", "g", "2026-10-19"), position(3, "3", "g")]) });
    exact(result.ingredients[0].readStock, "6"); exact(result.ingredients[0].eligibleStock, "5"); exact(result.ingredients[0].shortage, "5");
    expect(reviewCodes(result)).toEqual(["expiry_review"]);
  });

  it("does not let approval for one cooking date authorize another date or reuse spent stock", () => {
    const p = position(1, "100", "g", "2026-10-18");
    const result = calculate({ meals: [meal("a", "40", "1", "1"), meal("b", "80", "1", "1", { scheduledOn: "2026-10-27" })], stock: stock([p]),
      expiryApprovals: [approval(p, "2026-10-19")] });
    exact(result.ingredients[0].allocatedStock, "40"); exact(result.ingredients[0].shortage, "80");
    expect(result.reviews.map(value => value.expiryApproved)).toEqual([true, false]);
    const both = calculate({ meals: [meal("a", "600", "1", "1"), meal("b", "250", "1", "1", { scheduledOn: "2026-10-27" })], stock: stock([p]), expiryApprovals: [approval(p, "2026-10-19"), approval(p)] });
    exact(both.ingredients[0].allocatedStock, "100"); exact(both.ingredients[0].shortage, "750");
  });

  it("deduplicates a position's date review across repeated ingredient lines while preserving each line's demand", () => {
    const m = meal("a", "10", "1", "1");
    m.recipeSnapshot = { ...m.recipeSnapshot, ingredients: [line("10"), line("20", "g", { id: "second" })] };
    const result = calculate({ meals: [m], stock: stock([position(1, "50", "g", "2026-10-18")]) });
    expect(result.reviews).toHaveLength(1);
    expect(result.ingredients[0].sources).toHaveLength(2); exact(result.ingredients[0].shortage, "30");
  });

  it.each(["quantity", "unit", "bestBefore", "referenceId", "standardItemId", "positionId", "scheduledOn"] as const)("rejects an expiry decision with a changed %s fingerprint", field => {
    const p = position(1, "700", "g", "2026-10-20");
    const changes = { quantity: "701", unit: "kg", bestBefore: "2026-10-21", referenceId: "different", standardItemId: 2, positionId: 2, scheduledOn: "2026-10-28" };
    expect(() => calculate({ stock: stock([p]), expiryApprovals: [{ ...approval(p), [field]: changes[field] }] })).toThrow("expiry decision");
  });
});

describe("determinism, bounds and the pure calculation boundary", () => {
  it("is identical across input ordering, frozen inputs, JSON transport and repeated calls", () => {
    const input: Input = freeze({ run, ingredients: [ingredient], meals: [meal("c", "5", "1", "1", { createdAt: "2026-10-18T01:00:00Z" }),
      meal("b", "5", "1", "1"), meal("a", "5", "1", "1")], stock: stock([position(3, "4", "g"), position(1, "4", "g"), position(2, "4", "g")]) });
    const before = JSON.stringify(input), expected = calculatePlanningDemand(input);
    expect(expected.ingredients[0].sources.map(value => value.mealId)).toEqual(["a", "b", "c"]);
    expect(calculatePlanningDemand({ ...input, meals: [...input.meals].reverse(), ingredients: [...input.ingredients].reverse(),
      stock: { ...input.stock!, positions: [...input.stock!.positions].reverse(), catalog: [...input.stock!.catalog].reverse() } })).toEqual(expected);
    expect(calculatePlanningDemand(input)).toEqual(expected);
    expect(JSON.parse(JSON.stringify(expected))).toEqual(expected);
    Object.assign(expected.ingredients[0].positions[0].position, { name: "output edited" });
    expect(JSON.stringify(input)).toBe(before);
  });

  it("keeps invalid-row, note and expiry review ordering stable across stock/meal/catalog order", () => {
    const notes = meal("notes", "1", "1", "1");
    notes.recipeSnapshot = { ...notes.recipeSnapshot, ingredients: [line(null, null, { note: "to taste" })] };
    const meals = [meal("b", "1", "3", "1", { scheduledOn: "2026-10-27" }), notes, meal("a", "1", "3", "1")];
    const positions = [position(4, "10", "g", "2026-10-20"), position(3, "NaN", "g"), position(2, "10", "g", "2026-02-30"), position(1, "10", "pack")];
    const result = calculate({ meals, stock: stock(positions, [catalogItem, { ...catalogItem, id: 2, referenceId: "other" }]) });
    const reversed = calculate({ meals: [...meals].reverse(), stock: stock([...positions].reverse(), [{ ...catalogItem, id: 2, referenceId: "other" }, catalogItem]) });
    expect(reversed).toEqual(result);
    expect(reviewCodes(result)).toEqual(["unquantified", "incompatible_unit", "invalid_best_before", "invalid_stock_quantity", "expiry_review"]);
  });

  it("enforces the aggregate demand bound before emitting any rounded or truncated output", () => {
    const m = meal("a", "1000000", "0.001", "1");
    m.recipeSnapshot = { ...m.recipeSnapshot, ingredients: [line("1000000", "kg")] };
    exact(calculate({ meals: [m], stock: stock() }).ingredients[0].totalDemand, "1000000000000");
    expect(() => calculate({ meals: [m, { ...m, id: "b" }], stock: stock() })).toThrow("1000000000000");
    expect(() => calculate({ stock: stock([position(1, "1000000000000", "g"), position(2, "1", "g")]) })).toThrow("1000000000000");
  });

  it("supports 1000 meals and the full 366-day period without multiplying stock", () => {
    const meals = Array.from({ length: 1000 }, (_, index) => meal(String(index).padStart(4, "0"), "1", "1", "1"));
    const rice = calculate({ meals, stock: stock([position(1, "500", "g")]) }).ingredients[0];
    exact(rice.totalDemand, "1000"); exact(rice.allocatedStock, "500"); exact(rice.shortage, "500");
    expect(() => calculate({ meals: [...meals, meal("overflow")], stock: stock() })).toThrow("1000 meals");
    const leapRun = { ...run, startOn: "2024-01-01", endOn: "2024-12-31" };
    expect(calculate({ run: leapRun, meals: [] }).run).toMatchObject({ startOn: leapRun.startOn, endOn: leapRun.endOn });
    expect(() => calculate({ run: { ...leapRun, endOn: "2025-01-01" }, meals: [] })).toThrow("366");
    expect(() => calculate({ run: { ...run, status: "closed" } })).toThrow("active run");
  });

  it("rejects duplicate ownership inputs rather than crediting one stock budget twice", () => {
    expect(() => calculate({ meals: [meal(), meal()] })).toThrow("Duplicate meal");
    expect(() => calculate({ ingredients: [ingredient, ingredient] })).toThrow("Duplicate ingredient");
    expect(() => calculate({ ingredients: [ingredient, { ...ingredient, id: "second" }] })).toThrow("Duplicate Pantry reference");
    expect(() => calculate({ ingredients: [ingredient, { ...ingredient, id: "second", pantryReferenceId: "other" }] })).toThrow("Duplicate Pantry item link");
    expect(() => calculate({ stock: stock([position(1), position(1)]) })).toThrow("Duplicate stock position");
    expect(() => calculate({ stock: stock([], [catalogItem, catalogItem]) })).toThrow("Duplicate Pantry catalog ID");
    expect(() => calculate({ stock: stock([], [catalogItem, { ...catalogItem, id: 2 }]) })).toThrow("Duplicate Pantry catalog reference");
    const p = position(1, "700", "g", "2026-10-20");
    expect(() => calculate({ stock: stock([p]), expiryApprovals: [approval(p), approval(p)] })).toThrow("Duplicate expiry");
  });

  it("rejects malformed checked demand instead of dropping lines or mixing dimensions", () => {
    expect(() => calculate({ ingredients: [] })).toThrow("missing");
    expect(() => calculate({ ingredients: [{ ...ingredient, unit: "ml" }] })).toThrow("compatible");
    expect(() => calculate({ ingredients: [{ ...ingredient, pantryReferenceId: null }] })).toThrow("both identities");
    for (const value of ["0", "-1", "1e3", "0.0001", "1000000.001"]) expect(() => calculate({ meals: [meal("a", value)] })).toThrow();
    const m = meal();
    expect(() => calculate({ meals: [{ ...m, recipeSnapshot: { ...m.recipeSnapshot, ingredients: [line(null, null)] } }] })).toThrow("require a note");
    expect(() => calculate({ meals: [{ ...m, recipeSnapshot: { ...m.recipeSnapshot, ingredients: [line("1", null)] } }] })).toThrow("compatible");
    expect(() => calculate({ meals: [{ ...m, recipeSnapshot: { ...m.recipeSnapshot, ingredients: [] } }] })).toThrow("1–200");
    expect(() => calculate({ meals: [{ ...m, recipeSnapshot: { ...m.recipeSnapshot, ingredients: Array.from({ length: 201 }, (_, i) => line("1", "g", { id: String(i) })) } }] })).toThrow("1–200");
    expect(() => calculate({ meals: [{ ...m, recipeSnapshot: { ...m.recipeSnapshot, ingredients: [line(), line()] } }] })).toThrow("Duplicate recipe line");
  });

  it("preserves read = allocated + remaining and demand = allocated + shortage at every level", () => {
    const p = position(1, "17.25", "g", "2026-10-20");
    const rice = calculate({ meals: [meal("a", "5.5", "3", "2"), meal("b", "11", "1", "1", { scheduledOn: "2026-10-27" }),
      meal("c", "40.5", "7", "2", { scheduledOn: "2026-10-28" })], stock: stock([p, position(2, "3.125", "g")]), expiryApprovals: [approval(p)] }).ingredients[0];
    const pair = (value: PlanningDemandQuantity | null) => {
      expect(value).not.toBeNull(); return [BigInt(value!.exact.numerator), BigInt(value!.exact.denominator)] as const;
    };
    function equalsSum(total: PlanningDemandQuantity | null, a: PlanningDemandQuantity | null, b: PlanningDemandQuantity | null) {
      const [tn, td] = pair(total), [an, ad] = pair(a), [bn, bd] = pair(b);
      expect(tn * ad * bd).toBe((an * bd + bn * ad) * td);
    }
    equalsSum(rice.totalDemand, rice.allocatedStock, rice.shortage);
    equalsSum(rice.readStock, rice.allocatedStock, rice.remainingStock);
    equalsSum(rice.eligibleStock, rice.allocatedStock, rice.remainingEligibleStock);
    equalsSum(rice.purchase, rice.shortage, rice.roundingExtra);
    rice.sources.forEach(source => equalsSum(source.demand, source.allocatedStock, source.shortage));
    rice.positions.forEach(position => equalsSum(position.readQuantity, position.allocatedQuantity, position.remainingQuantity));
  });

  it("keeps runtime dependencies confined to pure modules and performs no network calls", () => {
    const visited = new Set<string>();
    function visit(file: string) {
      if (visited.has(file)) return;
      visited.add(file);
      const source = ts.createSourceFile(file, readFileSync(path.join(process.cwd(), file), "utf8"), ts.ScriptTarget.Latest, true);
      for (const node of source.statements) {
        if (!ts.isImportDeclaration(node) || node.importClause?.isTypeOnly) continue;
        const specifier = (node.moduleSpecifier as ts.StringLiteral).text;
        expect(["@/lib/quantities", "@/lib/planning-dates"], file).toContain(specifier);
        visit(specifier.replace("@/", "") + ".ts");
      }
    }
    visit("lib/planning-demand.ts");
    const fetch = vi.fn(() => { throw new Error("Unexpected network"); });
    vi.stubGlobal("fetch", fetch);
    try { calculate(); expect(fetch).not.toHaveBeenCalled(); }
    finally { vi.unstubAllGlobals(); }
  });
});
