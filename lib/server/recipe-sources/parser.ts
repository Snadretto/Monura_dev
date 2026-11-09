import { parse, parseFragment, type DefaultTreeAdapterMap } from "parse5";
import { exactQuantity, parseRecipeQuantity, parseServings, quantityDecimal } from "@/lib/quantities";
import type { ImportedRecipe, ImportedRecipeLine, RecipeImportPreview } from "@/lib/planning-import";
import { ValidationError } from "@/lib/server/errors";

type Node = DefaultTreeAdapterMap["node"];
type ObjectValue = Record<string, unknown>;
const object = (value: unknown): ObjectValue | null => value && typeof value === "object" && !Array.isArray(value) ? value as ObjectValue : null;
const children = (node: Node): Node[] => "childNodes" in node ? node.childNodes : [];

// HTML is parsed without a browser, resource loading or script evaluation. Only text survives.
export function importedText(value: unknown): string {
  if (typeof value !== "string" && typeof value !== "number") return "";
  const stack: Node[] = [...parseFragment(String(value)).childNodes].reverse();
  let text = "";
  while (stack.length) {
    const node = stack.pop()!;
    if ("tagName" in node && ["script", "style", "iframe", "template", "noscript"].includes(node.tagName)) continue;
    if ("value" in node && node.nodeName === "#text") text += node.value;
    else {
      if ("tagName" in node && ["p", "div", "li", "br"].includes(node.tagName)) text += "\n";
      const nested = children(node);
      for (let index = nested.length - 1; index >= 0; index--) stack.push(nested[index]);
    }
  }
  return text.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, "").replace(/[ \t]+/g, " ").replace(/ *\n */g, "\n").trim();
}

function exactDecimal(value: string): string | null {
  const unicode: Record<string, string> = { "½": "1/2", "¼": "1/4", "¾": "3/4", "⅓": "1/3", "⅔": "2/3", "⅛": "1/8", "⅜": "3/8", "⅝": "5/8", "⅞": "7/8" };
  const expanded = value.replace(/(\d)([½¼¾⅓⅔⅛⅜⅝⅞])/g, "$1 $2").replace(/[½¼¾⅓⅔⅛⅜⅝⅞]/g, char => unicode[char]).replace(",", ".");
  try {
    // Without a trusted source locale, 1.000/1,000 may mean one or one thousand.
    if (/^[1-9]\d{0,2}\.\d{3}$/.test(expanded)) return null;
    if (/^\d+(?:\.\d{1,3})?$/.test(expanded)) return quantityDecimal(parseRecipeQuantity(expanded));
    const fraction = expanded.match(/^(?:(\d+)\s+)?(\d+)\s*\/\s*(\d+)$/);
    if (!fraction || expanded.length > 64) return null;
    const denominator = BigInt(fraction[3]);
    if (!denominator) return null;
    const numerator = BigInt(fraction[1] || "0") * denominator + BigInt(fraction[2]);
    if (numerator * BigInt(1000) % denominator !== BigInt(0)) return null;
    const result = quantityDecimal(exactQuantity(numerator, denominator));
    return quantityDecimal(parseRecipeQuantity(result));
  } catch { return null; }
}

export function importedIngredient(value: string): ImportedRecipeLine {
  const original = importedText(value);
  // Only explicit supported units. Counts without a unit, ranges, spoons, packs and cups require review.
  const match = original.match(/^((?:\d+\s+)?\d+\s*\/\s*\d+|\d*(?:[½¼¾⅓⅔⅛⅜⅝⅞])|\d+(?:[.,]\d+)?)\s*(kg|kilogramm|g|gramm|ml|milliliter|l|liter|pcs|stück|stk\.?)\s+(.+)$/i);
  const quantity = match ? exactDecimal(match[1]) : null;
  const units: Record<string, NonNullable<ImportedRecipeLine["unit"]>> = { kilogramm: "kg", gramm: "g", milliliter: "ml", liter: "l", "stück": "pcs", stk: "pcs", "stk.": "pcs", g: "g", kg: "kg", ml: "ml", l: "l", pcs: "pcs" };
  return { original, name: match?.[3] || original, quantity, unit: quantity && match ? units[match[2].toLowerCase()] : null };
}

function instructions(value: unknown, depth = 0): string {
  if (depth > 20) return "";
  if (Array.isArray(value)) return value.map(item => instructions(item, depth + 1)).filter(Boolean).join("\n");
  const row = object(value);
  if (row) {
    const steps = row.itemListElement ?? row.steps;
    return steps ? [importedText(row.name), instructions(steps, depth + 1)].filter(Boolean).join("\n") : importedText(row.text ?? row.name);
  }
  return importedText(value);
}

function creditedNames(value: unknown): string[] {
  return (Array.isArray(value) ? value : [value]).map(entry => importedText(object(entry)?.name ?? entry)).filter(Boolean);
}

