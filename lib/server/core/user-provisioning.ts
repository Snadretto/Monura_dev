import { randomUUID } from "node:crypto";
import type { DirectoryUser } from "@/lib/administration-types";
import { KEYCLOAK_INTERNAL_URL, KEYCLOAK_REALM, KEYCLOAK_URL } from "@/lib/server/config";
import { withCoreAdministrationTransaction } from "@/lib/server/db";
import { UserProvisioningError, ValidationError } from "@/lib/server/errors";
import type { SubjectIdentity } from "@/lib/server/households/identity";
import { recordAdministrationAudit, requireAuditReason, requireInstanceAdmin } from "./admin-contract";
import { directorySubject } from "./keycloak-directory";

export function userCreationConfigured(): boolean {
  return Boolean(process.env.MONURA_KEYCLOAK_USER_ADMIN_CLIENT_ID?.trim() && process.env.MONURA_KEYCLOAK_USER_ADMIN_CLIENT_SECRET);
}

export type NewUserInput = { username: unknown; firstName: unknown; lastName: unknown; email: unknown; temporaryPassword: unknown; reason: unknown };

function text(value: unknown, label: string, maximum: number) {
  if (typeof value !== "string" || !value.trim() || value.trim().length > maximum || /[\u0000-\u001f\u007f]/.test(value)) {
    throw new ValidationError(`Enter a valid ${label} of 1–${maximum} characters.`);
  }
  return value.trim();
}

function validate(input: NewUserInput) {
  const username = text(input.username, "username", 255);
  if (/[\s/\\]/.test(username) || username === "." || username === ".." || username.startsWith("service-account-")) throw new ValidationError("Enter a username without spaces or slashes; service-account names are reserved.");
  const firstName = text(input.firstName, "first name", 100), lastName = text(input.lastName, "last name", 100);
  const email = text(input.email, "email address", 320);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new ValidationError("Enter a valid email address.");
  if (typeof input.temporaryPassword !== "string" || input.temporaryPassword.length < 8 || input.temporaryPassword.length > 1024 || /[\u0000-\u001f\u007f]/.test(input.temporaryPassword)) {
    throw new ValidationError("Enter a temporary password of 8–1024 characters without control characters.");
  }
  return { username, firstName, lastName, email, password: input.temporaryPassword, reason: requireAuditReason(input.reason) };
}

async function token() {
  if (!userCreationConfigured()) throw new UserProvisioningError("User creation is not configured. Ask the installation operator to enable it.");
  try {
    const response = await fetch(`${KEYCLOAK_INTERNAL_URL}/realms/${encodeURIComponent(KEYCLOAK_REALM)}/protocol/openid-connect/token`, {
      method: "POST", cache: "no-store", redirect: "error", signal: AbortSignal.timeout(5000),
      headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
      body: new URLSearchParams({ grant_type: "client_credentials", client_id: process.env.MONURA_KEYCLOAK_USER_ADMIN_CLIENT_ID!.trim(), client_secret: process.env.MONURA_KEYCLOAK_USER_ADMIN_CLIENT_SECRET! })
    });
    if (!response.ok || !response.body) throw new Error();
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = []; let size = 0;
    try {
      while (true) {
        const item = await reader.read(); if (item.done) break;
        size += item.value.length;
        if (size > 128 * 1024) { await reader.cancel(); throw new Error(); }
        chunks.push(item.value);
      }
    } finally { reader.releaseLock(); }
    const value = JSON.parse(Buffer.concat(chunks).toString("utf8")).access_token;
    if (typeof value !== "string" || !value || value.length > 65536 || /[\r\n]/.test(value)) throw new Error();
    return value as string;
  } catch { throw new UserProvisioningError("User creation is unavailable. The account was not submitted; try again after checking the service configuration."); }
}

// This is deliberately separate from the read-only directory credential. It
// exposes only account creation, never account updates, roles or password resets.
export async function createUser(actor: SubjectIdentity, input: NewUserInput): Promise<DirectoryUser> {
  await withCoreAdministrationTransaction(database => requireInstanceAdmin(database, actor));
  const user = validate(input);
  const accessToken = await token();
  const attemptId = randomUUID();
  const administrator = await withCoreAdministrationTransaction(async database => {
    const admin = await requireInstanceAdmin(database, actor);
    await recordAdministrationAudit(database, admin.id, null, "identity.creation.requested", { attemptId, reason: user.reason });
    return admin;
  });
  // The committed, authorized intent admits one external write. No network I/O
  // holds the Core lock. Revocation prevents later attempts, not an admitted one.
  const endpoint = `${KEYCLOAK_INTERNAL_URL}/admin/realms/${encodeURIComponent(KEYCLOAK_REALM)}/users`;
  let subject: string | undefined;
  let outcome = "unknown";
  let failure: UserProvisioningError | undefined;
  try {
    const response = await fetch(endpoint, {
      method: "POST", cache: "no-store", redirect: "error", signal: AbortSignal.timeout(5000),
      headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ username: user.username, firstName: user.firstName, lastName: user.lastName, email: user.email,
        emailVerified: false, enabled: true, requiredActions: ["UPDATE_PASSWORD"],
        credentials: [{ type: "password", value: user.password, temporary: true }] })
    });
    await response.body?.cancel(); // Never expose or log provider validation bodies.
    if (response.status === 409) {
      outcome = "conflict";
      failure = new UserProvisioningError("A user with this username or email already exists. Search for the existing account.", 409);
    } else if (response.status === 400) {
      outcome = "rejected";
      failure = new UserProvisioningError("The account details or temporary password do not meet the configured account policy. Review them and try again.", 400);
    } else if (response.status === 401 || response.status === 403) {
      outcome = "rejected";
      failure = new UserProvisioningError("User creation is not authorized by the account service. Ask the installation operator to check its permissions.");
    } else if (response.status === 201) {
      const location = new URL(response.headers.get("location") || "", endpoint);
      const prefix = new URL(endpoint).pathname + "/";
      const origins = [new URL(KEYCLOAK_INTERNAL_URL).origin, new URL(KEYCLOAK_URL).origin];
      if (!origins.includes(location.origin) || !location.pathname.startsWith(prefix) || location.search || location.hash) throw new Error();
      subject = directorySubject(decodeURIComponent(location.pathname.slice(prefix.length)));
      outcome = "created";
    }
  } catch { /* The remote write may have committed; never repeat it automatically. */ }
  try {
    await withCoreAdministrationTransaction(database => recordAdministrationAudit(database, administrator.id, null, "identity.creation.finished", {
      attemptId, outcome, ...(subject ? { subject } : {})
    }));
  } catch {
    throw new UserProvisioningError("The account may have been created, but its completion could not be recorded. Search for it before submitting again; contact the installation operator.");
  }
  if (failure) throw failure;
  if (!subject) throw new UserProvisioningError("The account creation outcome is uncertain. Search for the account before submitting again; do not assume it failed.");
  // No local identity, administrator grant or household membership is created.
  return { subject, username: user.username, displayName: `${user.firstName} ${user.lastName}`, email: user.email, enabled: true };
}
