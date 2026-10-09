import type { HouseholdContext } from "@/lib/server/households/context";
import { queryVehiclesDatabase, lockVehiclesHousehold } from "@/lib/server/modules/vehicles/database";

import { ValidationError } from "@/lib/server/errors";
import { getVehicleMileage } from "@/lib/server/modules/vehicles/activity-service";
import type {
  VehicleLeaseDistanceLimitType,
  VehicleLeasePaymentInterval,
  VehicleLeaseSummary
} from "@/lib/types";

const PAYMENT_INTERVALS: VehicleLeasePaymentInterval[] = ["monthly", "quarterly", "yearly"];
const DISTANCE_LIMIT_TYPES: VehicleLeaseDistanceLimitType[] = ["total", "annual"];
const DAY_MS = 86_400_000;
const DAYS_PER_YEAR = 365.2425;
const DAYS_PER_MONTH = DAYS_PER_YEAR / 12;

type LeaseRow = {
  id: number;
  vehicle_id: number;
  contract_start: string;
  contract_end: string;
  rate_rappen: number;
  payment_interval: string;
  distance_limit_type: string;
  distance_limit_meters: number;
  start_odometer_meters: number;
  document_id: number | null;
  document_title: string | null;
  notes: string;
  created_at: string;
  updated_at: string;
};

export type VehicleLeaseCalculation = Pick<VehicleLeaseSummary,
  "distanceDrivenKm" | "includedDistanceKm" | "remainingDistanceKm" |
  "remainingContractMonths" | "availableDistancePerMonthKm" |
  "projectedTotalDistanceKm" | "projectedExcessDistanceKm" |
  "accruedCostRappen" | "totalContractCostRappen" | "paymentCount" |
  "totalPaymentCount" | "warning"
>;

function asNumber(value: unknown): number { return typeof value === "number" ? value : Number(value); }
function roundKm(value: number): number { return Math.round(value * 1000) / 1000; }
function timestamp(): string { return new Date().toISOString().replace(/\.\d{3}Z$/, "Z"); }
function dateValue(value: string): Date { return new Date(`${value}T00:00:00Z`); }

function parseDate(value: unknown, name: string): string {
  const result = String(value ?? "").trim();
  const parsed = dateValue(result);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(result) || Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== result) {
    throw new ValidationError(`${name} must be a valid YYYY-MM-DD date.`);
  }
  return result;
}

function parseEnum<T extends string>(value: unknown, name: string, allowed: readonly T[]): T {
  const result = String(value ?? "").trim().toLowerCase() as T;
  if (!allowed.includes(result)) throw new ValidationError(`${name} must be one of: ${allowed.join(", ")}.`);
  return result;
}

function parseMoney(value: unknown): number {
  const raw = String(value ?? "").trim();
  if (!/^\d+(?:[.,]\d{1,2})?$/.test(raw)) throw new ValidationError("rate must be a non-negative CHF amount with at most two decimals.");
  return Math.round(Number(raw.replace(",", ".")) * 100);
}

function parseKmToMeters(value: unknown, name: string): number {
  const raw = String(value ?? "").trim();
  if (!/^\d+(?:[.,]\d{1,3})?$/.test(raw)) throw new ValidationError(`${name} must be a non-negative kilometre value with at most three decimals.`);
  const meters = Math.round(Number(raw.replace(",", ".")) * 1000);
  if (!Number.isSafeInteger(meters) || meters > 2_000_000_000) throw new ValidationError(`${name} is too large.`);
  return meters;
}

function parseDocumentId(value: unknown): number | null {
  if (value == null || String(value).trim() === "") return null;
  const result = Number(value);
  if (!Number.isSafeInteger(result) || result <= 0) throw new ValidationError("document_id must be a positive integer.");
  return result;
}

function cleanNotes(value: unknown): string {
  const result = String(value ?? "").trim();
  if (result.length > 2000) throw new ValidationError("notes must be at most 2000 characters.");
  return result;
}

function addCalendarMonths(date: Date, months: number): Date {
  const year = date.getUTCFullYear();
  const month = date.getUTCMonth() + months;
  const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return new Date(Date.UTC(year, month, Math.min(date.getUTCDate(), lastDay)));
}

function paymentOccurrences(start: Date, end: Date, until: Date, intervalMonths: number): number {
  const limit = new Date(Math.min(end.getTime(), until.getTime()));
  if (limit < start) return 0;
  let count = 0;
  while (addCalendarMonths(start, count * intervalMonths) <= limit) count += 1;
  return count;
}

