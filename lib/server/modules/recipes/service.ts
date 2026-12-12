// Owning #90 API entry. The production rollout gate remains closed through the
// integrated release; no Planning service or pre-handover fallback is imported.
export {
  createIngredient, deleteIngredient, fetchIngredients, getIngredient, updateIngredient,
  createRecipe, fetchRecipes, getRecipe, getRecipeSnapshot, updateRecipe
} from "./recipe-service";
export { fetchPlannedMeals, getPlannedMeal, createPlannedMeal, updatePlannedMeal, refreshPlannedMeal, deletePlannedMeal } from "./meal-service";
export { fetchStarterCatalog, importStarterRecipes } from "./starter-service";
export { previewRecipeUrlImport, saveImportedRecipe } from "./recipe-import-service";

export { readRecipesProcurementSource, readRecipeMealRange } from "./integration-service";
export { fetchCookingBookingSources, readCookingBookingSource } from "./integration-service";
export { setRecipePantryLink, validatePantryLink } from "./pantry-link-service";
