// Gregorian calendar arithmetic, independent of time zones and daylight saving.
const MIN_YEAR = 1900, MAX_YEAR = 9999;
const leap = (year: number) => year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
const monthDays = (year: number, month: number) => [31, leap(year) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1];
const beforeYear = (year: number) => 365 * (year - 1) + Math.floor((year - 1) / 4) - Math.floor((year - 1) / 100) + Math.floor((year - 1) / 400);

export function calendarDate(value: unknown): string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new Error("Use a calendar date in YYYY-MM-DD format.");
  const [year, month, day] = value.split("-").map(Number);
  if (year < MIN_YEAR || year > MAX_YEAR || month < 1 || month > 12 || day < 1 || day > monthDays(year, month)) {
    throw new Error("Use a valid calendar date between 1900-01-01 and 9999-12-31.");
  }
  return value;
}

export function calendarDayNumber(value: string): number {
  const [year, month, day] = calendarDate(value).split("-").map(Number);
  let result = beforeYear(year) + day;
  for (let index = 1; index < month; index++) result += monthDays(year, index);
  return result;
}

export function addCalendarDays(value: string, days: number): string {
  if (!Number.isInteger(days)) throw new Error("Day offset must be an integer.");
  let ordinal = calendarDayNumber(value) + days;
  if (ordinal < beforeYear(MIN_YEAR) + 1 || ordinal > beforeYear(MAX_YEAR + 1)) throw new Error("Calendar date is outside the supported range.");
  let low = MIN_YEAR, high = MAX_YEAR;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (beforeYear(middle) < ordinal) low = middle; else high = middle - 1;
  }
  const year = low;
  ordinal -= beforeYear(year);
  let month = 1;
  while (ordinal > monthDays(year, month)) ordinal -= monthDays(year, month++);
  return `${year}-${String(month).padStart(2, "0")}-${String(ordinal).padStart(2, "0")}`;
}

export function calendarWeek(value: string): string[] {
  const monday = addCalendarDays(value, -((calendarDayNumber(value) - 1) % 7));
  return Array.from({ length: Math.min(7, calendarDayNumber("9999-12-31") - calendarDayNumber(monday) + 1) }, (_, index) => addCalendarDays(monday, index));
}

export function localToday(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}
