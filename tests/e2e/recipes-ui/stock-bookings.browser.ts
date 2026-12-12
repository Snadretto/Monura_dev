import { test, expect, type Page } from "@playwright/test";
import type { StockBooking, StockBookingEvent, StockBookingKind, StockBookingWorkspace } from "../../../lib/stock-bookings";

async function fixture(page: Page, kind: StockBookingKind) {
  const source = { kind, id: kind === "purchase" ? "11" : "meal1", key: "source1", label: kind === "purchase" ? "Rice purchase" : "Cook rice", detail: "1 kg", fingerprint: "a".repeat(64), ingredients: kind === "cooking" ? [{ id: "rice", name: "Rice", unit: "g", quantity: "300", note: "", standardItemId: 7, referenceId: "ref7" }] : [] };
  const workspace: StockBookingWorkspace = {
    sources: [source], items: [{ id: 1, name: "Rice", category: "Pantry", standardItemId: 7, storageZone: "Shelf", quantity: 1000, unit: "g", minimumQuantity: 0, bestBefore: null, notes: "", createdAt: "2026-12-07", updatedAt: "2026-12-07", expiryState: "none", daysUntilExpiry: null, isLowStock: false, isTrackedCategory: true, fingerprint: "b".repeat(64) } as StockBookingWorkspace["items"][number]],
    catalog: [{ id: 7, referenceId: "ref7", name: "Rice", unit: "g", category: "Pantry", createdAt: "today", updatedAt: "today" }], zones: [], bookings: []
  };
  const writes: { path: string; body: string }[] = [], errors: string[] = [];
  let loseResponse = false;
  page.on("pageerror", e => errors.push(e.message));
  await page.route("**/api/**", async route => {
    const r = route.request(), path = new URL(r.url()).pathname;
    expect(r.headers()["x-monura-context"]).toBe("synthetic-revision-a");
    const json = (data: unknown, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(data) });
    if (r.method() === "GET") return json({ workspace });
    expect(r.headers()["x-monura-csrf"]).toBe("synthetic-csrf");
    const body = r.postDataJSON(); writes.push({ path, body: r.postData()! });
    const action = path.endsWith("/reverse") ? "reverse" : r.method() === "PUT" ? "correct" : "post";
    const prior = workspace.bookings[0];
    const event: StockBookingEvent = { id: body.operation_id, bookingId: "booking1", revision: prior ? prior.current.revision + 1 : 1, action, kind, createdAt: "2026-12-07", actorId: "synthetic", reason: body.reason, allocations: action === "reverse" ? [] : [{ itemId: 1, createdAt: "2026-12-07", standardItemId: 7, referenceId: "ref7", name: "Rice", zone: "Shelf", bestBefore: null, quantity: body.lines[0]?.quantity || "0", unit: "g", ingredientId: kind === "cooking" ? "rice" : null }], skipped: body.skipped || [], changes: [] };
    const booking: StockBooking = prior && prior.events.some(e => e.id === body.operation_id) ? prior : { id: "booking1", source, events: [...(prior?.events || []), event], current: event };
    workspace.bookings = [booking];
    if (loseResponse) { loseResponse = false; return json({ error: "Synthetic response lost after commit" }, 503); }
    return json({ result: { booking, replayed: prior?.events.some(e => e.id === body.operation_id) || false } });
  });
  return { writes, errors, loseNextResponse: () => { loseResponse = true; } };
}

test("purchase confirmation survives a lost response and offers correction/reversal on desktop and mobile", async ({ page }) => {
  const f = await fixture(page, "purchase"); await page.goto("/?stock=purchase");
  await page.getByRole("button", { name: "Put away purchases" }).click();
  const dialog = page.getByRole("dialog", { name: "Put away purchases" });
  await dialog.getByLabel("Booking source").selectOption("11");
  await dialog.getByLabel("Stock position 1", { exact: true }).selectOption("1");
  await dialog.getByLabel("Actual quantity 1", { exact: true }).fill("125.125");
  await dialog.getByLabel("Unit 1", { exact: true }).fill("g");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "Put away purchases" })).toBeFocused();
  await page.getByRole("button", { name: "Put away purchases" }).click();
  await expect(dialog.getByLabel("Actual quantity 1", { exact: true })).toHaveValue("125.125");
  await dialog.getByRole("checkbox").check(); f.loseNextResponse();
  await dialog.getByRole("button", { name: "Confirm stock booking" }).click();
  await expect(dialog.getByText(/result is uncertain/)).toBeVisible();
  await expect(dialog.getByLabel("Actual quantity 1", { exact: true })).toBeDisabled();
  await dialog.getByRole("button", { name: "Retry same confirmation" }).click();
  await expect(dialog.getByText(/Previously saved/)).toBeVisible();
  expect(f.writes[0].body).toBe(f.writes[1].body);
  await dialog.getByRole("button", { name: "Correct booking", exact: true }).click();
  await dialog.getByLabel("Actual quantity 1", { exact: true }).fill("100");
  await dialog.getByLabel("Correction reason (required)").fill("Actually put away 100g");
  await dialog.getByRole("checkbox").check(); await dialog.getByRole("button", { name: "Confirm correction" }).click();
  await expect(dialog.getByText(/revision 2/)).toBeVisible();
  await dialog.getByRole("button", { name: "Reverse booking", exact: true }).click();
  await dialog.getByLabel("Correction reason (required)").fill("Returned purchase");
  await dialog.getByRole("checkbox").check(); await dialog.getByRole("button", { name: "Confirm reversal" }).click();
  await expect(dialog.getByText(/revision 3/)).toBeVisible();
  expect(f.writes).toHaveLength(4); expect(f.errors).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: test.info().outputPath("stock-booking-history.png"), fullPage: true });
});

test("cooking lets the user confirm split lots and explicit omissions", async ({ page }) => {
  const f = await fixture(page, "cooking"); await page.goto("/?stock=cooking");
  await page.getByRole("button", { name: "Record cooking consumption" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Booking source").selectOption("meal1");
  await dialog.getByRole("button", { name: "Split Rice across another lot" }).click();
  await dialog.getByLabel("Stock position 1", { exact: true }).selectOption("1");
  await dialog.getByLabel("Actual quantity 1", { exact: true }).fill("125");
  await dialog.getByLabel("Stock position 2", { exact: true }).selectOption("1");
  await dialog.getByLabel("Actual quantity 2", { exact: true }).fill("175");
  await dialog.getByRole("button", { name: "Remove allocation 2", exact: true }).click();
  await dialog.getByLabel("Stock position 1", { exact: true }).selectOption("skip");
  await dialog.getByLabel("Omission reason").fill("Used another portion outside Pantry");
  await dialog.getByRole("checkbox").check(); await dialog.getByRole("button", { name: "Confirm stock booking" }).click();
  await expect(dialog.getByText(/Saved: Cook rice/)).toBeVisible();
  expect(JSON.parse(f.writes[0].body)).toMatchObject({ lines: [], skipped: [{ ingredient_id: "rice", reason: "Used another portion outside Pantry" }] });
  expect(f.errors).toEqual([]);
});
