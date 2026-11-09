import { calendarDate, calendarDayNumber } from "@/lib/planning-dates";
import { parseServings, quantityDecimal } from "@/lib/quantities";
import { ValidationError } from "@/lib/server/errors";
import { expectedRevision, planningId, planningObject } from "@/lib/server/recipe-input";

export function planningDate(value: unknown): string {
  try { return calendarDate(value); }
  catch (error) { throw new ValidationError((error as Error).message); }
}

export function planningServings(value: unknown): string {
  try { return quantityDecimal(parseServings(value)); }
  catch (error) { throw new ValidationError((error as Error).message); }
}

export function planningRange(from: unknown, to: unknown) {
  const start = planningDate(from), end = planningDate(to);
  const days = calendarDayNumber(end) - calendarDayNumber(start) + 1;
  if (days < 1 || days > 366) throw new ValidationError("A planning range must contain between 1 and 366 calendar days.");
  return { start, end };
}

export function validateMealInput(value: unknown) {
  const payload = planningObject(value, ["recipe_id", "scheduled_on", "target_servings"]);
  return { recipeId: planningId(payload.recipe_id, "recipe_id"), scheduledOn: planningDate(payload.scheduled_on), targetServings: planningServings(payload.target_servings) };
}

export function validateMealUpdate(value: unknown) {
  const payload = planningObject(value, ["expected_revision", "scheduled_on", "target_servings"]);
  const revision = expectedRevision(payload.expected_revision);
  if (!("scheduled_on" in payload) && !("target_servings" in payload)) throw new ValidationError("Provide a date or target servings to update.");
  return { revision, scheduledOn: "scheduled_on" in payload ? planningDate(payload.scheduled_on) : undefined,
    targetServings: "target_servings" in payload ? planningServings(payload.target_servings) : undefined };
}

export function validateRunInput(value: unknown, partial = false) {
  const payload = planningObject(value, partial ? ["expected_revision", "start_on", "end_on", "shopping_list_id"] : ["start_on", "end_on", "shopping_list_id"]);
  const revision = partial ? expectedRevision(payload.expected_revision) : undefined;
  if (partial && Object.keys(payload).length === 1) throw new ValidationError("Provide a run field to update.");
  const list = payload.shopping_list_id;
  if ((!partial || "shopping_list_id" in payload) && (typeof list !== "number" || !Number.isSafeInteger(list) || list <= 0 || list > 2147483647)) {
    throw new ValidationError("shopping_list_id must be a positive integer.");
  }
  return { revision, startOn: !partial || "start_on" in payload ? planningDate(payload.start_on) : undefined,
    endOn: !partial || "end_on" in payload ? planningDate(payload.end_on) : undefined,
    shoppingListId: list as number | undefined };
}
