export const PANTRY_QUANTITY_DECIMAL_PLACES = 3;

export const PANTRY_UNIT_OPTIONS = [
  { value: "pcs", label: "pcs (pieces)", inputStep: "1", adjustmentStep: 1 },
  { value: "g", label: "g (grams)", inputStep: "1", adjustmentStep: 100 },
  { value: "kg", label: "kg (kilograms)", inputStep: "0.001", adjustmentStep: 0.25 },
  { value: "ml", label: "ml (millilitres)", inputStep: "1", adjustmentStep: 100 },
  { value: "l", label: "l (litres)", inputStep: "0.001", adjustmentStep: 0.25 },
  { value: "pack", label: "pack (packages)", inputStep: "1", adjustmentStep: 1 },
  { value: "bag", label: "bag", inputStep: "1", adjustmentStep: 1 },
  { value: "bottle", label: "bottle", inputStep: "1", adjustmentStep: 1 },
  { value: "can", label: "can", inputStep: "1", adjustmentStep: 1 },
  { value: "jar", label: "jar", inputStep: "1", adjustmentStep: 1 },
  { value: "box", label: "box", inputStep: "1", adjustmentStep: 1 },
  { value: "carton", label: "carton", inputStep: "1", adjustmentStep: 1 }
] as const;

export function isStandardPantryUnit(unit: string): boolean {
  const normalized = unit.trim().toLowerCase();
  return PANTRY_UNIT_OPTIONS.some((option) => option.value === normalized);
}

export function pantryQuantityInputStep(unit: string): string {
  const normalized = unit.trim().toLowerCase();
  return PANTRY_UNIT_OPTIONS.find((option) => option.value === normalized)?.inputStep ?? "0.001";
}

export function pantryQuantityAdjustmentStep(unit: string): number {
  const normalized = unit.trim().toLowerCase();
  return PANTRY_UNIT_OPTIONS.find((option) => option.value === normalized)?.adjustmentStep ?? 1;
}

export function roundPantryQuantity(quantity: number): number {
  const factor = 10 ** PANTRY_QUANTITY_DECIMAL_PLACES;
  return Math.round((quantity + Number.EPSILON) * factor) / factor;
}
