import { describe, expect, it } from "vitest";
import { importedIngredient, importedText, parseRecipePage } from "@/lib/server/modules/planning/recipe-import-parser";

const source = "https://recipes.example.org/rice";
const recipe = (overrides = {}) => ({ "@context": "https://schema.org", "@type": "Recipe", name: "Rice &amp; peas", recipeYield: "4 Portionen",
  author: { "@type": "Person", name: "Synthetic cook" }, publisher: { name: "Synthetic kitchen" },
  recipeIngredient: ["300 g Reis", "½ l Wasser", "1 EL Öl", "Salz nach Bedarf"],
  recipeInstructions: [{ "@type": "HowToSection", name: "Cook", itemListElement: [{ "@type": "HowToStep", text: "<p>Boil &amp; stir.</p>" }] }, { text: "Serve warm." }], ...overrides });
const page = (data: unknown) => `<html><body><script type="application/ld+json">${JSON.stringify(data).replaceAll("<", "\\u003c")}</script></body></html>`;

describe("offline Schema.org recipe import", () => {
  it("extracts a household draft with provenance, exact amounts, manual checks and ordered sections", () => {
    const result = parseRecipePage(page({ "@graph": [{ "@type": "WebSite" }, recipe()] }), source);
    expect(result.sourceUrl).toBe(source);
    expect(result.recipes).toHaveLength(1);
    expect(result.recipes[0]).toMatchObject({ title: "Rice & peas", baseServings: "4", originalYield: "4 Portionen", attribution: "Synthetic cook · Synthetic kitchen",
      instructions: "Cook\nBoil & stir.\nServe warm.", ingredients: [
        { original: "300 g Reis", name: "Reis", quantity: "300", unit: "g" },
        { original: "½ l Wasser", name: "Wasser", quantity: "0.5", unit: "l" },
        { original: "1 EL Öl", quantity: null, unit: null }, { original: "Salz nach Bedarf", quantity: null, unit: null }
      ] });
    expect(result.recipes[0].warnings).toContain("Some ingredient amounts need a confirmed quantity/unit or an explicit manual check.");
  });
  it.each([
    ["1 1/2 kg Mehl", "1.5", "kg"], ["1½ kg Mehl", "1.5", "kg"], ["0,125 l Milch", "0.125", "l"],
    ["1/8 l Rahm", "0.125", "l"], ["2 Stück Eier", "2", "pcs"], ["2 Stk. Eier", "2", "pcs"],
    ["1/3 l Milch", null, null], ["1 cup Mehl", null, null], ["1 TL Salz", null, null], ["2 Eier", null, null],
    ["2–3 g Salz", null, null], ["1 Packung Mehl", null, null], ["0 g Reis", null, null], ["1/0 l Wasser", null, null], ["1000001 g Reis", null, null],
    ["1.000 g Mehl", null, null], ["1,000 g Mehl", null, null]
  ])("normalizes only unambiguous supported amounts: %s", (text, quantity, unit) => {
    expect(importedIngredient(text)).toMatchObject({ original: text, quantity, unit });
  });
  it.each(["4–6 Portionen", "1 cake", "12 Stück", "1.000 portions", ["4", "6"], { value: "1", unitText: "loaf" }, undefined])("requires explicit servings for %j", recipeYield => {
    const result = parseRecipePage(page(recipe({ recipeYield })), source).recipes[0];
    expect(result.baseServings).toBeNull(); expect(result.warnings.join(" ")).toContain("Confirm base servings");
  });
  it.each([4, "2.5 servings", { value: 3, unitText: "Personen" }])("supports explicit servings %j", recipeYield => {
    expect(parseRecipePage(page(recipe({ recipeYield })), source).recipes[0].baseServings).not.toBeNull();
  });
  it("keeps multiple Recipe objects separate, including array and fully qualified types", () => {
    const result = parseRecipePage(page([recipe(), recipe({ "@type": ["HowTo", "https://schema.org/Recipe"], name: "Another recipe" })]), source);
    expect(result.recipes.map(row => row.title)).toEqual(["Rice & peas", "Another recipe"]);
  });
  it("offers manual entry for unsupported or malformed pages without executing scripts", () => {
    const result = parseRecipePage('<script>throw new Error("must never execute")</script><script type="application/ld+json">{bad}</script>', source);
    expect(result.recipes).toEqual([]); expect(result.warnings).toHaveLength(2);
    expect(parseRecipePage(page({ "@type": "Article", name: "Not a recipe" }), source).recipes).toEqual([]);
  });
  it("removes active markup, attributes, controls and embedded resources from imported text", () => {
    const hostile = '<p onclick="steal()">Cook<img src="http://127.0.0.1/private" onerror="steal()"></p><script>steal()</script><iframe src="http://internal/">secret</iframe><style>body{display:none}</style><p>Serve &amp; enjoy.\u202e</p>';
    expect(importedText(hostile)).toBe("Cook\nServe & enjoy.");
    expect(parseRecipePage(page(recipe({ name: "<b>Safe</b>", recipeInstructions: hostile })), source).recipes[0]).toMatchObject({ title: "Safe", instructions: "Cook\nServe & enjoy." });
  });
  it("bounds candidate counts, fields and structured data depth", () => {
    expect(() => parseRecipePage(page(Array.from({ length: 21 }, () => recipe())), source)).toThrow("more than 20");
    expect(() => parseRecipePage(page(recipe({ recipeIngredient: Array(201).fill("1 g Rice") })), source)).toThrow("200 ingredient");
    expect(() => parseRecipePage(page(recipe({ name: "x".repeat(121) })), source)).toThrow("editor limits");
    let nested: unknown = recipe(); for (let i = 0; i < 42; i++) nested = { child: nested };
    expect(() => parseRecipePage(page(nested), source)).toThrow("too complex");
    expect(() => parseRecipePage(page(Array(20001).fill(1)), source)).toThrow("too complex");
  });
  it("does not silently omit unfamiliar structured ingredient objects or their quantities", () => {
    expect(() => parseRecipePage(page(recipe({ recipeIngredient: ["1 g Rice", { "@type": "PropertyValue", name: "Oil", value: 2, unitText: "EL" }] })), source)).toThrow("unsupported structured ingredients");
  });
});
