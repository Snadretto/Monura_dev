import { calendarDate, calendarDayNumber } from "@/lib/planning-dates";
import {
  addQuantities, areQuantityUnitsCompatible, assertBaseQuantity, compareQuantities,
  exactQuantity, parseDecimalQuantity, parseServings, purchaseQuantity, QuantityError,
  quantityDisplay, quantityFraction, quantityUnitDefinition, scaleRecipeQuantity,
  subtractQuantities, toBaseQuantity, type ExactQuantity
} from "@/lib/quantities";
import type {
  PantryStockPositionInput, PlannedMeal, PlanningDemandIngredient, PlanningDemandQuantity,
  PlanningDemandResult, PlanningDemandReview, PlanningDemandSource, PlanningDemandStock,
  PlanningExpiryApproval, PlanningIngredient, ProcurementRun
} from "@/lib/types";

const zero = exactQuantity(BigInt(0));
const view = (value: ExactQuantity): PlanningDemandQuantity => ({ exact: quantityFraction(value), display: quantityDisplay(value) });
const minimum = (a: ExactQuantity, b: ExactQuantity) => compareQuantities(a, b) < 0 ? a : b;
const orderText = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;
function fail(message: string): never { throw new QuantityError(message); }

function uniqueBy<T>(values: readonly T[], key: (value: T) => string | number, label: string): Map<string | number, T> {
  const result = new Map<string | number, T>();
  for (const value of values) {
    const id = key(value);
    if (result.has(id)) fail(`Duplicate ${label}.`);
    result.set(id, value);
  }
  return result;
}

type Contribution = { source: PlanningDemandSource; amount: ExactQuantity | null };
type Group = { ingredient: Readonly<PlanningIngredient>; total: ExactQuantity; contributions: Contribution[] };
type Position = { input: PantryStockPositionInput; amount: ExactQuantity | null; remaining: ExactQuantity; eligible: boolean; validDate: boolean };

/** Pure whole-run calculation. Inputs must come from checked, household-bound
 * server reads; this function grants no authority and performs no I/O or mutation.
 * A null stock read blocks shortages/purchases rather than assuming empty stock.
 */
