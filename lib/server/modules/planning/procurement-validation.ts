import { parseDecimalQuantity, quantityDecimal } from "@/lib/quantities";
import { ValidationError } from "@/lib/server/errors";
import type { ProcurementDecisions, ProcurementExpiryDecision, ProcurementPurchaseDecision } from "@/lib/types";
import { expectedRevision, planningId, planningObject } from "./recipe-validation";
import { planningDate } from "./meal-validation";

function positiveId(value: unknown): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value <= 0 || value > 2147483647) throw new ValidationError("Item IDs must be positive integers.");
  return value;
}
function array(value: unknown): unknown[] {
  if (!Array.isArray(value)) throw new ValidationError("Decisions and acknowledgements must be arrays.");
  return value;
}
export function procurementDecisions(payload: Record<string, unknown>): ProcurementDecisions {
  const expiryDecisions = array(payload.expiry_decisions === undefined ? [] : payload.expiry_decisions).map(value => {
    const row = planningObject(value, ["item_id", "scheduled_on", "expected_item_fingerprint", "include"]);
    if (typeof row.include !== "boolean" || typeof row.expected_item_fingerprint !== "string" || !/^[a-f0-9]{64}$/.test(row.expected_item_fingerprint)) throw new ValidationError("Expiry decisions require a boolean include and a stock fingerprint.");
    return { item_id: positiveId(row.item_id), scheduled_on: planningDate(row.scheduled_on), expected_item_fingerprint: row.expected_item_fingerprint, include: row.include } as ProcurementExpiryDecision;
  }).sort((a, b) => a.item_id - b.item_id || a.scheduled_on.localeCompare(b.scheduled_on));
  const purchaseDecisions = array(payload.purchase_decisions === undefined ? [] : payload.purchase_decisions).map(value => {
    const row = planningObject(value, ["shopping_item_id", "decision", "quantity", "accept_surplus"]);
    if (row.decision !== "recorded_in_pantry" && row.decision !== "purchased_not_stocked") throw new ValidationError("Choose how each checked purchase was handled.");
    if (row.accept_surplus !== undefined && typeof row.accept_surplus !== "boolean") throw new ValidationError("accept_surplus must be a boolean.");
    const result: ProcurementPurchaseDecision = { shopping_item_id: positiveId(row.shopping_item_id), decision: row.decision };
    if (row.decision === "recorded_in_pantry") {
      if ("quantity" in row || "accept_surplus" in row) throw new ValidationError("Recorded purchases must not provide quantities or surplus decisions.");
    } else {
      try { result.quantity = quantityDecimal(parseDecimalQuantity(row.quantity, { allowZero: true })); }
      catch (error) { throw new ValidationError((error as Error).message); }
      result.accept_surplus = row.accept_surplus === true;
    }
    return result;
  }).sort((a, b) => a.shopping_item_id - b.shopping_item_id);
  if (new Set(expiryDecisions.map(row => `${row.item_id}:${row.scheduled_on}`)).size !== expiryDecisions.length || new Set(purchaseDecisions.map(row => row.shopping_item_id)).size !== purchaseDecisions.length) throw new ValidationError("Duplicate decisions are not allowed.");
  return { expiryDecisions, purchaseDecisions };
}
export function validateProcurementPreview(value: unknown) {
  const payload = planningObject(value, ["expected_revision", "expiry_decisions", "purchase_decisions"]);
  return { revision: expectedRevision(payload.expected_revision), decisions: procurementDecisions(payload) };
}
export function validateProcurementConfirmation(value: unknown) {
  const payload = planningObject(value, ["preview_id", "expected_revision", "acknowledgements", "expiry_decisions", "purchase_decisions"]);
  if (!("expiry_decisions" in payload) || !("purchase_decisions" in payload)) throw new ValidationError("Confirm with the saved expiry and purchase decision arrays, including empty arrays.");
  const acknowledgements = array(payload.acknowledgements).map(value => {
    if (typeof value !== "string" || value.length > 2000) throw new ValidationError("Acknowledgements must be review IDs.");
    return value;
  }).sort();
  if (new Set(acknowledgements).size !== acknowledgements.length) throw new ValidationError("Duplicate acknowledgements are not allowed.");
  return { previewId: planningId(payload.preview_id, "preview_id"), revision: expectedRevision(payload.expected_revision), acknowledgements, decisions: procurementDecisions(payload) };
}
