// Operator-only entry point. Never import from routes, auth callbacks or modules.
import { createHash, randomUUID } from "node:crypto";

import { withCoreAdministrationTransaction, type DatabaseExecutor } from "@/lib/server/db";
import { ValidationError } from "@/lib/server/errors";
import {
  configuredSubjectIdentity, recordAdministrationAudit, requireAuditReason, type CoreIdentityRow
} from "@/lib/server/core/admin-contract";

export type OperatorAdminRequest = {
  operation: "bootstrap" | "recover";
  issuer: string;
  subject: string;
  reason: string;
  reactivate?: boolean;
};

function normalizeRequest(input: OperatorAdminRequest): Required<OperatorAdminRequest> {
  if (input.operation !== "bootstrap" && input.operation !== "recover") {
    throw new ValidationError("Choose bootstrap or recover explicitly.");
  }
  if (input.reactivate !== undefined && typeof input.reactivate !== "boolean") {
    throw new ValidationError("Reactivation requires an explicit boolean.");
  }
  if (input.reactivate && input.operation !== "recover") {
    throw new ValidationError("Explicit reactivation is available only for recovery.");
  }
  const identity = configuredSubjectIdentity(input);
  return Object.freeze({
    operation: input.operation, ...identity,
    reason: requireAuditReason(input.reason), reactivate: input.reactivate ?? false
  });
}

async function buildPlan(database: DatabaseExecutor, request: Required<OperatorAdminRequest>) {
  const location = await database.query<{ database: string; schema: string }>(
    "SELECT current_database() AS database, current_schema() AS schema"
  );
  const identities = await database.query<CoreIdentityRow>(
    "SELECT id, issuer, subject, is_active, is_instance_admin FROM monura_identities WHERE issuer = $1 AND subject = $2 FOR UPDATE",
    [request.issuer, request.subject]
  );
  const target = identities.rows[0];
  const administrators = await database.query<{ id: string }>(
    "SELECT id FROM monura_identities WHERE is_active AND is_instance_admin AND issuer = $1 ORDER BY id",
    [request.issuer]
  );
  const audit = await database.query<{ count: string | number }>(
    "SELECT COUNT(*) AS count FROM monura_household_audit"
  );
  if (request.operation === "bootstrap" && administrators.rows.length > 0) {
    throw new ValidationError("An active administrator already exists. Use authenticated administration or explicit operator recovery.");
  }
  if (target && !target.is_active && !request.reactivate) {
    throw new ValidationError("The target identity is inactive. Recovery requires explicit --reactivate confirmation.");
  }
  const plan = {
    schemaVersion: 1,
    location: location.rows[0],
    request,
    target: target ? { id: target.id, active: target.is_active, administrator: target.is_instance_admin } : null,
    activeAdminCount: administrators.rows.length,
    auditEventCount: Number(audit.rows[0].count),
    changesRequired: !target || !target.is_active || !target.is_instance_admin
  };
  // Target, operation, reactivation, reason and current admin state are all bound
  // to confirmation. A plan is not a credential and never replaces operator access.
  const planHash = createHash("sha256")
    .update(JSON.stringify({ ...plan, administrators: administrators.rows.map(row => row.id) }))
    .digest("hex");
  return { ...plan, planHash };
}

export async function planOperatorAdmin(input: OperatorAdminRequest) {
  const request = normalizeRequest(input);
  return withCoreAdministrationTransaction(database => buildPlan(database, request));
}

export async function applyOperatorAdmin(input: OperatorAdminRequest, expectedPlanHash: string) {
  const request = normalizeRequest(input);
  if (!/^[a-f0-9]{64}$/.test(expectedPlanHash)) throw new ValidationError("An exact 64-character plan hash is required.");
  return withCoreAdministrationTransaction(async database => {
    const plan = await buildPlan(database, request);
    if (plan.planHash !== expectedPlanHash) {
      throw new ValidationError("The operator plan changed. Review a fresh plan before applying it.");
    }
    if (!plan.changesRequired) return { changed: false, identityId: plan.target!.id };
    const identityId = plan.target?.id ?? randomUUID();
    if (plan.target) {
      await database.query("UPDATE monura_identities SET is_instance_admin = TRUE, is_active = TRUE WHERE id = $1", [identityId]);
    } else {
      await database.query(
        "INSERT INTO monura_identities (id, issuer, subject, is_instance_admin) VALUES ($1, $2, $3, TRUE)",
        [identityId, request.issuer, request.subject]
      );
    }
    // No OIDC actor exists on the operator path: never impersonate the target.
    await recordAdministrationAudit(database, null, null, `operator.admin.${request.operation}`, {
      source: "operator-cli", identityId,
      before: plan.target ? { active: plan.target.active, administrator: plan.target.administrator } : null,
      after: { active: true, administrator: true },
      explicitReactivation: request.reactivate, reason: request.reason
    });
    return { changed: true, identityId };
  });
}
