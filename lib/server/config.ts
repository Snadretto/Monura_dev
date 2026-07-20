function readIntegerEnv(name: string, fallback: number): number {
  const value = process.env[name];
  if (!value) {
    return fallback;
  }

  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) ? parsed : fallback;
}

export const HOST = process.env.MONURA_HOST?.trim() || "0.0.0.0";
export const PORT = readIntegerEnv("MONURA_PORT", 8000);

export const DB_HOST = process.env.MONURA_DB_HOST?.trim() || "localhost";
export const DB_PORT = readIntegerEnv("MONURA_DB_PORT", 5432);
export const DB_NAME = process.env.MONURA_DB_NAME?.trim() || "monura";
export const DB_USER = process.env.MONURA_DB_USER?.trim() || "monura";
export const DB_PASSWORD = process.env.MONURA_DB_PASSWORD ?? "monura";
export const DB_SSLMODE = process.env.MONURA_DB_SSLMODE?.trim().toLowerCase() || "verify-full";
export const DB_CONNECT_TIMEOUT = readIntegerEnv("MONURA_DB_CONNECT_TIMEOUT", 10);
export const DB_DSN = process.env.MONURA_DB_DSN?.trim() || "";

export const UPLOAD_ROOT = process.env.MONURA_UPLOAD_ROOT?.trim() || "data/uploads";
export const MAX_VEHICLE_DOCUMENT_BYTES = readIntegerEnv(
  "MONURA_MAX_VEHICLE_DOCUMENT_BYTES",
  10 * 1024 * 1024
);
export const VEHICLE_OCR_URL = process.env.MONURA_VEHICLE_OCR_URL?.trim() || "";
export const VEHICLE_OCR_TOKEN = process.env.MONURA_VEHICLE_OCR_TOKEN?.trim() || "";
export const VEHICLE_OCR_TIMEOUT_MS = readIntegerEnv("MONURA_VEHICLE_OCR_TIMEOUT_MS", 20_000);

export const KEYCLOAK_URL =
  process.env.MONURA_KEYCLOAK_URL?.trim().replace(/\/+$/, "") || "https://keycloak.snadro.ddns.net";
export const KEYCLOAK_INTERNAL_URL =
  process.env.MONURA_KEYCLOAK_INTERNAL_URL?.trim().replace(/\/+$/, "") || KEYCLOAK_URL;
export const KEYCLOAK_REALM = process.env.MONURA_KEYCLOAK_REALM?.trim() || "monura";
export const KEYCLOAK_CLIENT_ID = process.env.MONURA_KEYCLOAK_CLIENT_ID?.trim() || "monura-web";
export const KEYCLOAK_REDIRECT_URI =
  process.env.MONURA_KEYCLOAK_REDIRECT_URI?.trim() || "https://monura.snadro.ddns.net/auth/callback";

function isHttpsUrl(value: string): boolean {
  try {
    return new URL(value).protocol === "https:";
  } catch {
    return false;
  }
}

export function validateProductionSecurityConfig(
  nodeEnv = process.env.NODE_ENV,
  keycloakUrl = KEYCLOAK_URL,
  redirectUri = KEYCLOAK_REDIRECT_URI
): void {
  if (nodeEnv !== "production") {
    return;
  }

  if (!isHttpsUrl(keycloakUrl)) {
    throw new Error("Production MONURA_KEYCLOAK_URL must be a valid HTTPS URL.");
  }
  if (!isHttpsUrl(redirectUri)) {
    throw new Error("Production MONURA_KEYCLOAK_REDIRECT_URI must be a valid HTTPS URL.");
  }
}

export function shouldUseSecureCookies(
  nodeEnv = process.env.NODE_ENV,
  redirectUri = KEYCLOAK_REDIRECT_URI
): boolean {
  return nodeEnv === "production" || isHttpsUrl(redirectUri);
}

export const EXPIRY_WARNING_DAYS = 7;
export const MAX_NOTE_LENGTH = 400;
export const MAX_ZONE_NAME_LENGTH = 60;
export const MAX_ZONE_FLOOR_LENGTH = 40;
export const MAX_ZONE_ROOM_LENGTH = 60;
export const MAX_ZONE_DETAILS_LENGTH = 160;
export const MAX_SHOPPING_LIST_NAME_LENGTH = 80;
export const MAX_SHOPPING_LIST_NOTE_LENGTH = 240;
export const MAX_SHOPPING_ENTRY_AMOUNT_LENGTH = 40;
export const MAX_SHOPPING_ENTRY_UNIT_LENGTH = 30;
export const MAX_SHOPPING_ENTRY_DETAILS_LENGTH = 120;
export const SESSION_COOKIE_NAME = "monura_session";
export const AUTH_STATE_TTL_SECONDS = 600;
export const SESSION_REFRESH_SKEW_SECONDS = 30;
export const COOKIE_SECURE = shouldUseSecureCookies();

export const ALLOWED_CATEGORIES = new Set([
  "Produce",
  "Dairy",
  "Protein",
  "Pantry",
  "Frozen",
  "Prepared",
  "Beverage",
  "Snacks",
  "General"
]);
