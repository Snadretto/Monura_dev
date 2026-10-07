import { describe, expect, it } from "vitest";
import {
  buildAuthConfig,
  buildAuthorizationUrl,
  buildCodeChallenge,
  buildLogoutUrl,
  buildUserProfile,
  sanitizeNextPath
} from "@/lib/server/auth";

describe("auth URL and profile helpers", () => {
  it("builds auth config and auth URLs", () => {
    const config = buildAuthConfig();
    const authorizationUrl = buildAuthorizationUrl("state-123", buildCodeChallenge("verifier-value"), "synthetic-nonce");
    const logoutUrl = buildLogoutUrl("id-token-value");

    expect(config.enabled).toBe(true);
    expect(config.authenticated).toBe(false);
    expect(config.loginUrl).toBe("/auth/login");
    expect(config.logoutUrl).toBe("/auth/logout");
    expect(authorizationUrl).toContain("state=state-123");
    expect(authorizationUrl).toContain("code_challenge=");
    expect(authorizationUrl).toContain("code_challenge_method=S256");
    expect(logoutUrl).toContain("/protocol/openid-connect/logout?");
    expect(logoutUrl).toContain("client_id=monura-web");
    expect(logoutUrl).toContain("id_token_hint=id-token-value");
  });

  it("sanitizes next paths and projects profiles from already validated claims", () => {
    const profile = buildUserProfile({
        preferred_username: "chef",
        name: "Monura Chef",
        email: "chef@monura.local"
    });

    expect(sanitizeNextPath("/alerts")).toBe("/alerts");
    expect(sanitizeNextPath("//evil.example")).toBe("/");
    expect(sanitizeNextPath("https://evil.example")).toBe("/");
    expect(sanitizeNextPath("/auth/logout")).toBe("/");
    expect(profile.username).toBe("chef");
    expect(profile.displayName).toBe("Monura Chef");
    expect(profile.email).toBe("chef@monura.local");
  });
});
