import type { PantryItem, PantryStandardItem, Zone } from "@/lib/types";
export type StockBookingKind = "purchase" | "cooking";
export type StockBookingIngredient = {
  id: string;
  name: string;
  unit: string;
  quantity: string | null;
  note: string;
  standardItemId: number | null;
  referenceId: string | null;
};
export type StockBookingSource = {
  kind: StockBookingKind;
  id: string;
  key: string;
  label: string;
  fingerprint: string;
  detail: string;
  ingredients: StockBookingIngredient[];
};
export type StockBookingLine = {
  item_id?: number;
  expected_fingerprint?: string;
  new_position?: {
    standard_item_id: number;
    reference_id: string;
    zone_id: number;
    best_before: string | null;
  };
  ingredient_id?: string;
  quantity: string;
  unit: string;
};
export type StockBookingOmission = {
  ingredient_id: string;
  reason: string;
};
export type StockBookingAllocation = {
  itemId: number;
  createdAt: string;
  standardItemId: number | null;
  referenceId: string | null;
  name: string;
  zone: string;
  bestBefore: string | null;
  quantity: string;
  unit: string;
  ingredientId: string | null;
};
export type StockBookingEvent = {
  id: string;
  bookingId: string;
  revision: number;
  action: "post" | "correct" | "reverse";
  kind: StockBookingKind;
  createdAt: string;
  actorId: string;
  reason: string;
  allocations: StockBookingAllocation[];
  skipped: StockBookingOmission[];
  changes: {
    itemId: number;
    name: string;
    zone: string;
    unit: string;
    before: string;
    after: string;
  }[];
};
export type StockBooking = {
  id: string;
  source: StockBookingSource;
  events: StockBookingEvent[];
  current: StockBookingEvent;
};
export type StockBookingWorkspace = {
  sources: StockBookingSource[];
  items: (PantryItem & {
    fingerprint: string;
  })[];
  catalog: PantryStandardItem[];
  zones: Zone[];
  bookings: StockBooking[];
};
export type StockBookingConfirmation = {
  operation_id: string;
  source_id: string;
  expected_source_fingerprint: string;
  confirmed: true;
  lines: StockBookingLine[];
  skipped: StockBookingOmission[];
  reason: string;
};
