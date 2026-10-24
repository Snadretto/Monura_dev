import { describe, expect, it } from "vitest";
import { SWISS_STARTER_CATALOG as catalog } from "@/lib/server/modules/planning/starter-service";
import { validateRecipeInput } from "@/lib/server/modules/planning/recipe-validation";
import { scaledRecipeAmount } from "@/lib/client/recipe-helpers";

describe("shipped Swiss starter content", () => {
  it("contains all 50 approved titles with unique stable identities and complete original instructions", () => {
    expect(catalog.version).toBe(1);
    expect(catalog.recipes).toHaveLength(50);
    expect(new Set(catalog.recipes.map(row => row.id)).size).toBe(50);
    expect(new Set(catalog.ingredients.map(row => row.id)).size).toBe(catalog.ingredients.length);
    const titles = ["Älplermagronen mit Apfelmus", "Ghackets mit Hörnli und Apfelmus", "Zürcher Geschnetzeltes mit Rösti", "Rösti mit Spiegelei", "Bratwurst an Zwiebelsauce mit Rösti", "Schweizer Cordon bleu mit Kartoffeln", "Riz Casimir", "Hackbraten mit Kartoffelstock", "Käsewähe", "Spinatwähe", "Walliser Cholera", "Capuns mit Salsiz", "Pizokel mit Gemüse und Bergkäse", "Bündner Gerstensuppe", "Papet vaudois mit Saucisson", "Tessiner Safranrisotto", "Polenta mit Pilzragout", "Fondue moitié-moitié", "Raclette mit Gschwellti", "Basler Mehlsuppe", "Birchermüesli", "Butterzopf", "Apfelwähe", "Aargauer Rüeblitorte", "Bündner Nusstorte", "Berner Platte", "Luzerner Chügelipastete", "Suure Mocke mit Spätzli", "Siedfleisch mit Bouillongemüse", "Fleischvögel mit Kartoffelstock", "Eglifilets nach Müllerinart", "Felchenfilets an Weissweinsauce", "Maluns mit Apfelmus", "Plain in Pigna", "Pizzoccheri aus dem Puschlav", "Glarner Schabzigerhörnli", "Soupe de chalet (Freiburger Hüttensuppe)", "Rheintaler Ribel mit Apfelmus", "St. Galler Brot", "Tessiner Brot", "Cuchaule (Freiburger Safranbrot)", "Walliser Roggenbrot", "Grittibänz", "Zuger Kirschtorte", "Glarner Pastete", "Basler Läckerli", "Vermicelles", "Meringues mit Doppelrahm", "Torta di pane (Tessiner Brotkuchen)", "Murtner Nidelkuchen"];
    expect(catalog.recipes.map(recipe => recipe.title)).toEqual(titles);
    for (const recipe of catalog.recipes) {
      expect(recipe.version).toBeGreaterThan(0);
      expect(recipe.instructions.startsWith(recipe.yieldNote)).toBe(true);
      expect(recipe.instructions).toMatch(/\n\n3\. /);
      expect(recipe.sourceUrl).toMatch(/^https:\/\//);
      expect(recipe.ingredients.length).toBeGreaterThan(3);
    }
  });
  it("passes the existing recipe contract for every quantity, note and serving basis", () => {
    for (const recipe of catalog.recipes) {
      const value = { title: recipe.title, base_servings: recipe.baseServings, instructions: recipe.instructions, source_url: recipe.sourceUrl,
        ingredients: recipe.ingredients.map(line => {
          const definition = catalog.ingredients.find(row => row.id === line.ingredientId)!;
          expect(definition).toBeDefined();
          if (line.unit !== null) expect(line.unit).toBe(definition.unit);
          else expect(line.note.length).toBeGreaterThan(0);
          return { ingredient_id: "00000000-0000-4000-8000-000000000001", quantity: line.quantity, unit: line.unit, note: line.note };
        }) };
      expect(validateRecipeInput(value)).toEqual(value);
      expect(Number(recipe.baseServings)).toBeGreaterThan(0);
    }
  });
  it("scales measured and fractional ingredients while retaining manual checks", () => {
    const recipe = catalog.recipes.find(row => row.title === "Rösti mit Spiegelei")!;
    const eggs = recipe.ingredients.find(line => line.unit === "pcs")!;
    expect(scaledRecipeAmount({ ...eggs, id: "line", ingredientId: "egg", ingredientName: "Eier" }, "4", "1.5")).toContain("1.5");
    const salt = recipe.ingredients.find(line => line.quantity === null)!;
    expect(scaledRecipeAmount({ ...salt, id: "salt", ingredientId: "salt", ingredientName: "Salz" }, "4", "2")).toMatch(/manual/i);
  });
});
