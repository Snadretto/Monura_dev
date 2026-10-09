import type { HouseholdContext } from "@/lib/server/households/context";
import { vehiclesDatabase, withVehiclesTransaction, lockVehiclesHousehold } from "@/lib/server/modules/vehicles/database";
import { type DatabaseExecutor, type DatabaseRow } from "@/lib/server/db";
import { ValidationError } from "@/lib/server/errors";
import { getVehicleMileage } from "@/lib/server/modules/vehicles/activity-service";
import type { VehicleTireSet, VehicleTireSummary, VehicleTireType } from "@/lib/types";

const TYPES: VehicleTireType[] = ["summer", "winter", "all_season", "offroad"];
const AGE_WARNING_MONTHS = 72;
const asNumber = (value: unknown) => typeof value === "number" ? value : Number(value);
const now = () => new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
function object(value: unknown): Record<string, unknown> { if (!value || typeof value !== "object" || Array.isArray(value)) throw new ValidationError("Request body must be a JSON object."); return value as Record<string, unknown>; }
function text(value: unknown, name: string, required = false): string { const result = String(value ?? "").trim(); if (required && !result) throw new ValidationError(`${name} is required.`); if (result.length > 500) throw new ValidationError(`${name} must be at most 500 characters.`); return result; }
function date(value: unknown, name: string, optional = false): string | null { if (optional && (value == null || String(value).trim() === "")) return null; const result = String(value ?? "").trim(); const parsed = new Date(`${result}T00:00:00Z`); if (!/^\d{4}-\d{2}-\d{2}$/.test(result) || Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0,10) !== result) throw new ValidationError(`${name} must be a valid YYYY-MM-DD date.`); return result; }
function scaled(value: unknown, name: string, optional = false): number | null { if (optional && (value == null || String(value).trim() === "")) return null; const raw=String(value??"").trim(); if (!/^\d+(?:[.,]\d{1,3})?$/.test(raw)) throw new ValidationError(`${name} must have at most three decimals.`); const result=Math.round(Number(raw.replace(",","."))*1000); if (!Number.isSafeInteger(result)||result<0||result>2_000_000_000) throw new ValidationError(`${name} is outside the supported range.`); return result; }
function money(value: unknown): number { const raw=String(value??"0").trim(); if(!/^\d+(?:[.,]\d{1,2})?$/.test(raw)) throw new ValidationError("purchase_cost must be a non-negative CHF amount with at most two decimals."); return Math.round(Number(raw.replace(",","."))*100); }

type SetInput={name:string;tire_type:VehicleTireType;manufacturer:string;model:string;dimension:string;manufactured_on:string|null;expected_distance_meters:number|null;purchase_cost_rappen:number;storage_location:string;notes:string};
function normalizeSet(payload: unknown): SetInput { const body=object(payload); const allowed=new Set(["name","tire_type","manufacturer","model","dimension","manufactured_on","expected_distance_km","purchase_cost","storage_location","notes"]); const unexpected=Object.keys(body).filter(k=>!allowed.has(k)); if(unexpected.length) throw new ValidationError(`Unexpected field(s): ${unexpected.join(", ")}.`); const tireType=String(body.tire_type??"").toLowerCase() as VehicleTireType; if(!TYPES.includes(tireType)) throw new ValidationError(`tire_type must be one of: ${TYPES.join(", ")}.`); return {name:text(body.name,"name",true),tire_type:tireType,manufacturer:text(body.manufacturer,"manufacturer"),model:text(body.model,"model"),dimension:text(body.dimension,"dimension"),manufactured_on:date(body.manufactured_on,"manufactured_on",true),expected_distance_meters:scaled(body.expected_distance_km,"expected_distance_km",true),purchase_cost_rappen:money(body.purchase_cost),storage_location:text(body.storage_location,"storage_location"),notes:text(body.notes,"notes")}; }
function monthsOld(value:string|null):number|null { if(!value)return null; const made=new Date(`${value}T00:00:00Z`); const current=new Date(); return Math.max(0,(current.getUTCFullYear()-made.getUTCFullYear())*12+current.getUTCMonth()-made.getUTCMonth()); }
async function exists(context: HouseholdContext, db:DatabaseExecutor,vehicleId:number){return Boolean((await db.query("SELECT 1 FROM vehicles WHERE id=$1",[vehicleId])).rows[0]);}

