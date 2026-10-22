import type { HouseholdContext } from "@/lib/server/households/context";
import { vehiclesDatabase, withVehiclesTransaction, lockVehiclesHousehold } from "@/lib/server/modules/vehicles/database";
import { type DatabaseExecutor, type DatabaseRow } from "@/lib/server/db";
import { ValidationError } from "@/lib/server/errors";
import type {
  VehicleEnergyEntry,
  VehicleEnergyEntryKind,
  VehicleEnergyEntryType,
  VehicleEnergySummary,
  VehicleEnergyType,
  VehicleEnergyUnit,
  VehicleMileageEntry,
  VehicleMileageAnalysis,
  VehicleMileageMode,
  VehicleMileageSummary
} from "@/lib/types";

const MILEAGE_MODES: VehicleMileageMode[] = ["odometer", "distance"];
const ENERGY_ENTRY_TYPES: VehicleEnergyEntryType[] = [
  "petrol",
  "diesel",
  "electric",
  "lpg",
  "cng",
  "hydrogen",
  "other"
];
const ENERGY_UNITS: VehicleEnergyUnit[] = ["l", "kwh", "kg"];

function timestamp(): string {
  return new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
}

function asNumber(value: unknown): number {
  return typeof value === "number" ? value : Number(value);
}

function requireObject(payload: unknown): Record<string, unknown> {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    throw new ValidationError("Request body must be a JSON object.");
  }
  return payload as Record<string, unknown>;
}

function rejectUnexpected(payload: Record<string, unknown>, allowed: readonly string[]): void {
  const allowedSet = new Set(allowed);
  const unexpected = Object.keys(payload).filter((key) => !allowedSet.has(key)).sort();
  if (unexpected.length) {
    throw new ValidationError(`Unexpected field(s): ${unexpected.join(", ")}.`);
  }
}

function cleanText(value: unknown, fieldName: string, maxLength = 2000): string {
  const text = String(value ?? "").trim();
  if (text.length > maxLength) {
    throw new ValidationError(`${fieldName} must be at most ${maxLength} characters.`);
  }
  return text;
}

function parseEnum<T extends string>(value: unknown, fieldName: string, values: readonly T[]): T {
  const normalized = String(value ?? "").trim().toLowerCase();
  if (!values.includes(normalized as T)) {
    throw new ValidationError(`${fieldName} must be one of: ${values.join(", ")}.`);
  }
  return normalized as T;
}

