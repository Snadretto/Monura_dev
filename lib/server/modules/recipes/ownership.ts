export const RECIPES_TABLE_PAIRS = [
  ["planning_starter_recipe_imports", "recipes_starter_recipe_imports"],
  ["planning_starter_ingredient_links", "recipes_starter_ingredient_links"],
  ["planning_meal_ingredients", "recipes_meal_ingredients"],
  ["planning_meals", "recipes_meals"],
  ["planning_recipe_ingredients", "recipes_recipe_ingredients"],
  ["planning_recipes", "recipes_recipes"],
  ["planning_ingredients", "recipes_ingredients"]
] as const;
export const RECIPES_TABLES: readonly string[] = RECIPES_TABLE_PAIRS.map(([, target]) => target);
export const LEGACY_RECIPE_TABLES: readonly string[] = RECIPES_TABLE_PAIRS.map(([source]) => source);
export const RETAINED_PLANNING_TABLES = ["shopping_list_items", "planning_procurement_previews", "planning_procurement_runs", "shopping_lists"] as const;
