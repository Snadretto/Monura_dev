import { describe, expect, it } from "vitest";
import { convertPantryQuantity, normalizePantryUnit } from "@/lib/pantry-units";
import {
  addQuantities, areQuantityUnitsCompatible, assertBaseQuantity, compareQuantities,
  exactQuantity, normalizeQuantityUnit, parseDecimalQuantity, parseRecipeQuantity,
  parseServings, purchaseQuantity, quantityDecimal, quantityDisplay, quantityFraction,
  scaleRecipeQuantity, subtractQuantities, toBaseQuantity
} from "@/lib/quantities";

describe("shared exact quantities", () => {
  it("normalizes known units while preserving free Pantry units", () => {
    expect(normalizeQuantityUnit(" KG ")).toBe("kg");
    expect(normalizeQuantityUnit("pack")).toBeNull();
    expect(normalizeQuantityUnit("constructor")).toBeNull();
    expect(normalizePantryUnit(" Basket ")).toBe("Basket");
    expect(normalizePantryUnit(" ML ")).toBe("ml");
    expect(normalizePantryUnit(" PACK ")).toBe("pack");
    expect(areQuantityUnitsCompatible("kg", "g")).toBe(true);
    expect(areQuantityUnitsCompatible("l", "ml")).toBe(true);
    expect(areQuantityUnitsCompatible("g", "ml")).toBe(false);
    expect(areQuantityUnitsCompatible("bag", "bag")).toBe(false);
  });

  it.each([
    ["0.5", "kg", "500"], ["1.269", "kg", "1269"],
    ["0.125", "l", "125"], ["1.269", "l", "1269"],
    ["0.5", "pcs", "0.5"], ["001.200", "g", "1.2"]
  ])("normalizes %s %s to %s base units", (amount, unit, expected) => {
    expect(quantityDecimal(toBaseQuantity(parseDecimalQuantity(amount), unit))).toBe(expected);
  });

  it.each([null, undefined, 1, true, {}, "", " ", "1e3", "1,5", "+1", "-1", ".5", "1.", " 1", "1 ", "1.0001", "NaN", "Infinity", "0".repeat(65)])(
    "rejects invalid decimal input %j without coercion", value => {
      expect(() => parseDecimalQuantity(value)).toThrow();
    }
  );

  it("enforces positive portions, recipe and aggregate limits exactly", () => {
    expect(() => parseRecipeQuantity("0")).toThrow();
    expect(() => parseRecipeQuantity("1000000.001")).toThrow();
    expect(quantityDecimal(parseRecipeQuantity("1000000"))).toBe("1000000");
    expect(quantityDecimal(parseServings("0.001"))).toBe("0.001");
    expect(() => parseServings("1000.001")).toThrow();
    expect(() => parseServings("0")).toThrow();
    expect(quantityDecimal(parseDecimalQuantity("0", { allowZero: true }))).toBe("0");
    const maximum = toBaseQuantity(parseDecimalQuantity("1000000000"), "kg");
    expect(quantityDecimal(maximum)).toBe("1000000000000");
    expect(() => assertBaseQuantity(addQuantities(maximum, parseDecimalQuantity("0.001")))).toThrow();
    expect(() => scaleRecipeQuantity("1000000", "kg", "0.001", "1000")).toThrow();
  });

  it("scales portions and calculates the shared rice example exactly", () => {
    const a = scaleRecipeQuantity("300", "g", "2", "4");
    const b = scaleRecipeQuantity("250", "g", "1", "1");
    const stock = toBaseQuantity(parseDecimalQuantity("0.5"), "kg");
    expect(quantityDecimal(a)).toBe("600");
    expect(quantityDecimal(subtractQuantities(addQuantities(a, b), stock))).toBe("350");
  });

  it("sums fractions before rounding and serializes exact reduced fractions", () => {
    const third = scaleRecipeQuantity("1", "g", "3", "1");
    expect(quantityFraction(third)).toEqual({ numerator: "1", denominator: "3" });
    expect(JSON.stringify(quantityFraction(third))).toBe('{"numerator":"1","denominator":"3"}');
    expect(quantityDecimal(addQuantities(addQuantities(third, third), third))).toBe("1");
    expect(quantityDisplay(third)).toBe("0.333");
    expect(quantityDecimal(purchaseQuantity(third, "g"))).toBe("0.334");
    expect(() => quantityDecimal(third)).toThrow("lose precision");
    expect(compareQuantities(third, parseDecimalQuantity("0.333"))).toBe(1);
  });

  it("makes small quantities, half-up ties and purchasing rounding visible", () => {
    const tiny = scaleRecipeQuantity("0.001", "g", "1000", "0.001");
    expect(quantityDisplay(tiny)).toBe("<0.001");
    expect(quantityDecimal(purchaseQuantity(tiny, "g"))).toBe("0.001");
    const halfPiece = scaleRecipeQuantity("1", "pcs", "2", "1");
    expect(quantityDisplay(halfPiece)).toBe("0.5");
    expect(quantityDecimal(purchaseQuantity(halfPiece, "pcs"))).toBe("1");
    const tie = scaleRecipeQuantity("0.001", "ml", "2", "1");
    expect(quantityDecimal(tie, "half_up")).toBe("0.001");
    expect(quantityDecimal(purchaseQuantity(parseDecimalQuantity("0", { allowZero: true }), "pcs"))).toBe("0");
  });

  it("rejects invalid fractions and negative quantities at the quantity boundary", () => {
    expect(() => exactQuantity(BigInt(1), BigInt(0))).toThrow();
    const negative = subtractQuantities(parseDecimalQuantity("1"), parseDecimalQuantity("2"));
    expect(() => assertBaseQuantity(negative)).toThrow();
    expect(() => quantityDisplay(negative)).toThrow();
    expect(quantityFraction(exactQuantity(BigInt(0), BigInt(7)))).toEqual({ numerator: "0", denominator: "1" });
  });
});

describe("lossless Pantry conversions", () => {
  it.each([
    [1, "kg", "g", 1000], [0.125, "kg", "g", 125],
    [1.269, "kg", "g", 1269], [500, "g", "kg", 0.5],
    [0.5, "l", "ml", 500], [125, "ml", "l", 0.125]
  ])("converts %s %s to %s (%s)", (amount, from, to, expected) => {
    expect(convertPantryQuantity(amount, from, to)).toBe(expected);
  });

  it.each([[1, "g", "ml"], [1, "pack", "g"], [1, "kg", "pcs"], [0, "bag", "can"], [0.001, "g", "kg"], [1e13, "g", "kg"]])(
    "rejects ambiguous, lossy or excessive conversion (%s %s → %s)", (amount, from, to) => {
      expect(() => convertPantryQuantity(amount as number, from as string, to as string)).toThrow();
    }
  );

  it("preserves untouched legacy values and converts maximum quantities losslessly", () => {
    expect(convertPantryQuantity(1.269, "Basket", "Basket")).toBe(1.269);
    expect(convertPantryQuantity(1e13, "g", "g")).toBe(1e13);
    expect(convertPantryQuantity(1e9, "kg", "g")).toBe(1e12);
    expect(() => convertPantryQuantity(1e9 + 0.001, "kg", "g")).toThrow();
  });
});