export function calculatePlanningDemand(input: {
  run: Readonly<ProcurementRun>;
  meals: readonly Readonly<PlannedMeal>[];
  ingredients: readonly Readonly<PlanningIngredient>[];
  stock: PlanningDemandStock | null;
  expiryApprovals?: readonly PlanningExpiryApproval[];
}): PlanningDemandResult {
  const { run, stock } = input;
  const start = calendarDate(run.startOn), end = calendarDate(run.endOn);
  const days = calendarDayNumber(end) - calendarDayNumber(start) + 1;
  if (run.status !== "active" || days < 1 || days > 366) fail("Calculate one active run spanning 1–366 calendar days.");
  uniqueBy(input.meals, meal => meal.id, "meal ID");
  const ingredients = uniqueBy(input.ingredients, ingredient => ingredient.id, "ingredient ID");
  // The database enforces this too. Reject duplicate input instead of granting two
  // independent budgets to the same Pantry item in an offline calculation.
  const linked = input.ingredients.filter(ingredient => ingredient.pantryReferenceId !== null);
  uniqueBy(linked, ingredient => ingredient.pantryReferenceId!, "Pantry reference");
  uniqueBy(linked, ingredient => ingredient.pantryStandardItemId!, "Pantry item link");
  for (const ingredient of input.ingredients) {
    if ((ingredient.pantryReferenceId === null) !== (ingredient.pantryStandardItemId === null)) fail("Ingredient Pantry references must contain both identities.");
  }
  const meals = input.meals.filter(meal => {
    const date = calendarDate(meal.scheduledOn);
    return date >= start && date <= end;
  }).sort((a, b) => orderText(a.scheduledOn, b.scheduledOn) || orderText(a.createdAt, b.createdAt) || orderText(a.id, b.id));
  if (meals.length > 1000) fail("A procurement run may contain at most 1000 meals.");
  const groups = new Map<string, Group>();
  for (const meal of meals) {
    const recipe = meal.recipeSnapshot;
    if (recipe.schemaVersion !== 1 || !recipe.ingredients.length || recipe.ingredients.length > 200) fail("Use a checked recipe snapshot with 1–200 rows.");
    parseServings(recipe.baseServings); parseServings(meal.targetServings);
    uniqueBy(recipe.ingredients, row => row.id, "recipe line ID");
    for (const row of recipe.ingredients) {
      const ingredient = ingredients.get(row.ingredientId) ?? fail("A snapshot ingredient is missing from the checked catalog.");
      quantityUnitDefinition(ingredient.unit);
      const note = row.quantity === null && row.unit === null;
      if (note && !row.note.trim()) fail("Unquantified ingredients require a note.");
      if (!note && (row.quantity === null || row.unit === null || !areQuantityUnitsCompatible(row.unit, ingredient.unit))) fail("Recipe amounts must have compatible ingredient units.");
      const amount = note ? null : scaleRecipeQuantity(row.quantity, row.unit!, recipe.baseServings, meal.targetServings);
      let group = groups.get(ingredient.id);
      if (!group) { group = { ingredient, total: zero, contributions: [] }; groups.set(ingredient.id, group); }
      if (amount) group.total = assertBaseQuantity(addQuantities(group.total, amount));
      group.contributions.push({ amount, source: {
        mealId: meal.id, mealRevision: meal.revision, scheduledOn: meal.scheduledOn,
        recipeId: recipe.recipeId, recipeRevision: recipe.recipeRevision, recipeTitle: recipe.title,
        recipeLineId: row.id, ingredientName: row.ingredientName, note: row.note,
        baseServings: recipe.baseServings, targetServings: meal.targetServings,
        demand: amount ? view(amount) : null, allocatedStock: null, shortage: null, allocations: []
      } });
    }
  }
  const catalog = uniqueBy(stock?.catalog ?? [], item => item.id, "Pantry catalog ID");
  uniqueBy(stock?.catalog ?? [], item => item.referenceId, "Pantry catalog reference");
  const positions = uniqueBy(stock?.positions ?? [], position => position.id, "stock position ID");
  const approvals = new Set<string>();
  for (const approval of input.expiryApprovals ?? []) {
    const position = positions.get(approval.positionId), item = catalog.get(approval.standardItemId);
    const group = [...groups.values()].find(value => value.ingredient.pantryStandardItemId === approval.standardItemId && value.ingredient.pantryReferenceId === approval.referenceId);
    const date = calendarDate(approval.scheduledOn);
    if (!position || !item || item.referenceId !== approval.referenceId || position.standardItemId !== item.id ||
        position.quantity !== approval.quantity || position.unit !== approval.unit || position.bestBefore !== approval.bestBefore ||
        !position.bestBefore || calendarDate(position.bestBefore) >= date ||
        !group?.contributions.some(value => value.amount !== null && value.source.scheduledOn === date) ||
        !areQuantityUnitsCompatible(item.unit, group.ingredient.unit) || !areQuantityUnitsCompatible(position.unit, group.ingredient.unit)) {
      fail("An expiry decision no longer matches the stock position and cooking date.");
    }
    toBaseQuantity(parseDecimalQuantity(position.quantity, { allowZero: true }), position.unit);
    const key = JSON.stringify([position.id, date]);
    if (approvals.has(key)) fail("Duplicate expiry decision.");
    approvals.add(key);
  }
  const result: PlanningDemandResult = {
    schemaVersion: 1, run: { id: run.id, revision: run.revision, startOn: start, endOn: end },
    stockReadAt: stock?.readAt ?? null, stockUnavailable: stock === null, ingredients: [], reviews: []
  };
  const reviewIds = new Set<string>();
  const review = (row: Omit<PlanningDemandReview, "id">, target?: PlanningDemandIngredient) => {
    const id = JSON.stringify([row.code, row.ingredientId, row.mealId, row.recipeLineId, row.positionId, row.scheduledOn]);
    if (!reviewIds.has(id)) {
      reviewIds.add(id);
      result.reviews.push({ id, ...row }); target?.reviewIds.push(id);
    }
  };
  if (!stock) review({ code: "stock_unavailable", ingredientId: null, mealId: null, recipeLineId: null, positionId: null, scheduledOn: null });
  const positionsByItem = new Map<number, PantryStockPositionInput[]>();
  for (const position of positions.values()) {
    if (position.standardItemId === null) continue;
    const rows = positionsByItem.get(position.standardItemId) ?? [];
    rows.push(position); positionsByItem.set(position.standardItemId, rows);
  }
  for (const [ingredientId, group] of [...groups.entries()].sort(([a], [b]) => orderText(a, b))) {
    const { ingredient, contributions } = group;
    const measured = contributions.some(value => value.amount !== null);
    const target: PlanningDemandIngredient = {
      ingredientId, ingredientName: ingredient.name, baseUnit: quantityUnitDefinition(ingredient.unit).baseUnit,
      totalDemand: measured ? view(group.total) : null, readStock: null, eligibleStock: null,
      allocatedStock: null, remainingStock: null, remainingEligibleStock: null,
      shortage: null, purchase: null, roundingExtra: null,
      sources: contributions.map(value => value.source), positions: [], reviewIds: []
    };
    result.ingredients.push(target);
    const addReview = (code: PlanningDemandReview["code"], positionId: number | null = null, source?: PlanningDemandSource, expiryApproved?: boolean) => review({
      code, ingredientId, mealId: source?.mealId ?? null, recipeLineId: code === "unquantified" ? source?.recipeLineId ?? null : null,
      positionId, scheduledOn: source?.scheduledOn ?? null, ...(expiryApproved === undefined ? {} : { expiryApproved })
    }, target);
    for (const { amount, source } of contributions) if (amount === null) addReview("unquantified", null, source);
    if (ingredient.pantryReferenceId === null) addReview("unmapped");
    const item = ingredient.pantryStandardItemId === null ? undefined : catalog.get(ingredient.pantryStandardItemId);
    let usable = false;
    if (stock && ingredient.pantryReferenceId !== null) {
      if (!item || item.referenceId !== ingredient.pantryReferenceId) addReview("missing_reference");
      else if (!areQuantityUnitsCompatible(item.unit, ingredient.unit)) addReview("incompatible_unit");
      else usable = true;
    }
    const dates = [...new Set(contributions.filter(value => value.amount !== null).map(value => value.source.scheduledOn))];
    // Validate in ID order too, so review ordering is independent of read order.
    const rows = usable ? [...(positionsByItem.get(item!.id) ?? [])].sort((a, b) => a.id - b.id) : [];
    const budgets: Position[] = rows.map(position => {
      let amount: ExactQuantity | null = null, validDate = true;
      if (!areQuantityUnitsCompatible(position.unit, ingredient.unit)) addReview("incompatible_unit", position.id);
      else {
        try { amount = toBaseQuantity(parseDecimalQuantity(position.quantity, { allowZero: true }), position.unit); }
        catch { addReview("invalid_stock_quantity", position.id); }
      }
      if (position.bestBefore !== null) {
        try { calendarDate(position.bestBefore); }
        catch { validDate = false; addReview("invalid_best_before", position.id); }
      }
      const eligible = amount !== null && validDate && dates.some(date => !position.bestBefore || position.bestBefore >= date || approvals.has(JSON.stringify([position.id, date])));
      return { input: position, amount, remaining: amount ?? zero, eligible, validDate };
    }).sort((a, b) => {
      const aDate = a.validDate ? a.input.bestBefore : null, bDate = b.validDate ? b.input.bestBefore : null;
      return aDate === bDate ? a.input.id - b.input.id : aDate === null ? 1 : bDate === null ? -1 : orderText(aDate, bDate);
    });
    let read = zero, eligible = zero, allocated = zero;
    for (const position of budgets) {
      if (position.amount) read = assertBaseQuantity(addQuantities(read, position.amount));
      if (position.eligible) eligible = assertBaseQuantity(addQuantities(eligible, position.amount!));
    }
    for (const { amount, source } of contributions) {
      if (amount === null || !stock) continue;
      let needed = amount, used = zero;
      for (const position of budgets) {
        if (position.amount === null || !position.validDate || compareQuantities(position.remaining, zero) <= 0) continue;
        const expired = position.input.bestBefore !== null && position.input.bestBefore < source.scheduledOn;
        const approved = expired && approvals.has(JSON.stringify([position.input.id, source.scheduledOn]));
        if (expired) addReview("expiry_review", position.input.id, source, approved);
        if ((expired && !approved) || compareQuantities(needed, zero) <= 0) continue;
        const assigned = minimum(needed, position.remaining);
        needed = subtractQuantities(needed, assigned); used = addQuantities(used, assigned);
        position.remaining = subtractQuantities(position.remaining, assigned);
        source.allocations.push({ positionId: position.input.id, quantity: view(assigned), expiryApproved: approved });
      }
      source.allocatedStock = view(used); source.shortage = view(needed); allocated = addQuantities(allocated, used);
    }
    target.positions = budgets.map(position => ({
      position: { ...position.input }, readQuantity: position.amount ? view(position.amount) : null,
      eligibleQuantity: position.amount && position.validDate ? view(position.eligible ? position.amount : zero) : null,
      allocatedQuantity: position.amount ? view(subtractQuantities(position.amount, position.remaining)) : null,
      remainingQuantity: position.amount ? view(position.remaining) : null
    }));
    if (usable) {
      target.readStock = view(read); target.eligibleStock = view(eligible);
      target.remainingStock = view(subtractQuantities(read, allocated));
      target.remainingEligibleStock = view(subtractQuantities(eligible, allocated));
    }
    if (measured && stock) {
      const shortage = subtractQuantities(group.total, allocated);
      const purchase = purchaseQuantity(shortage, target.baseUnit);
      target.allocatedStock = view(allocated); target.shortage = view(shortage);
      target.purchase = view(purchase); target.roundingExtra = view(subtractQuantities(purchase, shortage));
    }
  }
  return result;
}
