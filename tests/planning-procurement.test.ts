import { describe, expect, it } from "vitest";
import { calculateProcurementPreview, canonicalJson, inputFingerprint, positionFingerprint, stockFingerprint } from "@/lib/server/modules/planning/procurement-calculation";
import { validateProcurementConfirmation, validateProcurementPreview } from "@/lib/server/modules/planning/procurement-validation";
import { PROCUREMENT_PREVIEW_ID, procurementFixture } from "./helpers/procurement-fixture";

describe("stored procurement decision contract", () => {
  it("shows create/update/keep/remove differences before writing and preserves user item names", () => {
    const f = procurementFixture();
    const first = calculateProcurementPreview(f.input, f.stock, f.decisions);
    expect(first.changes).toEqual([{ kind: "create", itemId: null, ingredientId: "rice", name: "Rice", previousQuantity: null, quantity: "350", unit: "g" }]);
    f.input.generated = [{ itemId: 9, generationId: "", ingredientId: "rice", name: "My rice", quantity: "350", unit: "g", provenance: first.demand.ingredients[0].sources, checked: false, amount: "350", details: "Keep", notes: "Keep", updatedAt: "x" }];
    expect(calculateProcurementPreview(f.input, f.stock, f.decisions).changes[0]).toMatchObject({ kind: "keep", name: "My rice" });
    f.input.generated[0] = { ...f.input.generated[0], quantity: "100", amount: "100" };
    expect(calculateProcurementPreview(f.input, f.stock, f.decisions).changes[0]).toMatchObject({ kind: "update", name: "My rice", previousQuantity: "100", quantity: "350" });
    f.input.meals = [];
    expect(calculateProcurementPreview(f.input, f.stock, f.decisions).changes[0]).toMatchObject({ kind: "remove", itemId: 9, previousQuantity: "100", quantity: null });
  });
  it("calculates purchases from exact whole-run shortages and never consumes checked purchases as stock", () => {
    const f = procurementFixture();
    f.input.generated.push({ itemId: 1, generationId: "generation", ingredientId: "rice", name: "Saved rice", quantity: "350", unit: "g", provenance: [], checked: true, amount: "350", details: "", notes: "Keep", updatedAt: "x" });
    const unresolved = calculateProcurementPreview(f.input, f.stock, f.decisions);
    expect(unresolved.blocked).toBe(true); expect(unresolved.reviews[0].code).toBe("checked_purchase_review");
    const resolved = calculateProcurementPreview(f.input, f.stock, { expiryDecisions: [], purchaseDecisions: [{ shopping_item_id: 1, decision: "purchased_not_stocked", quantity: "350", accept_surplus: false }] });
    expect(resolved.lines[0]).toMatchObject({ purchase: "0", shortage: { display: "350" }, purchased: { display: "350" }, surplus: { display: "0" } });
    expect(resolved.demand.ingredients[0].allocatedStock?.display).toBe("500");
    const recorded = calculateProcurementPreview(f.input, f.stock, { expiryDecisions: [], purchaseDecisions: [{ shopping_item_id: 1, decision: "recorded_in_pantry" }] });
    expect(recorded.lines[0]).toMatchObject({ purchase: "350", purchased: { display: "0" } });
  });
  it("retains checked generations after their last meal disappears and explicitly confirms surplus", () => {
    const f = procurementFixture(); f.input.meals = [];
    f.input.generated.push({ itemId: 1, generationId: "generation", ingredientId: "rice", name: "Saved rice", quantity: "350", unit: "g", provenance: [], checked: true, amount: "350", details: "", notes: "Keep", updatedAt: "x" });
    const decisions = { expiryDecisions: [], purchaseDecisions: [{ shopping_item_id: 1, decision: "purchased_not_stocked" as const, quantity: "100", accept_surplus: false }] };
    const result = calculateProcurementPreview(f.input, f.stock, decisions);
    expect(result.lines[0]).toMatchObject({ purchase: "0", shortage: { display: "0" }, surplus: { display: "100" } }); expect(result.blocked).toBe(true);
    decisions.purchaseDecisions[0].accept_surplus = true;
    expect(calculateProcurementPreview(f.input, f.stock, decisions).blocked).toBe(false);
    decisions.purchaseDecisions[0].quantity = "351";
    expect(() => calculateProcurementPreview(f.input, f.stock, decisions)).toThrow("exceeds");
  });
  it("shows final exact rounding after a fractional already-purchased deduction", () => {
    const f = procurementFixture(); f.stock = { ...f.stock, positions: [] }; f.input.meals = [f.input.meals[0]];
    f.input.meals[0] = { ...f.input.meals[0], targetServings: "1", recipeSnapshot: { ...f.input.meals[0].recipeSnapshot, baseServings: "3", ingredients: [{ ...f.input.meals[0].recipeSnapshot.ingredients[0], quantity: "1" }] } };
    f.input.generated.push({ itemId: 1, generationId: "generation", ingredientId: "rice", name: "Saved rice", quantity: "1", unit: "g", provenance: [], checked: true, amount: "1", details: "", notes: "", updatedAt: "x" });
    const result = calculateProcurementPreview(f.input, f.stock, { expiryDecisions: [], purchaseDecisions: [{ shopping_item_id: 1, decision: "purchased_not_stocked", quantity: "0.1" }] });
    expect(result.lines[0]).toMatchObject({ openNeed: { exact: { numerator: "7", denominator: "30" } }, purchase: "0.234", roundingExtra: { exact: { numerator: "1", denominator: "1500" } } });
  });
  it("binds expiry inclusion and exclusion to the freshly read full position/date and never accepts invalid legacy values", () => {
    const f = procurementFixture(); f.stock = { ...f.stock, positions: [{ ...f.stock.positions[0], quantity: "0.7", bestBefore: "2026-10-20" }] };
    const first = calculateProcurementPreview(f.input, f.stock, f.decisions), option = first.expiryOptions[0];
    expect(first.lines[0].purchase).toBe("250"); expect(option).toMatchObject({ itemId: 1, scheduledOn: "2026-10-27", quantity: "0.7", unit: "kg" });
    const decision = { item_id: 1, scheduled_on: option.scheduledOn, expected_item_fingerprint: option.fingerprint, include: true };
    expect(calculateProcurementPreview(f.input, f.stock, { ...f.decisions, expiryDecisions: [decision] }).lines[0].purchase).toBe("150");
    expect(calculateProcurementPreview(f.input, f.stock, { ...f.decisions, expiryDecisions: [{ ...decision, include: false }] }).lines[0].purchase).toBe("250");
    const changed = { ...f.stock, positions: [{ ...f.stock.positions[0], quantity: "0.8" }] };
    expect(() => calculateProcurementPreview(f.input, changed, { ...f.decisions, expiryDecisions: [decision] })).toThrow("changed");
    for (const changes of [{ quantity: "NaN" }, { unit: "pack" }, { bestBefore: "2026-02-30" }]) {
      const invalid = { ...f.stock, positions: [{ ...f.stock.positions[0], ...changes }] };
      expect(() => calculateProcurementPreview(f.input, invalid, { ...f.decisions, expiryDecisions: [{ ...decision, expected_item_fingerprint: positionFingerprint(invalid, 1), include: false }] })).toThrow();
    }
  });
  it("canonicalizes fingerprints independently of object/read order and excludes read times and irrelevant stock", () => {
    const f = procurementFixture();
    expect(canonicalJson({ b: 2, a: { y: 2, x: 1 } })).toBe('{"a":{"x":1,"y":2},"b":2}');
    expect(inputFingerprint(f.input)).toBe(inputFingerprint({ ...f.input, meals: [...f.input.meals].reverse() }));
    expect(stockFingerprint(f.input, f.stock)).toBe(stockFingerprint(f.input, { ...f.stock, readAt: "later", positions: [...f.stock.positions].reverse().concat({ ...f.stock.positions[0], id: 99, standardItemId: null }) }));
    expect(stockFingerprint(f.input, f.stock)).not.toBe(stockFingerprint(f.input, { ...f.stock, positions: [{ ...f.stock.positions[0], quantity: "0.201" }, f.stock.positions[1]] }));
    expect(inputFingerprint(f.input)).not.toBe(inputFingerprint({ ...f.input, shoppingList: { id: 8, name: "Other list" } }));
    expect(() => calculateProcurementPreview(f.input, f.stock, { ...f.decisions, purchaseDecisions: [{ shopping_item_id: 999, decision: "recorded_in_pantry" }] })).toThrow("checked generations");
  });
  it("rejects client quantities/provenance, duplicate acknowledgements and noncanonical decision fields", () => {
    expect(validateProcurementPreview({ expected_revision: 1 })).toEqual({ revision: 1, decisions: { expiryDecisions: [], purchaseDecisions: [] } });
    for (const extra of [{ stock: {} }, { expiry_decisions: null }, { purchase_decisions: null }, { purchase_decisions: [{ shopping_item_id: 1, decision: "recorded_in_pantry", quantity: "0" }] },
      { expiry_decisions: [{ item_id: "1", scheduled_on: "2026-10-19", expected_item_fingerprint: "a".repeat(64), include: true }] },
      { purchase_decisions: [{ shopping_item_id: 1, decision: "purchased_not_stocked", quantity: -1 }] }]) {
      expect(() => validateProcurementPreview({ expected_revision: 1, ...extra })).toThrow();
    }
    const payload = { preview_id: PROCUREMENT_PREVIEW_ID, expected_revision: 1, acknowledgements: ["b", "a"], expiry_decisions: [], purchase_decisions: [] };
    expect(validateProcurementConfirmation(payload).acknowledgements).toEqual(["a", "b"]);
    expect(() => validateProcurementConfirmation({ ...payload, acknowledgements: ["a", "a"] })).toThrow("Duplicate");
    expect(() => validateProcurementConfirmation({ ...payload, expected_revision: "1" })).toThrow();
    expect(() => validateProcurementConfirmation({ preview_id: PROCUREMENT_PREVIEW_ID, expected_revision: 1, acknowledgements: [] })).toThrow("decision arrays");
    expect(() => validateProcurementPreview({ expected_revision: 1, purchase_decisions: [1, 2].map(() => ({ shopping_item_id: 1, decision: "recorded_in_pantry" })) })).toThrow("Duplicate");
  });
});