async function buildSummary(context: HouseholdContext, db:DatabaseExecutor, vehicleId:number):Promise<VehicleTireSummary|null>{
  if(!(await exists(context, db,vehicleId)))return null;
  const [setsResult,mountResult,mileage]=[await db.query("SELECT * FROM vehicle_tire_sets WHERE vehicle_id=$1 ORDER BY created_at DESC,id DESC",[vehicleId]),
    await db.query(`SELECT m.* FROM vehicle_tire_mounts m JOIN vehicle_tire_sets s ON s.id=m.tire_set_id WHERE s.vehicle_id=$1 ORDER BY m.mounted_on ASC,m.id ASC`,[vehicleId]),
    await getVehicleMileage(context, vehicleId)] as const;
  const currentMeters=mileage?.currentOdometerKm==null?null:Math.round(mileage.currentOdometerKm*1000);
  const bySet=new Map<number,DatabaseRow[]>(); for(const row of mountResult.rows){const id=asNumber(row.tire_set_id);bySet.set(id,[...(bySet.get(id)||[]),row]);}
  const sets:VehicleTireSet[]=setsResult.rows.map(row=>{
    const id=asNumber(row.id); let total=0; const mounts=(bySet.get(id)||[]).map(m=>{const start=asNumber(m.mounted_odometer_meters);const end=m.removed_odometer_meters==null?currentMeters:asNumber(m.removed_odometer_meters);const distance=Math.max(0,(end??start)-start);total+=distance;return{id:asNumber(m.id),mountedOn:String(m.mounted_on),mountedOdometerKm:start/1000,removedOn:m.removed_on==null?null:String(m.removed_on),removedOdometerKm:m.removed_odometer_meters==null?null:asNumber(m.removed_odometer_meters)/1000,distanceKm:distance/1000};}).reverse();
    const expected=row.expected_distance_meters==null?null:asNumber(row.expected_distance_meters);const age=monthsOld(row.manufactured_on==null?null:String(row.manufactured_on));
    return{id,vehicleId,name:String(row.name),tireType:String(row.tire_type) as VehicleTireType,manufacturer:String(row.manufacturer),model:String(row.model),dimension:String(row.dimension),manufacturedOn:row.manufactured_on==null?null:String(row.manufactured_on),expectedDistanceKm:expected==null?null:expected/1000,purchaseCostRappen:asNumber(row.purchase_cost_rappen),storageLocation:String(row.storage_location),notes:String(row.notes),isMounted:mounts.some(m=>m.removedOn==null),mountedDistanceKm:total/1000,ageMonths:age,distanceWarning:expected!=null&&total>=expected,ageWarning:age!=null&&age>=AGE_WARNING_MONTHS,createdAt:String(row.created_at),updatedAt:String(row.updated_at),mounts};
  });
  return{vehicleId,totalCostRappen:sets.reduce((sum,set)=>sum+set.purchaseCostRappen,0),sets};
}

export async function getVehicleTires(context: HouseholdContext, vehicleId:number) {
  await lockVehiclesHousehold(context);
 return buildSummary(context, vehiclesDatabase(context),vehicleId); }
export async function createVehicleTireSet(context: HouseholdContext, vehicleId:number,payload:unknown){
  await lockVehiclesHousehold(context);
  const input=normalizeSet(payload);return withVehiclesTransaction(context,async db=>{if(!(await exists(context, db,vehicleId)))return null;const stamp=now();await db.query(`INSERT INTO vehicle_tire_sets (vehicle_id,name,tire_type,manufacturer,model,dimension,manufactured_on,expected_distance_meters,purchase_cost_rappen,storage_location,notes,created_at,updated_at, household_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$12, $13)`,[vehicleId,input.name,input.tire_type,input.manufacturer,input.model,input.dimension,input.manufactured_on,input.expected_distance_meters,input.purchase_cost_rappen,input.storage_location,input.notes,stamp, context.householdId]);return buildSummary(context, db,vehicleId);});}
