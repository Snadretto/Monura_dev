import { describe, expect, it } from "vitest";

import { formatQuantity, quantityStep } from "@/lib/client/pantry-helpers";
import {
  isStandardPantryUnit,
  PANTRY_UNIT_OPTIONS,
  pantryQuantityInputStep
} from "@/lib/pantry-units";

describe("pantry units", () => {
  it("offers standardized pantry units", () => {
    expect(PANTRY_UNIT_OPTIONS.map((option) => option.value)).toEqual([
      "pcs",
      "g",
      "kg",
      "ml",
      "l",
      "pack",
      "bag",
      "bottle",
      "can",
      "jar",
      "box",
      "carton"
    ]);
    expect(isStandardPantryUnit(" KG ")).toBe(true);
    expect(isStandardPantryUnit("bucket")).toBe(false);
  });

  it("allows gram-precision decimal values for kilogram and litre quantities", () => {
    expect(pantryQuantityInputStep("kg")).toBe("0.001");
    expect(pantryQuantityInputStep("l")).toBe("0.001");
    expect(pantryQuantityInputStep("g")).toBe("1");
    expect(pantryQuantityInputStep("pcs")).toBe("1");
  });

  it("formats and adjusts quantities without discarding a third decimal place", () => {
    expect(formatQuantity(1.269, "kg")).toBe("1.269 kg");
    expect(formatQuantity(1.2, "kg")).toBe("1.2 kg");
    expect(quantityStep("g")).toBe(100);
    expect(quantityStep("kg")).toBe(0.25);
  });
});
