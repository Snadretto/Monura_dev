import { AuthenticationError } from "@/lib/server/errors";

export type SubjectIdentity = Readonly<{ issuer: string; subject: string }>;

/**
 * Extract a stable identity AFTER server-side OIDC authentication/validation.
 * This does not verify a JWT and must never consume arbitrary browser claims.
 * Preserve exact issuer/subject strings: email/usernames are not identity keys.
 */
export function subjectIdentityFromValidatedClaims(
  claims: Readonly<Record<string, unknown>>,
  expectedIssuer: string
): SubjectIdentity {
  const { iss, sub } = claims;
  if (
    typeof expectedIssuer !== "string" || !expectedIssuer ||
    typeof iss !== "string" || iss !== expectedIssuer ||
    typeof sub !== "string" || !sub || sub.length > 255 ||
    /[\u0000-\u0020\u007f]/.test(sub)
  ) {
    throw new AuthenticationError("A valid issuer and subject are required.");
  }
  return Object.freeze({ issuer: iss, subject: sub });
}