function parseDate(value: unknown, fieldName: string): string {
  const normalized = String(value ?? "").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(normalized)) {
    throw new ValidationError(`${fieldName} must use YYYY-MM-DD.`);
  }
  const date = new Date(`${normalized}T00:00:00Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== normalized) {
    throw new ValidationError(`${fieldName} must be a valid date.`);
  }
  return normalized;
}

function parseScaledDecimal(
  value: unknown,
  fieldName: string,
  options: { allowZero?: boolean; optional?: boolean } = {}
): number | null {
  if (value === null || value === undefined || String(value).trim() === "") {
    if (options.optional) return null;
    throw new ValidationError(`${fieldName} is required.`);
  }
  const raw = String(value).trim();
  if (!/^\d+(?:[.,]\d{1,3})?$/.test(raw)) {
    throw new ValidationError(`${fieldName} must have at most three decimal places.`);
  }
  const parsed = Number(raw.replace(",", "."));
  const scaled = Math.round(parsed * 1000);
  if (!Number.isSafeInteger(scaled) || scaled < 0 || (!options.allowZero && scaled === 0)) {
    throw new ValidationError(`${fieldName} must be ${options.allowZero ? "non-negative" : "greater than zero"}.`);
  }
  if (scaled > 2_000_000_000) {
    throw new ValidationError(`${fieldName} is too large.`);
  }
  return scaled;
}

function parseMoney(value: unknown, fieldName: string): number | null {
  if (value === null || value === undefined || String(value).trim() === "") return null;
  const raw = String(value).trim();
  if (!/^\d+(?:[.,]\d{1,2})?$/.test(raw)) {
    throw new ValidationError(`${fieldName} must be a non-negative CHF amount with at most two decimals.`);
  }
  const rappen = Math.round(Number(raw.replace(",", ".")) * 100);
  if (!Number.isSafeInteger(rappen) || rappen < 0 || rappen > 2_000_000_000) {
    throw new ValidationError(`${fieldName} is outside the supported range.`);
  }
  return rappen;
}

function parseBoolean(value: unknown, fieldName: string): boolean {
  if (typeof value === "boolean") return value;
  if (value === 0 || value === "0" || value === "false") return false;
  if (value === 1 || value === "1" || value === "true") return true;
  throw new ValidationError(`${fieldName} must be a boolean.`);
}

type VehicleBaseline = {
  acquisitionOdometerMeters: number | null;
  energyType: VehicleEnergyType;
  ownershipStartOn: string | null;
  initialOdometer: VehicleMileageSummary["initialOdometer"];
};

async function vehicleBaseline(context: HouseholdContext,
  database: DatabaseExecutor,
  vehicleId: number
): Promise<VehicleBaseline | null> {
  const result = await database.query(
    `SELECT v.acquisition_date, v.acquisition_odometer_km, v.energy_type, v.ownership_type,
            l.contract_start, l.start_odometer_meters
     FROM vehicles v LEFT JOIN vehicle_leases l ON l.vehicle_id = v.id
     WHERE v.id = $1`,
    [vehicleId]
  );
  const row = result.rows[0];
  if (!row) return null;
  const useLease = row.ownership_type === "leased" && row.contract_start != null;
  const ownershipStartOn = useLease
    ? String(row.contract_start)
    : row.acquisition_date == null ? null : String(row.acquisition_date);
  return {
    acquisitionOdometerMeters:
      row.acquisition_odometer_km == null ? null : asNumber(row.acquisition_odometer_km) * 1000,
    energyType: row.energy_type as VehicleEnergyType,
    ownershipStartOn,
    initialOdometer: {
      source: useLease ? "lease" : "acquisition",
      occurredOn: ownershipStartOn,
      odometerKm: useLease
        ? asNumber(row.start_odometer_meters) / 1000
        : row.acquisition_odometer_km == null ? null : asNumber(row.acquisition_odometer_km)
    }
  };
}

function usesEnergyMileage(energyType: VehicleEnergyType): boolean {
  return energyType !== "none" && energyType !== "human";
}

async function touchVehicle(context: HouseholdContext, database: DatabaseExecutor, vehicleId: number, updatedAt: string): Promise<void> {
  await database.query("UPDATE vehicles SET updated_at = $1 WHERE id = $2", [updatedAt, vehicleId]);
}

type MileageStoragePayload = {
  occurred_on?: string;
  entry_type?: VehicleMileageMode;
  odometer_meters?: number | null;
  distance_meters?: number | null;
  notes?: string;
};

function normalizeMileagePayload(
  payload: Record<string, unknown>,
  options: { partial: boolean; currentMode?: VehicleMileageMode }
): MileageStoragePayload {
  rejectUnexpected(payload, ["occurred_on", "entry_type", "odometer_km", "distance_km", "notes"]);
  const result: MileageStoragePayload = {};
  const requestedMode =
    !options.partial || "entry_type" in payload
      ? parseEnum(payload.entry_type, "entry_type", MILEAGE_MODES)
      : options.currentMode;
  if (!requestedMode) throw new ValidationError("entry_type is required.");
  if (options.currentMode && requestedMode !== options.currentMode) {
    throw new ValidationError("entry_type cannot be changed after an entry is created.");
  }
  if (!options.partial || "entry_type" in payload) result.entry_type = requestedMode;
  if (!options.partial || "occurred_on" in payload) {
    result.occurred_on = parseDate(payload.occurred_on, "occurred_on");
  }
  if (!options.partial || "notes" in payload) result.notes = cleanText(payload.notes, "notes");

  if (requestedMode === "odometer") {
    if ("distance_km" in payload && String(payload.distance_km ?? "").trim()) {
      throw new ValidationError("distance_km is only valid for distance entries.");
    }
    if (!options.partial || "odometer_km" in payload) {
      result.odometer_meters = parseScaledDecimal(payload.odometer_km, "odometer_km", {
        allowZero: true
      });
    }
    if (!options.partial) result.distance_meters = null;
  } else {
    if ("odometer_km" in payload && String(payload.odometer_km ?? "").trim()) {
      throw new ValidationError("odometer_km is only valid for odometer entries.");
    }
    if (!options.partial || "distance_km" in payload) {
      result.distance_meters = parseScaledDecimal(payload.distance_km, "distance_km");
    }
    if (!options.partial) result.odometer_meters = null;
  }
  return result;
}

function mileageRowsToSummary(
  vehicleId: number,
  rows: DatabaseRow[],
  acquisitionOdometerMeters: number | null,
  baseline: Pick<VehicleMileageSummary, "ownershipStartOn" | "initialOdometer">
): VehicleMileageSummary {
  let mode: VehicleMileageMode | null = null;
  let previousOdometer = acquisitionOdometerMeters;
  let cumulativeMeters = 0;
  const entries: VehicleMileageEntry[] = [];

  for (const row of rows) {
    const entryType = String(row.entry_type) as VehicleMileageMode;
    if (!MILEAGE_MODES.includes(entryType)) throw new Error("Stored mileage entry type is invalid.");
    if (mode && mode !== entryType) {
      throw new ValidationError("A vehicle cannot mix odometer and distance mileage histories.");
    }
    mode = entryType;
    const odometerMeters = row.odometer_meters == null ? null : asNumber(row.odometer_meters);
    const distanceMeters = row.distance_meters == null ? null : asNumber(row.distance_meters);
    let deltaMeters = 0;

    if (entryType === "odometer") {
      if (odometerMeters == null || distanceMeters != null) throw new Error("Stored odometer entry is invalid.");
      if (previousOdometer != null && odometerMeters < previousOdometer) {
        throw new ValidationError("Odometer readings must not decrease over time.");
      }
      deltaMeters = previousOdometer == null ? 0 : odometerMeters - previousOdometer;
      previousOdometer = odometerMeters;
    } else {
      if (distanceMeters == null || distanceMeters <= 0 || odometerMeters != null) {
        throw new Error("Stored distance entry is invalid.");
      }
      deltaMeters = distanceMeters;
    }
    cumulativeMeters += deltaMeters;
    entries.push({
      id: asNumber(row.id),
      vehicleId,
      source: String(row.source || "manual") as "manual" | "energy",
      isInitial: Boolean(row.is_initial),
      occurredOn: String(row.occurred_on),
      entryType,
      odometerKm: odometerMeters == null ? null : odometerMeters / 1000,
      distanceKm: distanceMeters == null ? null : distanceMeters / 1000,
      deltaKm: deltaMeters / 1000,
      cumulativeDistanceKm: cumulativeMeters / 1000,
      notes: String(row.notes),
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at)
    });
  }

  return {
    vehicleId,
    ...baseline,
    mode,
    currentOdometerKm: mode === "odometer" && previousOdometer != null ? previousOdometer / 1000 : null,
    trackedDistanceKm: cumulativeMeters / 1000,
    latestEntryOn: entries.length ? entries[entries.length - 1]!.occurredOn : null,
    entries: entries.reverse()
  };
}

async function buildMileageSummary(context: HouseholdContext,
  database: DatabaseExecutor,
  vehicleId: number
): Promise<VehicleMileageSummary | null> {
  const baseline = await vehicleBaseline(context, database, vehicleId);
  if (!baseline) return null;
  const mileageRows = await database.query(
    `SELECT * FROM vehicle_mileage_entries
     WHERE vehicle_id = $1
     ORDER BY occurred_on ASC, id ASC`,
    [vehicleId]
  );
  const energyRows = usesEnergyMileage(baseline.energyType)
    ? await database.query(
        `SELECT id, vehicle_id, occurred_on, 'odometer' AS entry_type, odometer_meters,
                NULL AS distance_meters, notes, created_at, updated_at
         FROM vehicle_energy_entries
         WHERE vehicle_id = $1 AND odometer_meters IS NOT NULL`,
        [vehicleId]
      )
    : { rows: [] as DatabaseRow[] };
  const rows: DatabaseRow[] = [
    ...mileageRows.rows.map((row) => ({ ...row, source: "manual" })),
    ...energyRows.rows.map((row) => ({ ...row, source: "energy" }))
  ];
  rows.sort((left, right) => {
    const byDate = String(left.occurred_on).localeCompare(String(right.occurred_on));
    if (byDate) return byDate;
    const byOdometer = asNumber(left.odometer_meters) - asNumber(right.odometer_meters);
    if (byOdometer) return byOdometer;
    const bySource = (left.source === "manual" ? 0 : 1) - (right.source === "manual" ? 0 : 1);
    return bySource || asNumber(left.id) - asNumber(right.id);
  });
  const manualInitial = mileageRows.rows.find((row) => row.is_initial) ??
    (!usesEnergyMileage(baseline.energyType) ? mileageRows.rows.find((row) => row.entry_type === "odometer") : undefined);
  const initialOdometer = manualInitial
    ? { source: "manual" as const, occurredOn: String(manualInitial.occurred_on), odometerKm: asNumber(manualInitial.odometer_meters) / 1000 }
    : baseline.initialOdometer;
  const automaticInitial = !manualInitial && initialOdometer.occurredOn != null && initialOdometer.odometerKm != null;
  if (usesEnergyMileage(baseline.energyType) && rows.length) {
    if (initialOdometer.occurredOn == null || initialOdometer.odometerKm == null) {
      throw new ValidationError("Record the initial odometer reading before adding mileage progress.");
    }
    for (const row of rows) {
      if (String(row.occurred_on) < initialOdometer.occurredOn ||
          asNumber(row.odometer_meters) < initialOdometer.odometerKm * 1000) {
        throw new ValidationError("Mileage progress cannot precede or fall below the initial odometer reading.");
      }
    }
  }
  // Keep stored histories and their existing deltas intact. Metadata supplies a
  // baseline only when no manual initial reading exists; it is not a new entry.
  const summary = mileageRowsToSummary(
    vehicleId, rows,
    automaticInitial ? initialOdometer.odometerKm! * 1000 : baseline.acquisitionOdometerMeters,
    { ownershipStartOn: baseline.ownershipStartOn, initialOdometer }
  );
  if (!rows.length && automaticInitial && usesEnergyMileage(baseline.energyType)) {
    summary.mode = "odometer";
    summary.currentOdometerKm = initialOdometer.odometerKm;
  }
  return summary;
}

export async function getVehicleMileage(context: HouseholdContext, vehicleId: number): Promise<VehicleMileageSummary | null> {
  await lockVehiclesHousehold(context);

  return buildMileageSummary(context, vehiclesDatabase(context), vehicleId);
}

function optionalAnalysisDate(value: unknown, fieldName: string): string | null {
  if (value == null || String(value).trim() === "") return null;
  return parseDate(value, fieldName);
}

export async function getVehicleMileageAnalysis(context: HouseholdContext,
  vehicleId: number,
  fromValue?: unknown,
  toValue?: unknown
): Promise<VehicleMileageAnalysis | null> {
  await lockVehiclesHousehold(context);

  const mileage = await getVehicleMileage(context, vehicleId);
  if (!mileage) return null;
  const chronological = [...mileage.entries].reverse();
  const requestedFrom = optionalAnalysisDate(fromValue, "from");
  const requestedTo = optionalAnalysisDate(toValue, "to");
  if (requestedFrom && requestedTo && requestedFrom > requestedTo) {
    throw new ValidationError("from must not be after to.");
  }
  let from = requestedFrom || mileage.initialOdometer.occurredOn || chronological[0]?.occurredOn || null;
  let to = requestedTo || chronological.at(-1)?.occurredOn || null;
  if (mileage.ownershipStartOn && (!from || from < mileage.ownershipStartOn)) {
    from = mileage.ownershipStartOn;
  }
  const emptyReason: VehicleMileageAnalysis["emptyReason"] =
    to && mileage.ownershipStartOn && to < mileage.ownershipStartOn ? "before_ownership"
      : !from || !to || from > to ? "no_period" : null;
  if (emptyReason) from = to = null;
  const selected = emptyReason ? [] : chronological.filter((entry) =>
    (!from || entry.occurredOn >= from) && (!to || entry.occurredOn <= to)
  );
  const dailyMap = new Map<string, number>();
  for (const entry of selected) {
    dailyMap.set(entry.occurredOn, (dailyMap.get(entry.occurredOn) || 0) + entry.deltaKm);
  }
  const daily = [...dailyMap.entries()].map(([date, distanceKm]) => ({ date, distanceKm }));
  const distanceKm = selected.reduce((sum, entry) => sum + entry.deltaKm, 0);
  const calendarDays = from && to
    ? Math.floor((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1
    : 0;
  const averageKmPerDay = calendarDays > 0 ? distanceKm / calendarDays : null;
  return {
    vehicleId,
    ownershipStartOn: mileage.ownershipStartOn,
    emptyReason,
    from,
    to,
    distanceKm,
    entryCount: selected.length,
    recordedDays: daily.length,
    calendarDays,
    averageKmPerDay,
    averageKmPerMonth: averageKmPerDay == null ? null : averageKmPerDay * 30.4375,
    daily
  };
}

export async function createVehicleMileageEntry(context: HouseholdContext,
  vehicleId: number,
  payload: unknown
): Promise<VehicleMileageSummary | null> {
  await lockVehiclesHousehold(context);

  const entry = normalizeMileagePayload(requireObject(payload), { partial: false });
  return withVehiclesTransaction(context, async (connection) => {
    await connection.query("SELECT id FROM vehicles WHERE id = $1 FOR UPDATE", [vehicleId]);
    const baseline = await vehicleBaseline(context, connection, vehicleId);
    if (!baseline) return null;
    const existingMode = await connection.query<{ entry_type: string }>(
      "SELECT entry_type FROM vehicle_mileage_entries WHERE vehicle_id = $1 LIMIT 1",
      [vehicleId]
    );
    if (existingMode.rows[0] && existingMode.rows[0].entry_type !== entry.entry_type) {
      throw new ValidationError("A vehicle cannot mix odometer and distance mileage histories.");
    }
    if (usesEnergyMileage(baseline.energyType)) {
      if (entry.entry_type !== "odometer") {
        throw new ValidationError("Motorized vehicles require odometer readings rather than distance entries.");
      }
    }
    const isInitial = entry.entry_type === "odometer" && (usesEnergyMileage(baseline.energyType)
      ? !(await initialOdometerReading(context, connection, vehicleId, baseline))
      : !existingMode.rows[0]);
    const now = timestamp();
    await connection.query(
      `INSERT INTO vehicle_mileage_entries
         (vehicle_id, occurred_on, entry_type, odometer_meters, distance_meters, notes, created_at, updated_at, household_id, is_initial)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $7, $8, $9)`,
      [vehicleId, entry.occurred_on, entry.entry_type, entry.odometer_meters, entry.distance_meters, entry.notes, now, context.householdId, isInitial]
    );
    const summary = await buildMileageSummary(context, connection, vehicleId);
    await touchVehicle(context, connection, vehicleId, now);
    return summary;
  });
}

export async function updateVehicleMileageEntry(context: HouseholdContext,
  vehicleId: number,
  entryId: number,
  payload: unknown
): Promise<VehicleMileageSummary | null> {
  await lockVehiclesHousehold(context);

  return withVehiclesTransaction(context, async (connection) => {
    await connection.query("SELECT id FROM vehicles WHERE id = $1 FOR UPDATE", [vehicleId]);
    const current = await connection.query<{ entry_type: VehicleMileageMode }>(
      "SELECT entry_type FROM vehicle_mileage_entries WHERE id = $1 AND vehicle_id = $2",
      [entryId, vehicleId]
    );
    const row = current.rows[0];
    if (!row) return null;
    const updates = normalizeMileagePayload(requireObject(payload), {
      partial: true,
      currentMode: row.entry_type
    });
    const columns = Object.keys(updates);
    if (!columns.length) throw new ValidationError("Provide at least one field to update.");
    const now = timestamp();
    const next = { ...updates, updated_at: now };
    const nextColumns = Object.keys(next);
    await connection.query(
      `UPDATE vehicle_mileage_entries SET ${nextColumns.map((column, index) => `${column} = $${index + 1}`).join(", ")}
       WHERE id = $${nextColumns.length + 1} AND vehicle_id = $${nextColumns.length + 2}`,
      [...nextColumns.map((column) => next[column as keyof typeof next]), entryId, vehicleId]
    );
    const summary = await buildMileageSummary(context, connection, vehicleId);
    await touchVehicle(context, connection, vehicleId, now);
    return summary;
  });
}

export async function deleteVehicleMileageEntry(context: HouseholdContext, vehicleId: number, entryId: number): Promise<boolean> {
  await lockVehiclesHousehold(context);

  return withVehiclesTransaction(context, async (connection) => {
    await connection.query("SELECT id FROM vehicles WHERE id = $1 FOR UPDATE", [vehicleId]);
    const existing = await connection.query(
      "SELECT id, is_initial FROM vehicle_mileage_entries WHERE id = $1 AND vehicle_id = $2",
      [entryId, vehicleId]
    );
    if (!existing.rows[0]) return false;
    const baseline = await vehicleBaseline(context, connection, vehicleId);
    if (existing.rows[0].is_initial && baseline && usesEnergyMileage(baseline.energyType)) {
      const progress = await connection.query(
        `SELECT 1 FROM vehicle_energy_entries WHERE vehicle_id = $1 AND odometer_meters IS NOT NULL
         UNION ALL SELECT 1 FROM vehicle_mileage_entries WHERE vehicle_id = $1 AND id <> $2 LIMIT 1`,
        [vehicleId, entryId]
      );
      if (progress.rows[0]) {
        throw new ValidationError("The initial odometer reading cannot be deleted while mileage or energy entries use it as their baseline.");
      }
    }
    const deleted = await connection.query(
      "DELETE FROM vehicle_mileage_entries WHERE id = $1 AND vehicle_id = $2",
      [entryId, vehicleId]
    );
    if ((deleted.rowCount || 0) > 0) await touchVehicle(context, connection, vehicleId, timestamp());
    return (deleted.rowCount || 0) > 0;
  });
}

type EnergyStoragePayload = {
  occurred_on?: string;
  period_start?: string | null;
  period_end?: string | null;
  odometer_meters?: number | null;
  energy_type?: VehicleEnergyEntryType;
  quantity_milliunits?: number | null;
  unit?: VehicleEnergyUnit;
  total_cost_rappen?: number | null;
  is_full?: boolean;
  notes?: string;
};

async function initialOdometerReading(context: HouseholdContext,
  database: DatabaseExecutor,
  vehicleId: number,
  baseline: VehicleBaseline
): Promise<{ occurredOn: string; odometerMeters: number } | null> {
  const result = await database.query<{ occurred_on: string; odometer_meters: number }>(
    `SELECT occurred_on, odometer_meters
     FROM vehicle_mileage_entries
     WHERE vehicle_id = $1 AND is_initial = TRUE
     ORDER BY occurred_on ASC, id ASC
     LIMIT 1`,
    [vehicleId]
  );
  const row = result.rows[0];
  const automatic = baseline.initialOdometer;
  return row
    ? { occurredOn: String(row.occurred_on), odometerMeters: asNumber(row.odometer_meters) }
    : automatic.occurredOn != null && automatic.odometerKm != null
      ? { occurredOn: automatic.occurredOn, odometerMeters: automatic.odometerKm * 1000 }
      : null;
}

function requireEnergyMileageProgress(
  entry: { occurred_on?: string; odometer_meters?: number | null },
  initial: { occurredOn: string; odometerMeters: number } | null
): void {
  if (!initial) {
    throw new ValidationError("Record the one-time initial odometer reading before adding energy entries.");
  }
  if (entry.odometer_meters == null) {
    throw new ValidationError("odometer_km is required for energy entries after the initial reading.");
  }
  if (entry.occurred_on! < initial.occurredOn) {
    throw new ValidationError("Energy entries cannot be dated before the initial odometer reading.");
  }
  if (entry.odometer_meters < initial.odometerMeters) {
    throw new ValidationError("Energy-entry odometer readings must not be below the initial reading.");
  }
}

function assertEnergyUnit(type: VehicleEnergyEntryType, unit: VehicleEnergyUnit): void {
  const expected =
    type === "electric" ? "kwh" : type === "cng" || type === "hydrogen" ? "kg" : type === "other" ? null : "l";
  if (expected && unit !== expected) {
    throw new ValidationError(`${type} entries must use ${expected}.`);
  }
}

function normalizePeriodicEnergyPayload(payload: Record<string, unknown>, partial: boolean): EnergyStoragePayload {
  rejectUnexpected(payload, ["entry_kind", "period_start", "period_end", "quantity", "total_cost", "notes"]);
  const result: EnergyStoragePayload = partial ? {} : {
    energy_type: "electric", unit: "kwh", odometer_meters: null, is_full: false
  };
  if (!partial || "period_start" in payload) result.period_start = parseDate(payload.period_start, "period_start");
  if (!partial || "period_end" in payload) {
    result.period_end = parseDate(payload.period_end, "period_end");
    result.occurred_on = result.period_end;
  }
  if (!partial || "quantity" in payload) result.quantity_milliunits = parseScaledDecimal(payload.quantity, "quantity", { optional: true });
  if (!partial || "total_cost" in payload) {
    result.total_cost_rappen = parseMoney(payload.total_cost, "total_cost");
  }
  if (!partial || "notes" in payload) result.notes = cleanText(payload.notes, "notes");
  return result;
}

function normalizeEnergyPayload(
  payload: Record<string, unknown>, partial = false, currentKind: VehicleEnergyEntryKind = "single"
): EnergyStoragePayload {
  const kind = parseEnum(payload.entry_kind ?? currentKind, "entry_kind", ["single", "periodic"] as const);
  if (partial && kind !== currentKind) throw new ValidationError("entry_kind cannot be changed; correct or delete the existing entry instead.");
  if (kind === "periodic") return normalizePeriodicEnergyPayload(payload, partial);
  rejectUnexpected(payload, ["entry_kind", "occurred_on", "odometer_km", "energy_type", "quantity", "unit", "total_cost", "is_full", "notes"]);
  const result: EnergyStoragePayload = {};
  if (!partial || "occurred_on" in payload) result.occurred_on = parseDate(payload.occurred_on, "occurred_on");
  if (!partial || "odometer_km" in payload) {
    result.odometer_meters = parseScaledDecimal(payload.odometer_km, "odometer_km", {
      allowZero: true,
      optional: true
    });
  }
  if (!partial || "energy_type" in payload) {
    result.energy_type = parseEnum(payload.energy_type, "energy_type", ENERGY_ENTRY_TYPES);
  }
  if (!partial || "quantity" in payload) {
    result.quantity_milliunits = parseScaledDecimal(payload.quantity, "quantity", { optional: true });
  }
  if (!partial || "unit" in payload) result.unit = parseEnum(payload.unit, "unit", ENERGY_UNITS);
  if (!partial || "total_cost" in payload) result.total_cost_rappen = parseMoney(payload.total_cost, "total_cost");
  if (!partial || "is_full" in payload) result.is_full = parseBoolean(payload.is_full ?? false, "is_full");
  if (!partial || "notes" in payload) result.notes = cleanText(payload.notes, "notes");
  if (!partial && result.energy_type && result.unit) assertEnergyUnit(result.energy_type, result.unit);
  return result;
}

async function validateEnergyEntry(context: HouseholdContext,
  database: DatabaseExecutor, vehicleId: number, baseline: VehicleBaseline,
  entry: EnergyStoragePayload, entryId: number | null = null
): Promise<void> {
  const periodic = entry.period_start != null;
  if (periodic) {
    if (baseline.energyType !== "plug_in_hybrid" && baseline.energyType !== "electric") {
      throw new ValidationError("Periodic electricity is only available for plug-in hybrid and electric vehicles.");
    }
    if (!entry.period_end || entry.period_start! > entry.period_end) {
      throw new ValidationError("period_start must not be after period_end.");
    }
  } else if (usesEnergyMileage(baseline.energyType)) {
    requireEnergyMileageProgress(entry, await initialOdometerReading(context, database, vehicleId, baseline));
  }
  if (entry.energy_type !== "electric") return;
  const overlap = await database.query(
    `SELECT id FROM vehicle_energy_entries
     WHERE vehicle_id = $1 AND energy_type = 'electric' AND ($2::integer IS NULL OR id <> $2)
       AND ($3::boolean = TRUE OR period_start IS NOT NULL)
       AND COALESCE(period_start, occurred_on) <= $4
       AND COALESCE(period_end, occurred_on) >= $5
     LIMIT 1`,
    [vehicleId, entryId, periodic, entry.period_end ?? entry.occurred_on, entry.period_start ?? entry.occurred_on]
  );
  if (overlap.rows[0]) {
    throw new ValidationError("This period overlaps another electricity entry. Correct the dates or remove duplicate electricity entries first; nothing has been replaced.");
  }
}

function energyRowsToSummary(
  vehicleId: number,
  rows: DatabaseRow[],
  acquisitionOdometerMeters: number | null
): VehicleEnergySummary {
  const intervals = new Map<string, { odometer: number; quantity: number; complete: boolean }>();
  let latestConsumption: number | null = null;
  const hasPeriodicElectricity = rows.some((row) => row.period_start != null);
  let previousObservedOdometer = acquisitionOdometerMeters;
  const entries: VehicleEnergyEntry[] = [];
  for (const row of rows) {
    const type = String(row.energy_type) as VehicleEnergyEntryType;
    const unit = String(row.unit) as VehicleEnergyUnit;
    if (!ENERGY_ENTRY_TYPES.includes(type) || !ENERGY_UNITS.includes(unit)) {
      throw new Error("Stored vehicle energy entry is invalid.");
    }
    assertEnergyUnit(type, unit);
    const odometerMeters = row.odometer_meters == null ? null : asNumber(row.odometer_meters);
    if (odometerMeters != null) {
      if (previousObservedOdometer != null && odometerMeters < previousObservedOdometer) {
        throw new ValidationError("Energy-entry odometer readings must not decrease over time.");
      }
      previousObservedOdometer = odometerMeters;
    }
    const quantityMilliunits = row.quantity_milliunits == null ? null : asNumber(row.quantity_milliunits);
    const totalCostRappen = row.total_cost_rappen == null ? null : asNumber(row.total_cost_rappen);
    const full = Boolean(row.is_full);
    let consumption: number | null = null;
    const intervalKey = `${type}:${unit}`;
    if (row.period_start == null && !(type === "electric" && hasPeriodicElectricity)) {
      const interval = intervals.get(intervalKey);
      if (interval) {
        if (quantityMilliunits == null) interval.complete = false;
        else interval.quantity += quantityMilliunits;
      }
      if (quantityMilliunits == null) latestConsumption = null;
      if (full && odometerMeters != null) {
        if (interval?.complete && odometerMeters > interval.odometer) {
          consumption = Math.round((interval.quantity / (odometerMeters - interval.odometer)) * 100_000) / 1000;
        }
        latestConsumption = consumption;
        // A full tank/charge establishes a fresh boundary even when its quantity
        // is unknown. The preceding interval remains incomplete.
        intervals.set(intervalKey, { odometer: odometerMeters, quantity: 0, complete: true });
      }
    }
    entries.push({
      id: asNumber(row.id),
      vehicleId,
      entryKind: row.period_start == null ? "single" : "periodic",
      periodStart: row.period_start == null ? null : String(row.period_start),
      periodEnd: row.period_end == null ? null : String(row.period_end),
      occurredOn: String(row.occurred_on),
      odometerKm: odometerMeters == null ? null : odometerMeters / 1000,
      energyType: type,
      quantity: quantityMilliunits == null ? null : quantityMilliunits / 1000,
      unit,
      totalCostRappen,
      unitPriceRappen: totalCostRappen == null || quantityMilliunits == null
        ? null : Math.round((totalCostRappen * 1000) / quantityMilliunits),
      isFull: full,
      consumptionPer100Km: consumption,
      notes: String(row.notes),
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at)
    });
  }
  return {
    vehicleId,
    hasPeriodicElectricity,
    totalCostRappen: entries.reduce((sum, entry) => sum + (entry.totalCostRappen ?? 0), 0),
    unknownCostCount: entries.filter((entry) => entry.totalCostRappen == null).length,
    latestConsumptionPer100Km: latestConsumption,
    entries: entries.reverse()
  };
}

async function buildEnergySummary(context: HouseholdContext, database: DatabaseExecutor, vehicleId: number): Promise<VehicleEnergySummary | null> {
  const baseline = await vehicleBaseline(context, database, vehicleId);
  if (!baseline) return null;
  const initial = usesEnergyMileage(baseline.energyType)
    ? await initialOdometerReading(context, database, vehicleId, baseline)
    : null;
  const rows = await database.query(
    `SELECT * FROM vehicle_energy_entries WHERE vehicle_id = $1 ORDER BY occurred_on ASC, odometer_meters ASC NULLS LAST, id ASC`,
    [vehicleId]
  );
  return energyRowsToSummary(
    vehicleId,
    rows.rows,
    initial?.odometerMeters ?? baseline.acquisitionOdometerMeters
  );
}

export async function getVehicleEnergy(context: HouseholdContext, vehicleId: number): Promise<VehicleEnergySummary | null> {
  await lockVehiclesHousehold(context);

  return buildEnergySummary(context, vehiclesDatabase(context), vehicleId);
}

export async function createVehicleEnergyEntry(context: HouseholdContext, vehicleId: number, payload: unknown): Promise<VehicleEnergySummary | null> {
  await lockVehiclesHousehold(context);

  const entry = normalizeEnergyPayload(requireObject(payload));
  return withVehiclesTransaction(context, async (connection) => {
    // Serialize checks and writes per vehicle so concurrent requests cannot
    // insert overlapping totals/charges after both see an empty period.
    await connection.query("SELECT id FROM vehicles WHERE id = $1 FOR UPDATE", [vehicleId]);
    const baseline = await vehicleBaseline(context, connection, vehicleId);
    if (!baseline) return null;
    await validateEnergyEntry(context, connection, vehicleId, baseline, entry);
    const now = timestamp();
    await connection.query(
      `INSERT INTO vehicle_energy_entries
         (vehicle_id, occurred_on, odometer_meters, energy_type, quantity_milliunits, unit,
          total_cost_rappen, is_full, notes, created_at, updated_at, period_start, period_end, household_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $10, $11, $12, $13)`,
      [vehicleId, entry.occurred_on, entry.odometer_meters, entry.energy_type, entry.quantity_milliunits, entry.unit, entry.total_cost_rappen, entry.is_full, entry.notes, now, entry.period_start ?? null, entry.period_end ?? null, context.householdId]
    );
    await buildMileageSummary(context, connection, vehicleId);
    const summary = await buildEnergySummary(context, connection, vehicleId);
    await touchVehicle(context, connection, vehicleId, now);
    return summary;
  });
}

export async function updateVehicleEnergyEntry(context: HouseholdContext,
  vehicleId: number,
  entryId: number,
  payload: unknown
): Promise<VehicleEnergySummary | null> {
  await lockVehiclesHousehold(context);

  return withVehiclesTransaction(context, async (connection) => {
    await connection.query("SELECT id FROM vehicles WHERE id = $1 FOR UPDATE", [vehicleId]);
    const current = await connection.query(
      "SELECT * FROM vehicle_energy_entries WHERE id = $1 AND vehicle_id = $2",
      [entryId, vehicleId]
    );
    const row = current.rows[0];
    if (!row) return null;
    const updates = normalizeEnergyPayload(requireObject(payload), true, row.period_start == null ? "single" : "periodic");
    const columns = Object.keys(updates);
    if (!columns.length) throw new ValidationError("Provide at least one field to update.");
    const nextType = (updates.energy_type ?? String(row.energy_type)) as VehicleEnergyEntryType;
    const nextUnit = (updates.unit ?? String(row.unit)) as VehicleEnergyUnit;
    assertEnergyUnit(nextType, nextUnit);
    const baseline = await vehicleBaseline(context, connection, vehicleId);
    if (!baseline) return null;
    await validateEnergyEntry(context, connection, vehicleId, baseline, {
      occurred_on: updates.occurred_on ?? String(row.occurred_on),
      odometer_meters: updates.odometer_meters !== undefined
        ? updates.odometer_meters : row.odometer_meters == null ? null : asNumber(row.odometer_meters),
      energy_type: nextType,
      period_start: updates.period_start ?? (row.period_start == null ? null : String(row.period_start)),
      period_end: updates.period_end ?? (row.period_end == null ? null : String(row.period_end))
    }, entryId);
    const now = timestamp();
    const next = { ...updates, updated_at: now };
    const nextColumns = Object.keys(next);
    await connection.query(
      `UPDATE vehicle_energy_entries SET ${nextColumns.map((column, index) => `${column} = $${index + 1}`).join(", ")}
       WHERE id = $${nextColumns.length + 1} AND vehicle_id = $${nextColumns.length + 2}`,
      [...nextColumns.map((column) => next[column as keyof typeof next]), entryId, vehicleId]
    );
    await buildMileageSummary(context, connection, vehicleId);
    const summary = await buildEnergySummary(context, connection, vehicleId);
    await touchVehicle(context, connection, vehicleId, now);
    return summary;
  });
}

export async function deleteVehicleEnergyEntry(context: HouseholdContext, vehicleId: number, entryId: number): Promise<boolean> {
  await lockVehiclesHousehold(context);

  return withVehiclesTransaction(context, async (connection) => {
    await connection.query("SELECT id FROM vehicles WHERE id = $1 FOR UPDATE", [vehicleId]);
    const deleted = await connection.query(
      "DELETE FROM vehicle_energy_entries WHERE id = $1 AND vehicle_id = $2",
      [entryId, vehicleId]
    );
    if ((deleted.rowCount || 0) > 0) await touchVehicle(context, connection, vehicleId, timestamp());
    return (deleted.rowCount || 0) > 0;
  });
}
