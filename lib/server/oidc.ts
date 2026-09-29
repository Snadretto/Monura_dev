import { createHash } from "node:crypto";
import { createRemoteJWKSet, jwtVerify } from "jose";

import { KEYCLOAK_CLIENT_ID, KEYCLOAK_INTERNAL_URL, KEYCLOAK_REALM, KEYCLOAK_URL } from "@/lib/server/config";
import { AuthenticationError } from "@/lib/server/errors";
import { subjectIdentityFromValidatedClaims, type SubjectIdentity } from "@/lib/server/households/identity";
import type { UserProfile } from "@/lib/types";

const issuer = `${KEYCLOAK_URL}/realms/${KEYCLOAK_REALM}`;
// Only configured provider endpoints are used, never a URL from an untrusted JWT.
const keys = createRemoteJWKSet(new URL(`${KEYCLOAK_INTERNAL_URL}/realms/${KEYCLOAK_REALM}/protocol/openid-connect/certs`), {
  timeoutDuration: 5000, cooldownDuration: 30000, cacheMaxAge: 600000
});

export function buildUserProfile(claims: Readonly<Record<string, unknown>>): UserProfile {
  const text = (key: string) => typeof claims[key] === "string" ? claims[key].trim() : "";
  const username = text("preferred_username") || text("email") || text("sub") || "user";
  return {
    username,
    displayName: text("name") || [text("given_name"), text("family_name")].filter(Boolean).join(" ") || username,
    email: text("email")
  };
}

export async function verifyIdentityToken(
  token: unknown, accessToken: string, nonce: string,
  previousIdentity?: SubjectIdentity
): Promise<{ identity: SubjectIdentity; user: UserProfile; expiresAt: number }> {
  try {
    if (typeof token !== "string" || !token || !nonce) throw new Error("Missing ID token or nonce");
    const { payload } = await jwtVerify(token, keys, {
      issuer, audience: KEYCLOAK_CLIENT_ID, algorithms: ["RS256"],
      requiredClaims: ["iss", "sub", "aud", "exp", "iat"], clockTolerance: 5
    });
    if (typeof payload.iat !== "number" || payload.iat > Date.now() / 1000 + 5 || payload.exp! <= payload.iat) {
      throw new Error("Invalid token time");
    }
    if ((Array.isArray(payload.aud) && payload.aud.length > 1 && payload.azp !== KEYCLOAK_CLIENT_ID) ||
        (payload.azp !== undefined && payload.azp !== KEYCLOAK_CLIENT_ID)) throw new Error("Invalid authorized party");
    // Refresh ID tokens may omit nonce; if present it must match the original login.
    if ((!previousIdentity || payload.nonce !== undefined) && payload.nonce !== nonce) throw new Error("Invalid nonce");
    if (payload.at_hash !== undefined && payload.at_hash !== createHash("sha256").update(accessToken, "ascii").digest().subarray(0, 16).toString("base64url")) {
      throw new Error("Invalid access token binding");
    }
    const identity = subjectIdentityFromValidatedClaims(payload, issuer);
    if (previousIdentity && (identity.issuer !== previousIdentity.issuer || identity.subject !== previousIdentity.subject)) {
      throw new Error("Refresh changed identity");
    }
    return { identity, user: buildUserProfile(payload), expiresAt: payload.exp! };
  } catch {
    // No JWTs, provider payloads or detailed signature errors in redirects/logs.
    throw new AuthenticationError("Authentication token validation failed.");
  }
}