function normalizeRecipe(row: ObjectValue, sourceUrl: string): ImportedRecipe {
  const warnings: string[] = [];
  const title = importedText(row.name);
  const originalYield = (Array.isArray(row.recipeYield) ? row.recipeYield : [row.recipeYield]).map(value => {
    const yieldObject = object(value);
    return yieldObject ? [importedText(yieldObject.value), importedText(yieldObject.unitText)].filter(Boolean).join(" ") : importedText(value);
  }).filter(Boolean).join(" / ");
  // No array alternatives, ranges, cakes or piece yields are silently turned into servings.
  const yieldMatch = originalYield.match(/^(\d+(?:[.,]\d{1,3})?)(?:\s+(?:servings?|portions?|portionen|personen|people))?$/i);
  let baseServings: string | null = null;
  try { const decimal = yieldMatch ? exactDecimal(yieldMatch[1]) : null; if (decimal) baseServings = quantityDecimal(parseServings(decimal)); } catch { /* Explicit review below. */ }
  if (!baseServings) warnings.push("Confirm base servings: the source yield is missing or ambiguous.");
  let rawIngredients = row.recipeIngredient;
  if (typeof rawIngredients === "string") rawIngredients = rawIngredients.split(/\r?\n/).filter(Boolean);
  if (!Array.isArray(rawIngredients)) rawIngredients = [];
  const list = rawIngredients as unknown[];
  if (list.length > 200) throw new ValidationError("A source recipe exceeds the 200 ingredient limit. Enter it manually.");
  if (list.some(value => typeof value !== "string")) throw new ValidationError("The source uses unsupported structured ingredients. Enter them manually with the source link.");
  const ingredients = (list as string[]).map(importedIngredient).filter(value => value.original);
  if (ingredients.length !== list.length) warnings.push("Some source ingredient entries were empty. Compare the complete source and add missing ingredients.");
  if (ingredients.some(line => line.quantity === null)) warnings.push("Some ingredient amounts need a confirmed quantity/unit or an explicit manual check.");
  if (!ingredients.length) warnings.push("The source has no supported ingredient list. Add ingredients before saving.");
  const preparation = instructions(row.recipeInstructions);
  const attribution = [...new Set([...creditedNames(row.author), ...creditedNames(row.publisher)])].join(" · ") || new URL(sourceUrl).hostname;
  if (!preparation) warnings.push("The source has no preparation text. Review and complete it before saving.");
  if (!title || title.length > 120 || preparation.length > 18000 || attribution.length > 500 || ingredients.some(line => line.original.length > 1000 || line.name.length > 120)) {
    throw new ValidationError("Source recipe fields are missing or exceed editor limits. Enter the recipe manually with its source link.");
  }
  return { title, baseServings, originalYield, instructions: preparation, attribution, ingredients, warnings };
}

export function parseRecipePage(html: string, sourceUrl: string): RecipeImportPreview {
  const nodes: Node[] = [parse(html)];
  const roots: unknown[] = [];
  const warnings: string[] = [];
  let scripts = 0;
  let htmlNodes = 0;
  while (nodes.length) {
    if (++htmlNodes > 100000) throw new ValidationError("The source HTML is too complex. Enter the recipe manually.");
    const node = nodes.pop()!;
    if ("tagName" in node && node.tagName === "script" && node.attrs.some(attr => attr.name === "type" && attr.value.trim().toLowerCase().split(";")[0] === "application/ld+json")) {
      if (++scripts > 100) throw new ValidationError("The source has too many structured-data blocks.");
      const json = children(node).map(child => "value" in child ? child.value : "").join("");
      try { roots.push(JSON.parse(json)); } catch { warnings.push("A malformed structured-data block was ignored."); }
    }
    const nested = children(node);
    if (nodes.length + nested.length > 100000) throw new ValidationError("The source HTML is too complex. Enter the recipe manually.");
    for (let index = nested.length - 1; index >= 0; index--) nodes.push(nested[index]);
  }
  const queue = roots.map(value => ({ value, depth: 0 }));
  const recipes: ImportedRecipe[] = [];
  let visited = 0;
  function enqueue(values: unknown[], depth: number) {
    if (visited + queue.length + values.length > 20000) throw new ValidationError("The source structured data is too complex.");
    for (let index = values.length - 1; index >= 0; index--) queue.push({ value: values[index], depth });
  }
  while (queue.length) {
    const { value, depth } = queue.pop()!;
    if (++visited > 20000 || depth > 40) throw new ValidationError("The source structured data is too complex.");
    if (Array.isArray(value)) { enqueue(value, depth + 1); continue; }
    const row = object(value);
    if (!row) continue;
    const types = Array.isArray(row["@type"]) ? row["@type"] : [row["@type"]];
    if (types.some(type => typeof type === "string" && /^(?:https?:\/\/schema\.org\/)?Recipe$/.test(type))) {
      if (recipes.length >= 20) throw new ValidationError("The source contains more than 20 recipes. Use an individual recipe URL.");
      recipes.push(normalizeRecipe(row, sourceUrl));
    }
    enqueue(Object.values(row).filter(entry => entry && typeof entry === "object"), depth + 1);
  }
  if (!recipes.length) warnings.push("No supported Schema.org Recipe data found. You can enter the recipe manually with its source link.");
  return { sourceUrl, recipes, warnings: [...new Set(warnings)] };
}