export function calculateVehicleLease(
  input: {
    contractStart: string;
    contractEnd: string;
    rateRappen: number;
    paymentInterval: VehicleLeasePaymentInterval;
    distanceLimitType: VehicleLeaseDistanceLimitType;
    distanceLimitKm: number;
    startOdometerKm: number;
    currentOdometerKm: number | null;
  },
  asOf: string
): VehicleLeaseCalculation {
  const start = dateValue(input.contractStart);
  const end = dateValue(input.contractEnd);
  const effective = dateValue(asOf);
  const contractDays = Math.max(1, (end.getTime() - start.getTime()) / DAY_MS);
  const includedDistanceKm = input.distanceLimitType === "annual"
    ? roundKm(input.distanceLimitKm * contractDays / DAYS_PER_YEAR)
    : input.distanceLimitKm;
  const distanceDrivenKm = roundKm(Math.max(0, (input.currentOdometerKm ?? input.startOdometerKm) - input.startOdometerKm));
  const remainingDistanceKm = roundKm(includedDistanceKm - distanceDrivenKm);
  const remainingDays = Math.max(0, (end.getTime() - Math.max(start.getTime(), effective.getTime())) / DAY_MS);
  const remainingContractMonths = Math.ceil(remainingDays / DAYS_PER_MONTH);
  const elapsedDays = Math.max(0, (Math.min(end.getTime(), effective.getTime()) - start.getTime()) / DAY_MS);
  const projectedTotalDistanceKm = elapsedDays > 0
    ? roundKm(distanceDrivenKm * contractDays / elapsedDays)
    : distanceDrivenKm;
  const projectedExcessDistanceKm = roundKm(Math.max(0, projectedTotalDistanceKm - includedDistanceKm));
  const intervalMonths = input.paymentInterval === "monthly" ? 1 : input.paymentInterval === "quarterly" ? 3 : 12;
  const paymentCount = paymentOccurrences(start, end, effective, intervalMonths);
  const totalPaymentCount = paymentOccurrences(start, end, end, intervalMonths);
  return {
    distanceDrivenKm,
    includedDistanceKm,
    remainingDistanceKm,
    remainingContractMonths,
    availableDistancePerMonthKm: remainingContractMonths > 0 ? roundKm(Math.max(0, remainingDistanceKm) / remainingContractMonths) : 0,
    projectedTotalDistanceKm,
    projectedExcessDistanceKm,
    accruedCostRappen: paymentCount * input.rateRappen,
    totalContractCostRappen: totalPaymentCount * input.rateRappen,
    paymentCount,
    totalPaymentCount,
    warning: remainingDistanceKm < 0 || projectedExcessDistanceKm > 0
  };
}

async function loadLeaseRow(context: HouseholdContext, vehicleId: number): Promise<LeaseRow | null> {
  const result = await queryVehiclesDatabase<LeaseRow>(context, `
    SELECT l.*, d.title AS document_title
    FROM vehicle_leases l
    LEFT JOIN vehicle_documents d ON d.id=l.document_id
    WHERE l.vehicle_id=$1`, [vehicleId]);
  return result.rows[0] || null;
}

async function rowToSummary(context: HouseholdContext, row: LeaseRow, asOf: string): Promise<VehicleLeaseSummary> {
  const mileage = await getVehicleMileage(context, asNumber(row.vehicle_id));
  const contractStart = String(row.contract_start);
  const contractEnd = String(row.contract_end);
  const cutoff = asOf < contractEnd ? asOf : contractEnd;
  const startOdometerKm = asNumber(row.start_odometer_meters) / 1000;
  const relevantEntries = mileage?.entries.filter((entry) =>
    entry.occurredOn >= contractStart && entry.occurredOn <= cutoff
  ) || [];
  const latestOdometer = relevantEntries.find((entry) => entry.entryType === "odometer")?.odometerKm;
  const currentOdometerKm = mileage?.mode === "distance"
    ? roundKm(startOdometerKm + relevantEntries.reduce((sum, entry) => sum + entry.deltaKm, 0))
    : latestOdometer ?? startOdometerKm;
  const base = {
    contractStart, contractEnd,
    rateRappen: asNumber(row.rate_rappen), paymentInterval: String(row.payment_interval) as VehicleLeasePaymentInterval,
    distanceLimitType: String(row.distance_limit_type) as VehicleLeaseDistanceLimitType,
    distanceLimitKm: asNumber(row.distance_limit_meters) / 1000,
    startOdometerKm, currentOdometerKm
  };
  return {
    id: asNumber(row.id), vehicleId: asNumber(row.vehicle_id), ...base,
    documentId: row.document_id == null ? null : asNumber(row.document_id),
    documentTitle: row.document_title == null ? null : String(row.document_title),
    notes: String(row.notes), ...calculateVehicleLease(base, asOf),
    createdAt: String(row.created_at), updatedAt: String(row.updated_at)
  };
}

