import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

const readProjectFile = (filePath: string) =>
  readFileSync(path.resolve(process.cwd(), filePath), "utf8");

describe("English budget interface", () => {
  it("uses English copy and locale formatting throughout the budget module", () => {
    const component = readProjectFile("components/budget-app.tsx");

    expect(component).toContain('Intl.NumberFormat("en-CH"');
    expect(component).toContain('Intl.DateTimeFormat("en-CH"');
    expect(component).toContain(">Current plan</button>");
    expect(component).toContain("<h2>Transactions</h2>");
    expect(component).toContain("<h2>Scan receipt</h2>");

    for (const previousCopy of [
      "Aktueller Plan",
      "Budgetstruktur",
      "Geplante Einnahmen",
      "Monatslohn eintragen",
      "Kosten- und Einnahmenregeln",
      "Jahresziele",
      "Kreditoren",
      "Beleg scannen"
    ]) {
      expect(component).not.toContain(previousCopy);
    }
  });

  it("stores an English description for confirmed receipt transactions", () => {
    const service = readProjectFile("lib/server/budget-service.ts");

    expect(service).toContain("'receipt_ocr', 'Receipt'");
    expect(service).not.toContain("'receipt_ocr', 'Beleg'");
  });

  it("prompts empty budgets for recommended categories and keeps setup collapsed by default", () => {
    const component = readProjectFile("components/budget-app.tsx");

    expect(component).toContain("Your budget has no categories.");
    expect(component).toContain('className="budget-setup-details"');
    expect(component).not.toContain('<details className="budget-setup-details" open');
    expect(component).toContain("All budget amounts start at CHF 0.00");
  });
});
