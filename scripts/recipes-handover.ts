import path from "node:path";
import { fileURLToPath } from "node:url";
import { closeDatabasePool } from "@/lib/server/db";
import { planRecipesHandover, applyRecipesHandover, type RecipesHandoverRequest } from "@/lib/server/core/operator-recipes-handover";
import { planRecipesLifecycle, applyRecipesLifecycle, type RecipesLifecycleRequest } from "@/lib/server/core/operator-recipes-lifecycle";

export function parseRecipesHandoverCommand(args: string[]) {
  const [action, hash, directory, configurationFile, stopped, ...extra] = args;
  if (extra.length || !["plan", "apply", "lifecycle-plan", "lifecycle-apply"].includes(action) ||
      (action.endsWith("plan") ? args.length !== 1 : args.length !== 5 || !/^[a-f0-9]{64}$/.test(hash) || !directory || !configurationFile || stopped !== "--writers-stopped")) {
    throw new Error("Usage: recipes-handover.mjs plan|lifecycle-plan | apply|lifecycle-apply <reviewed-hash> <backup-directory> <private-config-snapshot> --writers-stopped; explicit JSON on stdin.");
  }
  return { action, hash, backup: { directory, configurationFile } };
}
async function runCli() {
  try {
    const command = parseRecipesHandoverCommand(process.argv.slice(2));
    let json = "";
    for await (const chunk of process.stdin) {
      json += chunk.toString();
      if (Buffer.byteLength(json) > 1024 * 1024) throw new Error("Handover request exceeds 1 MiB.");
    }
    const request = JSON.parse(json);
    const result = command.action === "plan" ? await planRecipesHandover(request as RecipesHandoverRequest) :
      command.action === "apply" ? await applyRecipesHandover(request, command.hash, command.backup, true) :
      command.action === "lifecycle-plan" ? await planRecipesLifecycle(request as RecipesLifecycleRequest) :
      await applyRecipesLifecycle(request, command.hash, command.backup, true);
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  } catch (error) {
    process.stderr.write(`ERROR: ${error instanceof Error ? error.message : "Recipes maintenance failed."}\n`);
    process.exitCode = 1;
  } finally { await closeDatabasePool(); }
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await runCli();
