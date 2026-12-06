import type { RecipeSearchResponse } from "@/lib/recipe-search";
import { ValidationError } from "@/lib/server/errors";
import { withHouseholdOperation, type HouseholdContext } from "@/lib/server/households/context";
import { planningObject, planningText } from "@/lib/server/recipe-input";
import { fetchBettyBossiSearch, RecipeSearchProviderError } from "@/lib/server/recipe-sources/brave-search";

let active = 0, nextRequestAt = 0, month = "", used = 0;
const response = (status: RecipeSearchResponse["status"], message: string): RecipeSearchResponse =>
  ({ provider: "betty-bossi", engine: "brave", status, results: [], message });

export function searchRecipeSource(context: HouseholdContext, value: unknown, signal?: AbortSignal) {
  return withHouseholdOperation(context, "recipes", async (): Promise<RecipeSearchResponse> => {
    const payload = planningObject(value, ["provider", "query", "terms_accepted"]);
    if (payload.provider !== "betty-bossi") throw new ValidationError("Choose the supported Betty Bossi source.");
    if (payload.terms_accepted !== true) throw new ValidationError("Accept the search conditions before searching.");
    const query = planningText(payload.query, "search query", 120, true).replace(/\s+/g, " ");
    if (!/^[\p{L}\p{M}\p{N} '\u2019,()-]+$/u.test(query)) throw new ValidationError("Use recipe names or ingredients without search operators or links.");
    const key = process.env.MONURA_RECIPE_SEARCH_BRAVE_API_KEY?.trim();
    const limit = Number(process.env.MONURA_RECIPE_SEARCH_MONTHLY_LIMIT || "500");
    if (process.env.MONURA_RECIPE_SEARCH_ENABLED !== "true" || !key || !/^[\x21-\x7e]{1,512}$/.test(key) ||
        !Number.isSafeInteger(limit) || limit < 1 || limit > 1_000_000) {
      return response("unavailable", "External recipe search is not configured. Ask the installation operator to enable it. Your recipe book and URL import remain available.");
    }
    signal?.throwIfAborted();
    const now = Date.now(), currentMonth = new Date(now).toISOString().slice(0, 7);
    if (month !== currentMonth) { month = currentMonth; used = 0; }
    if (used >= limit) return response("rate_limited", "This app process has reached its monthly search limit. Use a source URL or try again next month.");
    if (active >= 2 || now < nextRequestAt) return response("busy", "Recipe search is busy or cooling down. Try again shortly.");
    active++; used++; nextRequestAt = now + 1000;
    try {
      // Only the submitted search text and fixed locale/source options leave Monura.
      const results = await fetchBettyBossiSearch(query, key, signal);
      signal?.throwIfAborted();
      return { provider: "betty-bossi", engine: "brave", status: "ok", results };
    } catch (error) {
      if (signal?.aborted) throw signal.reason;
      if (error instanceof RecipeSearchProviderError && error.kind === "rate_limited") {
        nextRequestAt = Math.max(nextRequestAt, Date.now() + error.retryAfterMs);
        return response("rate_limited", "The search provider has reached its limit. Try again later or use a source URL.");
      }
      return response("error", "The search provider is unavailable. Try again later or use a source URL.");
    } finally { active--; }
  });
}
