import {
  normalizeQuantityUnit, parseRecipeQuantity, parseServings, QuantityError, quantityDecimal,
  type QuantityUnit
} from "@/lib/quantities";
import { ValidationError } from "@/lib/server/errors";

export type RecipeLineInput = { ingredient_id: string; quantity: string | null; unit: QuantityUnit | null; note: string };
export type RecipeInput = { title: string; base_servings: string; instructions: string; source_url: string | null; ingredients: RecipeLineInput[] };
export type RecipeUpdate = Partial<RecipeInput> & { expected_revision: number; archived?: boolean };

export function planningId(value: unknown, label = "id"): string {
  if (typeof value !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)) {
    throw new ValidationError(`${label} must be a UUID.`);
  }
  return value.toLowerCase();
}

export function planningText(value: unknown, label: string, maximum: number, required = false): string {
  if (typeof value !== "string") throw new ValidationError(`${label} must be a string.`);
  const text = value.trim();
  if (required && !text) throw new ValidationError(`${label} is required.`);
  if (text.length > maximum) throw new ValidationError(`${label} must be at most ${maximum} characters.`);
  return text;
}

export function planningObject(value: unknown, allowed: readonly string[]): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new ValidationError("Request body must be a JSON object.");
  const payload = value as Record<string, unknown>;
  const unexpected = Object.keys(payload).filter(key => !allowed.includes(key)).sort();
  if (unexpected.length) throw new ValidationError(`Unexpected field(s): ${unexpected.join(", ")}.`);
  return payload;
}

export function expectedRevision(value: unknown): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1 || value > 2147483647) {
    throw new ValidationError("expected_revision must be a positive integer revision.");
  }
  return value;
}

export function recipeUnit(value: unknown): QuantityUnit {
  const unit = typeof value === "string" ? normalizeQuantityUnit(value) : null;
  if (!unit) throw new ValidationError("unit must be g, kg, ml, l or pcs.");
  return unit;
}

function decimal(value: unknown, label: string, servings = false): string {
  try { return quantityDecimal(servings ? parseServings(value) : parseRecipeQuantity(value)); }
  catch (error) {
    if (error instanceof QuantityError) throw new ValidationError(`${label}: ${error.message}`);
    throw error;
  }
}

function sourceUrl(value: unknown): string | null {
  if (value === null) return null;
  const text = planningText(value, "source_url", 2048, true);
  let url: URL;
  try { url = new URL(text); }
  catch { throw new ValidationError("source_url must be an HTTP(S) URL without user information."); }
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) {
    throw new ValidationError("source_url must be an HTTP(S) URL without user information.");
  }
  const normalized = url.toString();
  if (normalized.length > 2048) throw new ValidationError("source_url must be at most 2048 characters.");
  return normalized;
}

function ingredientLines(value: unknown): RecipeLineInput[] {
  if (!Array.isArray(value) || value.length < 1 || value.length > 200) {
    throw new ValidationError("ingredients must contain between 1 and 200 rows.");
  }
  return value.map((row, index) => {
    const payload = planningObject(row, ["ingredient_id", "quantity", "unit", "note"]);
    const ingredient_id = planningId(payload.ingredient_id, `ingredients[${index}].ingredient_id`);
    const note = planningText("note" in payload ? payload.note : "", `ingredients[${index}].note`, 1000);
    if (payload.quantity === null && payload.unit === null) {
      if (!note) throw new ValidationError(`ingredients[${index}].note is required for an unquantified ingredient.`);
      return { ingredient_id, quantity: null, unit: null, note };
    }
    return { ingredient_id, quantity: decimal(payload.quantity, `ingredients[${index}].quantity`), unit: recipeUnit(payload.unit), note };
  });
}

export function validateRecipeInput(value: unknown): RecipeInput {
  const payload = planningObject(value, ["title", "base_servings", "instructions", "source_url", "ingredients"]);
  return {
    title: planningText(payload.title, "title", 120, true),
    base_servings: decimal(payload.base_servings, "base_servings", true),
    instructions: planningText("instructions" in payload ? payload.instructions : "", "instructions", 20000),
    source_url: sourceUrl(payload.source_url ?? null),
    ingredients: ingredientLines(payload.ingredients)
  };
}

export function validateRecipeUpdate(value: unknown): RecipeUpdate {
  const payload = planningObject(value, ["expected_revision", "title", "base_servings", "instructions", "source_url", "ingredients", "archived"]);
  const result: RecipeUpdate = { expected_revision: expectedRevision(payload.expected_revision) };
  if ("title" in payload) result.title = planningText(payload.title, "title", 120, true);
  if ("base_servings" in payload) result.base_servings = decimal(payload.base_servings, "base_servings", true);
  if ("instructions" in payload) result.instructions = planningText(payload.instructions, "instructions", 20000);
  if ("source_url" in payload) result.source_url = sourceUrl(payload.source_url);
  if ("ingredients" in payload) result.ingredients = ingredientLines(payload.ingredients);
  if ("archived" in payload) {
    if (typeof payload.archived !== "boolean") throw new ValidationError("archived must be a boolean.");
    result.archived = payload.archived;
  }
  if (Object.keys(result).length === 1) throw new ValidationError("Provide at least one field to update.");
  return result;
}

export function recipeSearchFilters(search = "", archived = "false") {
  if (!["false", "true", "all"].includes(archived)) throw new ValidationError("archived must be false, true or all.");
  return { search: planningText(search, "search", 120), archived: archived as "false" | "true" | "all" };
}