export async function getVehicleLease(context: HouseholdContext, vehicleId: number, asOf = new Date().toISOString().slice(0, 10)): Promise<VehicleLeaseSummary | null> {
  await lockVehiclesHousehold(context);

  const row = await loadLeaseRow(context, vehicleId);
  return row ? rowToSummary(context, row, parseDate(asOf, "as_of")) : null;
}

export async function upsertVehicleLease(context: HouseholdContext, vehicleId: number, payload: unknown, asOf = new Date().toISOString().slice(0, 10)): Promise<VehicleLeaseSummary | null> {
  await lockVehiclesHousehold(context);

  if (!payload || typeof payload !== "object" || Array.isArray(payload)) throw new ValidationError("Request body must be a JSON object.");
  const body = payload as Record<string, unknown>;
  const allowed = new Set(["contract_start", "contract_end", "rate", "payment_interval", "distance_limit_type", "distance_limit_km", "start_odometer_km", "document_id", "notes"]);
  const unexpected = Object.keys(body).filter((key) => !allowed.has(key));
  if (unexpected.length) throw new ValidationError(`Unexpected field(s): ${unexpected.sort().join(", ")}.`);
  const contractStart = parseDate(body.contract_start, "contract_start");
  const contractEnd = parseDate(body.contract_end, "contract_end");
  if (contractEnd <= contractStart) throw new ValidationError("contract_end must be after contract_start.");
  const rateRappen = parseMoney(body.rate);
  const paymentInterval = parseEnum(body.payment_interval, "payment_interval", PAYMENT_INTERVALS);
  const distanceLimitType = parseEnum(body.distance_limit_type, "distance_limit_type", DISTANCE_LIMIT_TYPES);
  const distanceLimitMeters = parseKmToMeters(body.distance_limit_km, "distance_limit_km");
  const startOdometerMeters = parseKmToMeters(body.start_odometer_km, "start_odometer_km");
  const documentId = parseDocumentId(body.document_id);
  const notes = cleanNotes(body.notes);
  const vehicle = await queryVehiclesDatabase<{ ownership_type: string }>(context, "SELECT ownership_type FROM vehicles WHERE id=$1", [vehicleId]);
  if (!vehicle.rows[0]) return null;
  if (vehicle.rows[0].ownership_type !== "leased") throw new ValidationError("Leasing data is only valid for leased vehicles.");
  if (documentId != null) {
    const document = await queryVehiclesDatabase<{ id: number }>(context, "SELECT id FROM vehicle_documents WHERE id=$1 AND vehicle_id=$2", [documentId, vehicleId]);
    if (!document.rows[0]) throw new ValidationError("document_id must reference a document belonging to this vehicle.");
  }
  const now = timestamp();
  await queryVehiclesDatabase(context, `INSERT INTO vehicle_leases
    (vehicle_id, contract_start, contract_end, rate_rappen, payment_interval, distance_limit_type,
     distance_limit_meters, start_odometer_meters, document_id, notes, created_at, updated_at, household_id)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$11,$12)
    ON CONFLICT (household_id, vehicle_id) DO UPDATE SET contract_start=EXCLUDED.contract_start,
      contract_end=EXCLUDED.contract_end, rate_rappen=EXCLUDED.rate_rappen,
      payment_interval=EXCLUDED.payment_interval, distance_limit_type=EXCLUDED.distance_limit_type,
      distance_limit_meters=EXCLUDED.distance_limit_meters, start_odometer_meters=EXCLUDED.start_odometer_meters,
      document_id=EXCLUDED.document_id, notes=EXCLUDED.notes, updated_at=EXCLUDED.updated_at`,
    [vehicleId, contractStart, contractEnd, rateRappen, paymentInterval, distanceLimitType, distanceLimitMeters, startOdometerMeters, documentId, notes, now, context.householdId]);
  return getVehicleLease(context, vehicleId, asOf);
}

export async function deleteVehicleLease(context: HouseholdContext, vehicleId: number): Promise<boolean> {
  await lockVehiclesHousehold(context);

  const result = await queryVehiclesDatabase(context, "DELETE FROM vehicle_leases WHERE vehicle_id=$1", [vehicleId]);
  return (result.rowCount || 0) > 0;
}