export async function updateVehicleTireSet(context: HouseholdContext, vehicleId:number,setId:number,payload:unknown){
  await lockVehiclesHousehold(context);
  const input=normalizeSet(payload);return withVehiclesTransaction(context,async db=>{const stamp=now();const updated=await db.query(`UPDATE vehicle_tire_sets SET name=$1,tire_type=$2,manufacturer=$3,model=$4,dimension=$5,manufactured_on=$6,expected_distance_meters=$7,purchase_cost_rappen=$8,storage_location=$9,notes=$10,updated_at=$11 WHERE id=$12 AND vehicle_id=$13`,[input.name,input.tire_type,input.manufacturer,input.model,input.dimension,input.manufactured_on,input.expected_distance_meters,input.purchase_cost_rappen,input.storage_location,input.notes,stamp,setId,vehicleId]);return updated.rowCount?buildSummary(context, db,vehicleId):null;});}
export async function deleteVehicleTireSet(context: HouseholdContext, vehicleId:number,setId:number){
  await lockVehiclesHousehold(context);
  return withVehiclesTransaction(context,async db=>Boolean((await db.query("DELETE FROM vehicle_tire_sets WHERE id=$1 AND vehicle_id=$2",[setId,vehicleId])).rowCount));}
export async function mountVehicleTireSet(context: HouseholdContext, vehicleId:number,setId:number,payload:unknown){
  await lockVehiclesHousehold(context);
  const body=object(payload),mountedOn=date(body.mounted_on,"mounted_on")!,meters=scaled(body.odometer_km,"odometer_km")!;return withVehiclesTransaction(context,async db=>{if(!(await db.query("SELECT 1 FROM vehicle_tire_sets WHERE id=$1 AND vehicle_id=$2",[setId,vehicleId])).rows[0])return null;if((await db.query(`SELECT 1 FROM vehicle_tire_mounts m JOIN vehicle_tire_sets s ON s.id=m.tire_set_id WHERE s.vehicle_id=$1 AND m.removed_on IS NULL`,[vehicleId])).rows[0])throw new ValidationError("Remove the currently mounted tire set before mounting another one.");const stamp=now();await db.query("INSERT INTO vehicle_tire_mounts (tire_set_id,mounted_on,mounted_odometer_meters,created_at,updated_at, household_id) VALUES ($1,$2,$3,$4,$4, $5)",[setId,mountedOn,meters,stamp, context.householdId]);return buildSummary(context, db,vehicleId);});}
export async function removeVehicleTireSet(context: HouseholdContext, vehicleId:number,setId:number,payload:unknown){
  await lockVehiclesHousehold(context);
  const body=object(payload),removedOn=date(body.removed_on,"removed_on")!,meters=scaled(body.odometer_km,"odometer_km")!;return withVehiclesTransaction(context,async db=>{const active=await db.query<{id:number;mounted_on:string;mounted_odometer_meters:number}>(`SELECT m.id,m.mounted_on,m.mounted_odometer_meters FROM vehicle_tire_mounts m JOIN vehicle_tire_sets s ON s.id=m.tire_set_id WHERE s.vehicle_id=$1 AND s.id=$2 AND m.removed_on IS NULL`,[vehicleId,setId]);const row=active.rows[0];if(!row)return null;if(removedOn<String(row.mounted_on)||meters<asNumber(row.mounted_odometer_meters))throw new ValidationError("Removal date and odometer must not precede the mounting values.");await db.query("UPDATE vehicle_tire_mounts SET removed_on=$1,removed_odometer_meters=$2,updated_at=$3 WHERE id=$4",[removedOn,meters,now(),row.id]);return buildSummary(context, db,vehicleId);});}
