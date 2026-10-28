import { afterEach, describe, expect, it } from "vitest";
import { addCalendarDays, calendarDate, calendarDayNumber, calendarWeek } from "@/lib/planning-dates";
import { planningRange, validateMealInput, validateMealUpdate, validateRunInput } from "@/lib/server/modules/planning/meal-validation";
const id = "00000000-0000-4000-8000-000000000001";
const oldTimezone = process.env.TZ;
afterEach(() => { if (oldTimezone === undefined) delete process.env.TZ; else process.env.TZ = oldTimezone; });
describe("local meal dates and payloads", () => {
  it.each(["2026-02-29", "1900-02-29", "2026-04-31", "2026-13-01", "2026-00-01", "2026-01-00", "1899-12-31", "10000-01-01", "2026-1-01", "2026-01-01T00:00:00Z", null, 20261019])("rejects invalid date %s", value => {
    expect(() => calendarDate(value)).toThrow();
  });
  it.each(["Europe/Zurich", "America/Los_Angeles", "Pacific/Auckland"])("uses Monday–Sunday across DST/year/leap boundaries in %s", timezone => {
    process.env.TZ = timezone;
    expect(calendarWeek("2027-01-01")).toEqual(["2026-12-28", "2026-12-29", "2026-12-30", "2026-12-31", "2027-01-01", "2027-01-02", "2027-01-03"]);
    expect(calendarWeek("2026-03-29")).toEqual(["2026-03-23", "2026-03-24", "2026-03-25", "2026-03-26", "2026-03-27", "2026-03-28", "2026-03-29"]);
    expect(addCalendarDays("2000-02-28", 1)).toBe("2000-02-29");
    expect(addCalendarDays("1900-02-28", 1)).toBe("1900-03-01");
    expect(addCalendarDays("2026-10-25", 1)).toBe("2026-10-26");
    expect(calendarDayNumber("2026-03-30") - calendarDayNumber("2026-03-29")).toBe(1);
  });
  it("honors endpoints and the inclusive run limit without overflow", () => {
    expect(calendarWeek("1900-01-01")[0]).toBe("1900-01-01");
    expect(calendarWeek("9999-12-31").at(-1)).toBe("9999-12-31");
    expect(() => addCalendarDays("9999-12-31", 1)).toThrow();
    expect(() => addCalendarDays("1900-01-01", -1)).toThrow();
    expect(planningRange("2024-01-01", "2024-12-31")).toEqual({ start: "2024-01-01", end: "2024-12-31" });
    expect(() => planningRange("2024-01-01", "2025-01-01")).toThrow("366");
    expect(() => planningRange("2026-10-20", "2026-10-19")).toThrow();
  });
  it("accepts only owned fields, UUIDs, decimal servings and explicit revisions", () => {
    expect(validateMealInput({ recipe_id: id, scheduled_on: "2026-10-19", target_servings: "04.000" })).toEqual({ recipeId: id, scheduledOn: "2026-10-19", targetServings: "4" });
    for (const value of [0, "0", "1000.001", "1e2", "-1", "1.0001", null]) expect(() => validateMealInput({ recipe_id: id, scheduled_on: "2026-10-19", target_servings: value })).toThrow();
    expect(() => validateMealInput({ recipe_id: id, scheduled_on: "2026-10-19", target_servings: "2", household_id: id })).toThrow("Unexpected");
    expect(() => validateMealUpdate({ expected_revision: 1 })).toThrow();
    expect(() => validateMealUpdate({ expected_revision: "1", target_servings: "4" })).toThrow();
    expect(() => validateMealUpdate({ expected_revision: 1, recipe_snapshot: {} })).toThrow();
    expect(() => validateRunInput({ start_on: "2026-10-19", end_on: "2026-10-25", shopping_list_id: "1" })).toThrow();
  });
});
