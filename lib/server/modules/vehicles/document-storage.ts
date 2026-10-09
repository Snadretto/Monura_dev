import { randomBytes } from "node:crypto";
import { constants } from "node:fs";
import { lstat, mkdir, open, unlink } from "node:fs/promises";
import path from "node:path";
import { registerHouseholdEffects, withHouseholdOperation, type HouseholdContext } from "@/lib/server/households/context";
import { getModuleUploadDirectory } from "@/lib/server/module-files";
import { queryVehiclesDatabase } from "@/lib/server/modules/vehicles/database";

export type VehicleStoredFile = { household_id: string; storage_name: string; storage_layout: string };
function filePath(context: HouseholdContext, file: VehicleStoredFile): string {
  if (file.household_id !== context.householdId || !["legacy", "household"].includes(file.storage_layout) ||
      !/^[a-f0-9]{48}\.(pdf|jpg|png|webp)$/.test(file.storage_name)) throw new Error("Invalid household document storage reference.");
  const moduleRoot = getModuleUploadDirectory("vehicles");
  const directory = file.storage_layout === "legacy" ? moduleRoot : path.join(moduleRoot, context.householdId);
  return path.join(directory, file.storage_name);
}
async function directory(location: string, create = false): Promise<void> {
  if (create) await mkdir(location, { recursive: true, mode: 0o700 });
  const entry = await lstat(location);
  if (!entry.isDirectory() || entry.isSymbolicLink()) throw new Error("Document storage directory must not be a symbolic link.");
}
async function checkDirectories(target: string, create = false): Promise<void> {
  const moduleRoot = getModuleUploadDirectory("vehicles");
  await directory(path.dirname(moduleRoot), create);
  await directory(moduleRoot, create);
  if (path.dirname(target) !== moduleRoot) await directory(path.dirname(target), create);
}
async function remove(target: string): Promise<void> {
  try { await checkDirectories(target); await unlink(target); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
}
async function assertStoredOwner(context: HouseholdContext, file: VehicleStoredFile): Promise<void> {
  const owned = await queryVehiclesDatabase(context,
    "SELECT id FROM vehicle_documents WHERE household_id=$1 AND storage_name=$2 AND storage_layout=$3",
    [context.householdId, file.storage_name, file.storage_layout]);
  if (!owned.rows.length) throw new Error("Document storage reference is not owned by this household.");
}
export function storeVehicleFile(context: HouseholdContext, extension: string, bytes: Buffer): Promise<VehicleStoredFile> {
  return withHouseholdOperation(context, "vehicles", async () => {
    const file = { household_id: context.householdId, storage_layout: "household", storage_name: `${randomBytes(24).toString("hex")}.${extension}` };
    const target = filePath(context, file);
    let created = false;
    registerHouseholdEffects(context, "vehicles", { rollback: async () => { if (created) await remove(target); } });
    await checkDirectories(target, true);
    const handle = await open(target, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
    created = true;
    try { await handle.writeFile(bytes); } finally { await handle.close(); }
    return file;
  });
}
export function readVehicleFile(context: HouseholdContext, file: VehicleStoredFile): Promise<Buffer> {
  return withHouseholdOperation(context, "vehicles", async () => {
    const target = filePath(context, file);
    await assertStoredOwner(context, file);
    await checkDirectories(target);
    const handle = await open(target, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      if (!(await handle.stat()).isFile()) throw new Error("Document storage entry must be a regular file.");
      return await handle.readFile();
    } finally { await handle.close(); }
  });
}
export function deleteVehicleFilesAfterCommit(context: HouseholdContext, files: readonly VehicleStoredFile[]): Promise<void> {
  return withHouseholdOperation(context, "vehicles", async () => {
    for (const file of files) {
      const target = filePath(context, file);
      await assertStoredOwner(context, file);
      registerHouseholdEffects(context, "vehicles", { commit: () => remove(target) });
    }
  });
}
