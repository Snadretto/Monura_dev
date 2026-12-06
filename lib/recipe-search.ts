export type RecipeSearchResult = { title: string; url: string };
export type RecipeSearchResponse = {
  provider: "betty-bossi";
  engine: "brave";
  status: "ok" | "unavailable" | "busy" | "rate_limited" | "error";
  results: RecipeSearchResult[];
  message?: string;
};

// A search index can ignore site operators. Apply this allowlist independently.
export function isBettyBossiRecipeUrl(value: unknown): value is string {
  if (typeof value !== "string" || value.length > 2048) return false;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && url.hostname === "www.bettybossi.ch" &&
      !url.username && !url.password && !url.port && !url.search && !url.hash &&
      (/^\/de\/rezepte\/rezept\/[a-z0-9]+(?:-[a-z0-9]+)*-\d+\/?$/.test(url.pathname) ||
       /^\/de\/Rezept\/ShowRezept\/[A-Za-z0-9_-]+$/.test(url.pathname));
  } catch { return false; }
}
