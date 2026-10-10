import path from "node:path";
import { fileURLToPath } from "node:url";
import { closeDatabasePool } from "@/lib/server/db";
import { planHouseholdUpgrade, applyHouseholdUpgrade, type HouseholdUpgradeRequest } from "@/lib/server/core/operator-household-upgrade";

export function parseHouseholdUpgradeCommand(args: string[]) {
  const [action, hash, ...extra] = args;
  if (extra.length || (action !== "plan" && action !== "apply") ||
      (action === "plan" && hash !== undefined) || (action === "apply" && !/^[a-f0-9]{64}$/.test(hash ?? ""))) {
    throw new Error("Usage: household-upgrade.mjs plan | apply <reviewed-plan-sha256>; explicit JSON configuration on stdin.");
  }
  return { action, hash };
}

async function runCli() {
  try {
    const { action, hash } = parseHouseholdUpgradeCommand(process.argv.slice(2));
    let json = "";
    for await (const chunk of process.stdin) {
      json += chunk.toString();
      if (Buffer.byteLength(json) > 256 * 1024) throw new Error("Upgrade configuration exceeds 256 KiB.");
    }
    const request = JSON.parse(json) as HouseholdUpgradeRequest;
    const result = action === "plan" ? await planHouseholdUpgrade(request) : await applyHouseholdUpgrade(request, hash!);
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  } catch (error) {
    process.stderr.write(`ERROR: ${error instanceof Error ? error.message : "Household upgrade failed."}\n`);
    process.exitCode = 1;
  } finally {
    try { await closeDatabasePool(); } catch { process.exitCode = 1; }
  }
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await runCli();
