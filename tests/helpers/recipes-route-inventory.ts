import { readFileSync } from "node:fs";
import path from "node:path";

export const RECIPES_ROUTE_ALIASES: Readonly<Record<string, string>> = Object.freeze({
  "app/api/planning/pantry-stock/route.ts": "app/api/recipes/pantry-stock/route.ts",
  "app/api/planning/ingredients/[id]/pantry-link/route.ts": "app/api/recipes/ingredients/[id]/pantry-link/route.ts",
  "app/api/planning/recipes/route.ts": "app/api/recipes/route.ts",
  "app/api/planning/recipes/[id]/route.ts": "app/api/recipes/[id]/route.ts",
  "app/api/planning/ingredients/route.ts": "app/api/recipes/ingredients/route.ts",
  "app/api/planning/ingredients/[id]/route.ts": "app/api/recipes/ingredients/[id]/route.ts",
  "app/api/planning/meals/route.ts": "app/api/recipes/meals/route.ts",
  "app/api/planning/meals/[id]/route.ts": "app/api/recipes/meals/[id]/route.ts",
  "app/api/planning/meals/[id]/refresh-recipe/route.ts": "app/api/recipes/meals/[id]/refresh-recipe/route.ts",
  "app/api/planning/recipe-import/route.ts": "app/api/recipes/import/route.ts",
  "app/api/planning/recipe-import/confirm/route.ts": "app/api/recipes/import/confirm/route.ts",
  "app/api/planning/starter-recipes/route.ts": "app/api/recipes/starter-recipes/route.ts"
});
export const RECIPES_CANONICAL_ROUTES = [...Object.values(RECIPES_ROUTE_ALIASES), "app/api/recipes/stock-bookings/route.ts"];

export function guardedRouteSource(file: string): string {
  const original = readFileSync(path.resolve(file), "utf8");
  const target = RECIPES_ROUTE_ALIASES[file];
  if (!target) return original;
  const canonical = readFileSync(path.resolve(target), "utf8");
  const methods = [...canonical.matchAll(/export async function (GET|POST|PUT|PATCH|DELETE)\(/g)].map(match => match[1]);
  const expected = `export const dynamic = "force-dynamic";\nexport { ${methods.join(", ")} } from "@/${target.slice(0, -3)}";`;
  if (original.replace(/^\/\/[^\n]*\n/gm, "").trim() !== expected) {
    throw new Error(`Recipe alias must exclusively re-export the exact owning handlers: ${file}`);
  }
  return canonical;
}

export function owningRouteGuard(file: string, method: string, owner: string): string {
  const canonical = RECIPES_ROUTE_ALIASES[file] ?? file;
  if (/app\/api\/(planning|recipes)\/stock-bookings\/route.ts/.test(canonical)) return method === "GET" ? "stockBookingWorkspaceRoute(request," : "confirmStockBookingRoute(request,";
  if (canonical.includes("pantry-stock/") || canonical.includes("pantry-link/") || /procurement-runs\/\[id\]\/(preview|confirm)/.test(canonical)) return "withRecipesIntegration(request,";
  if ((canonical === "app/api/recipes/meals/route.ts" && method === "POST") || (canonical === "app/api/recipes/meals/[id]/route.ts" && method === "PATCH")) return "withRecipesMealMutation(request,";
  if ((canonical === "app/api/planning/procurement-runs/route.ts" && method === "POST") || canonical === "app/api/planning/procurement-runs/[id]/route.ts") return "changeProcurementRun(request,";
  return `withHouseholdApiTransaction(request, "${owner}"`;
}
