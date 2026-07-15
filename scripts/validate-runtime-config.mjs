import { parseEnabledModuleIds } from "./module-config.mjs";

function requireHttpsUrl(name, fallback) {
  const value = process.env[name]?.trim() || fallback;

  try {
    if (new URL(value).protocol === "https:") {
      return;
    }
  } catch {
    // Use the common validation error below.
  }

  throw new Error(`Production ${name} must be a valid HTTPS URL.`);
}

parseEnabledModuleIds(process.env.MONURA_ENABLED_MODULES);
requireHttpsUrl("MONURA_KEYCLOAK_URL", "https://keycloak.snadro.ddns.net");
requireHttpsUrl(
  "MONURA_KEYCLOAK_REDIRECT_URI",
  "https://monura.snadro.ddns.net/auth/callback"
);
