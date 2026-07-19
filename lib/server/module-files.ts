import { createHash } from "node:crypto";
import { lstat, readdir, rm } from "node:fs/promises";
import path from "node:path";

import type { ModuleId } from "@/lib/modules";
import { UPLOAD_ROOT } from "@/lib/server/config";

export type ModuleFileStoreSummary = {
  exists: boolean;
  fileCount: number;
  totalBytes: number;
  fingerprint: string;
};

export function getModuleUploadDirectory(moduleId: ModuleId): string {
  const root = path.resolve(UPLOAD_ROOT);
  const directory = path.resolve(root, moduleId);
  if (path.dirname(directory) !== root) throw new Error("Module upload directory is outside the configured upload root.");
  return directory;
}

async function collectFiles(directory: string, relative = ""): Promise<Array<{ name: string; size: number }>> {
  let entries;
  try {
    entries = await readdir(path.join(directory, relative), { withFileTypes: true });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
  const files: Array<{ name: string; size: number }> = [];
  for (const entry of entries) {
    const name = relative ? `${relative}/${entry.name}` : entry.name;
    if (entry.isDirectory()) files.push(...await collectFiles(directory, name));
    else if (entry.isFile()) files.push({ name, size: (await lstat(path.join(directory, name))).size });
    else throw new Error(`Unsupported entry in module upload directory: ${name}`);
  }
  return files;
}

export async function inspectModuleFiles(moduleId: ModuleId): Promise<ModuleFileStoreSummary> {
  const directory = getModuleUploadDirectory(moduleId);
  let exists = true;
  try {
    await lstat(directory);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") exists = false;
    else throw error;
  }
  const files = exists ? (await collectFiles(directory)).sort((left, right) => left.name.localeCompare(right.name)) : [];
  return {
    exists,
    fileCount: files.length,
    totalBytes: files.reduce((sum, file) => sum + file.size, 0),
    fingerprint: createHash("sha256").update(JSON.stringify(files)).digest("hex")
  };
}

export async function purgeModuleFiles(moduleId: ModuleId): Promise<void> {
  await rm(getModuleUploadDirectory(moduleId), { recursive: true, force: true });
}
