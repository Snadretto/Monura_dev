import path from "node:path";
import { fileURLToPath } from "node:url";

import { closeDatabasePool } from "@/lib/server/db";
import { applyOperatorAdmin, planOperatorAdmin, type OperatorAdminRequest } from "@/lib/server/core/operator-admin";

const usage = "Usage: instance-admin.mjs <plan|apply> <bootstrap|recover> " +
  "--issuer <configured-issuer> --subject <exact-subject> --reason <audit-reason> " +
  "[--reactivate] [--confirm-plan <sha256> (apply only)]";

export function parseInstanceAdminCommand(args: string[]): {
  action: "plan" | "apply"; request: OperatorAdminRequest; expectedPlanHash?: string;
} {
  const [action, operation, ...flags] = args;
  if ((action !== "plan" && action !== "apply") || (operation !== "bootstrap" && operation !== "recover")) {
    throw new Error(usage);
  }
  const values = new Map<string, string>();
  for (let index = 0; index < flags.length; index++) {
    const flag = flags[index];
    if (!["--issuer", "--subject", "--reason", "--reactivate", "--confirm-plan"].includes(flag) || values.has(flag)) {
      throw new Error(usage);
    }
    if (flag === "--reactivate") {
      if (operation !== "recover") throw new Error(usage);
      values.set(flag, "true");
    } else {
      const value = flags[++index];
      if (!value?.trim() || value.startsWith("--")) throw new Error(usage);
      values.set(flag, value);
    }
  }
  const issuer = values.get("--issuer"), subject = values.get("--subject"), reason = values.get("--reason");
  const expectedPlanHash = values.get("--confirm-plan");
  if (!issuer || !subject || !reason || (action === "plan" && expectedPlanHash !== undefined) ||
      (action === "apply" && !/^[a-f0-9]{64}$/.test(expectedPlanHash ?? ""))) throw new Error(usage);
  return {
    action, request: { operation, issuer, subject, reason, reactivate: values.has("--reactivate") },
    ...(expectedPlanHash ? { expectedPlanHash } : {})
  };
}

async function runCli(): Promise<void> {
  try {
    const command = parseInstanceAdminCommand(process.argv.slice(2));
    const result = command.action === "plan"
      ? await planOperatorAdmin(command.request)
      : await applyOperatorAdmin(command.request, command.expectedPlanHash!);
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  } catch (error) {
    // Do not serialize pg/fetch errors, connection options or environment secrets.
    process.stderr.write(`ERROR: ${error instanceof Error ? error.message : "Instance administration failed."}\n`);
    process.exitCode = 1;
  } finally {
    try { await closeDatabasePool(); }
    catch {
      process.stderr.write("ERROR: Database shutdown failed.\n");
      process.exitCode = 1;
    }
  }
}

const executedFile = process.argv[1] ? path.resolve(process.argv[1]) : "";
if (executedFile === fileURLToPath(import.meta.url)) await runCli();
