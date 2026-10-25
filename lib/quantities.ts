// Shared exact arithmetic. No module, database, browser or network dependencies.
export type QuantityUnit = "g" | "kg" | "ml" | "l" | "pcs";
export type BaseQuantityUnit = "g" | "ml" | "pcs";
export type QuantityDimension = "mass" | "volume" | "count";
export type ExactQuantity = Readonly<{ numerator: bigint; denominator: bigint }>;

const ZERO = BigInt(0);
const ONE = BigInt(1);
const THOUSAND = BigInt(1000);
export const MAX_BASE_QUANTITY = BigInt("1000000000000");

const UNITS: Readonly<Record<QuantityUnit, Readonly<{ dimension: QuantityDimension; baseUnit: BaseQuantityUnit; factor: bigint }>>> = {
  g: { dimension: "mass", baseUnit: "g", factor: ONE },
  kg: { dimension: "mass", baseUnit: "g", factor: THOUSAND },
  ml: { dimension: "volume", baseUnit: "ml", factor: ONE },
  l: { dimension: "volume", baseUnit: "ml", factor: THOUSAND },
  pcs: { dimension: "count", baseUnit: "pcs", factor: ONE }
};

export class QuantityError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "QuantityError";
  }
}

export function normalizeQuantityUnit(value: string): QuantityUnit | null {
  const unit = value.trim().toLowerCase();
  return Object.hasOwn(UNITS, unit) ? unit as QuantityUnit : null;
}

export function quantityUnitDefinition(value: string) {
  const unit = normalizeQuantityUnit(value);
  if (!unit) throw new QuantityError(`Unit '${value}' cannot be converted. Enter confirmed quantities in the target unit.`);
  return UNITS[unit];
}

export function areQuantityUnitsCompatible(from: string, to: string): boolean {
  const source = normalizeQuantityUnit(from), target = normalizeQuantityUnit(to);
  return source !== null && target !== null && UNITS[source].dimension === UNITS[target].dimension;
}

export function exactQuantity(numerator: bigint, denominator: bigint = ONE): ExactQuantity {
  if (denominator <= ZERO) throw new QuantityError("Quantity denominator must be positive.");
  let a = numerator < ZERO ? -numerator : numerator, b = denominator;
  while (b !== ZERO) [a, b] = [b, a % b];
  return Object.freeze({ numerator: numerator / a, denominator: denominator / a });
}

export function addQuantities(a: ExactQuantity, b: ExactQuantity): ExactQuantity {
  return exactQuantity(a.numerator * b.denominator + b.numerator * a.denominator, a.denominator * b.denominator);
}

export function subtractQuantities(a: ExactQuantity, b: ExactQuantity): ExactQuantity {
  return exactQuantity(a.numerator * b.denominator - b.numerator * a.denominator, a.denominator * b.denominator);
}

export function compareQuantities(a: ExactQuantity, b: ExactQuantity): number {
  const difference = a.numerator * b.denominator - b.numerator * a.denominator;
  return difference < ZERO ? -1 : difference > ZERO ? 1 : 0;
}

export function assertBaseQuantity(value: ExactQuantity): ExactQuantity {
  if (value.numerator < ZERO || value.numerator > MAX_BASE_QUANTITY * value.denominator) {
    throw new QuantityError("Quantity must be between zero and 1000000000000 base units.");
  }
  return value;
}

export function parseDecimalQuantity(
  value: unknown,
  options: { allowZero?: boolean; maximum?: bigint } = {}
): ExactQuantity {
  // Bound work before BigInt parsing, including inputs consisting of leading zeros.
  if (typeof value !== "string" || value.length > 64 || !/^\d+(?:\.\d{1,3})?$/.test(value)) {
    throw new QuantityError("Quantity must be a decimal string with at most three decimal places.");
  }
  const [whole, fraction = ""] = value.split(".");
  const scaled = BigInt(whole) * THOUSAND + BigInt(fraction.padEnd(3, "0"));
  const maximum = options.maximum ?? MAX_BASE_QUANTITY;
  if ((!options.allowZero && scaled === ZERO) || scaled > maximum * THOUSAND) {
    throw new QuantityError(`Quantity must be ${options.allowZero ? "zero or greater" : "positive"} and at most ${maximum}.`);
  }
  return exactQuantity(scaled, THOUSAND);
}

export function parseRecipeQuantity(value: unknown): ExactQuantity {
  return parseDecimalQuantity(value, { maximum: BigInt(1000000) });
}

export function parseServings(value: unknown): ExactQuantity {
  return parseDecimalQuantity(value, { maximum: THOUSAND });
}

export function convertQuantity(value: ExactQuantity, from: string, to: string): ExactQuantity {
  const source = quantityUnitDefinition(from), target = quantityUnitDefinition(to);
  if (source.dimension !== target.dimension) {
    throw new QuantityError(`Cannot convert ${from} to ${to}. Enter confirmed quantities in the target unit.`);
  }
  return exactQuantity(value.numerator * source.factor, value.denominator * target.factor);
}

export function toBaseQuantity(value: ExactQuantity, unit: string): ExactQuantity {
  return assertBaseQuantity(convertQuantity(value, unit, quantityUnitDefinition(unit).baseUnit));
}

export function scaleRecipeQuantity(quantity: unknown, unit: string, baseServings: unknown, targetServings: unknown): ExactQuantity {
  const amount = toBaseQuantity(parseRecipeQuantity(quantity), unit);
  const base = parseServings(baseServings), target = parseServings(targetServings);
  return assertBaseQuantity(exactQuantity(
    amount.numerator * target.numerator * base.denominator,
    amount.denominator * target.denominator * base.numerator
  ));
}

export function quantityDecimal(
  value: ExactQuantity,
  rounding: "exact" | "half_up" | "ceil" = "exact",
  decimalPlaces: 0 | 3 = 3
): string {
  if (value.numerator < ZERO) throw new QuantityError("Quantity must be zero or greater.");
  const factor = decimalPlaces === 0 ? ONE : THOUSAND;
  const scaled = value.numerator * factor;
  let integer = scaled / value.denominator;
  const remainder = scaled % value.denominator;
  if (rounding === "exact" && remainder !== ZERO) {
    throw new QuantityError("Conversion would lose precision. Target quantities must fit three decimal places.");
  }
  if ((rounding === "ceil" && remainder !== ZERO) ||
      (rounding === "half_up" && remainder * BigInt(2) >= value.denominator)) integer += ONE;
  const whole = String(integer / factor);
  if (decimalPlaces === 0) return whole;
  const fraction = String(integer % factor).padStart(3, "0").replace(/0+$/, "");
  return fraction ? `${whole}.${fraction}` : whole;
}

export function quantityDisplay(value: ExactQuantity): string {
  if (value.numerator > ZERO && value.numerator * THOUSAND < value.denominator) return "<0.001";
  return quantityDecimal(value, "half_up");
}

export function purchaseQuantity(value: ExactQuantity, unit: BaseQuantityUnit): ExactQuantity {
  assertBaseQuantity(value);
  return parseDecimalQuantity(quantityDecimal(value, "ceil", unit === "pcs" ? 0 : 3), { allowZero: true });
}

export function quantityFraction(value: ExactQuantity): { numerator: string; denominator: string } {
  return { numerator: String(value.numerator), denominator: String(value.denominator) };
}
