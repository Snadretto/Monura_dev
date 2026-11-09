import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { lstat, open, readFile, realpath } from "node:fs/promises";
import path from "node:path";
import { parseEnabledModuleIds } from "@/lib/modules";

export type RecipesBackupLocation = { directory: string; configurationFile: string };
const hash = (value: Buffer) => createHash("sha256").update(value).digest("hex");

// Operator-only filesystem access. Never include backup bytes/secrets in a plan,
// journal or diagnostic. Existing backup.sh verifies actual dump/tar structure.
export async function verifyRecipesBackup(location: RecipesBackupLocation) {
  if (!location || typeof location.directory !== "string" || typeof location.configurationFile !== "string") {
    throw new Error("A complete backup directory and private configuration snapshot are required.");
  }
  const directory = await realpath(location.directory);
  const read = async (filename: string) => {
    const file = path.join(directory, filename), info = await lstat(file);
    if (!info.isFile() || info.isSymbolicLink()) throw new Error(`Unsafe backup entry: ${filename}.`);
    return readFile(file);
  };
  const fileHash = async (filename: string) => {
    const file = await open(path.join(directory, filename), constants.O_RDONLY | constants.O_NOFOLLOW);
    try {
      if (!(await file.stat()).isFile()) throw new Error("Backup entry must be a regular file.");
      const checksum = createHash("sha256");
      for await (const chunk of file.createReadStream({ autoClose: false })) checksum.update(chunk);
      return checksum.digest("hex");
    } finally { await file.close(); }
  };
  await read("COMPLETE");
  const manifest = await read("backup-manifest.env"), sums = await read("SHA256SUMS");
  const entries = sums.toString("utf8").trim().split("\n").map(line => /^([a-f0-9]{64}) [ *]([^/]+)$/.exec(line));
  const expected = ["monura.dump", "keycloak.dump", "monura-uploads.tar.gz", "deployment-info.txt", "backup-manifest.env"];
  if (entries.length !== expected.length || expected.some(name => entries.filter(entry => entry?.[2] === name).length !== 1)) {
    throw new Error("Backup checksum inventory is incomplete or unexpected.");
  }
  for (const entry of entries) {
    if (!entry || !expected.includes(entry[2]) || await fileHash(entry[2]) !== entry[1]) throw new Error("Backup checksum verification failed.");
  }
  const fields = manifest.toString("utf8").trim().split("\n").map(line => /^([A-Z_]+)=([^\r\n]*)$/.exec(line));
  if (fields.some(field => !field) || new Set(fields.map(field => field![1])).size !== fields.length) throw new Error("Invalid backup manifest.");
  const metadata = Object.fromEntries(fields.map(field => [field![1], field![2]]));
  if (metadata.MONURA_BACKUP_FORMAT_VERSION !== "2" || !/^[a-f0-9]{40,64}$/.test(metadata.MONURA_BACKUP_GIT_REVISION ?? "")) {
    throw new Error("Handover requires a current full backup with an exact source revision.");
  }
  const modules = parseEnabledModuleIds(metadata.MONURA_ENABLED_MODULES);
  if (modules.join(",") !== metadata.MONURA_ENABLED_MODULES) throw new Error("Backup module selection is not canonical.");
  for (const name of ["monura.dump", "keycloak.dump"]) {
    const file = await open(path.join(directory, name), constants.O_RDONLY | constants.O_NOFOLLOW);
    try {
      const header = Buffer.alloc(5); await file.read(header, 0, 5, 0);
      if (!header.equals(Buffer.from("PGDMP"))) throw new Error("Backup is not a PostgreSQL custom archive.");
    } finally { await file.close(); }
  }
  const configuration = await lstat(location.configurationFile);
  if (!configuration.isFile() || configuration.isSymbolicLink() || (configuration.mode & 0o077)) throw new Error("Configuration snapshot must be a private regular file (0600).");
  const bytes = await readFile(location.configurationFile);
  if (!bytes.length) throw new Error("Configuration snapshot is empty.");
  return { manifestSha256: hash(manifest), checksumsSha256: hash(sums), configurationSha256: hash(bytes),
    sourceRevision: metadata.MONURA_BACKUP_GIT_REVISION, configuredModuleIds: modules };
}
