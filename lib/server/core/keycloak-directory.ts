import type { DirectorySearch, DirectoryUser } from "@/lib/administration-types";
import { KEYCLOAK_INTERNAL_URL, KEYCLOAK_REALM } from "@/lib/server/config";
import { DirectoryUnavailableError, ValidationError } from "@/lib/server/errors";

// Server-only read credentials, separate from the public OIDC browser client.
// No fallback to a realm administrator's username/password or the user's token.
export function directoryConfigured(): boolean {
  return Boolean(process.env.MONURA_KEYCLOAK_DIRECTORY_CLIENT_ID?.trim() && process.env.MONURA_KEYCLOAK_DIRECTORY_CLIENT_SECRET);
}

export function directorySubject(value: unknown): string {
  if (typeof value !== "string" || !value || value.length > 255 ||
      /[\u0000-\u0020\u007f/\\]/.test(value) || value === "." || value === "..") {
    throw new ValidationError("A valid exact Keycloak user ID is required.");
  }
  return value;
}

async function providerJson(url: string, options: RequestInit, userLookup = false): Promise<unknown> {
  try {
    const response = await fetch(url, { ...options, cache: "no-store", redirect: "error", signal: AbortSignal.timeout(5000) });
    if (userLookup && response.status === 404) throw new ValidationError("The selected Keycloak account no longer exists. Search again.");
    if (!response.ok || !response.body) throw new DirectoryUnavailableError();
    // Bound provider responses; never relay response bodies, tokens or errors to clients/logs.
    const reader = response.body.getReader();
    let size = 0;
    const chunks: Uint8Array[] = [];
    try {
      while (true) {
        const chunk = await reader.read();
        if (chunk.done) break;
        size += chunk.value.length;
        if (size > 1024 * 1024) { await reader.cancel(); throw new DirectoryUnavailableError(); }
        chunks.push(chunk.value);
      }
    } finally { reader.releaseLock(); }
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch (error) {
    if (error instanceof ValidationError) throw error;
    throw new DirectoryUnavailableError();
  }
}

async function directoryGet(suffix: string, userLookup = false): Promise<unknown> {
  if (!directoryConfigured()) throw new DirectoryUnavailableError();
  const realm = encodeURIComponent(KEYCLOAK_REALM);
  const clientId = process.env.MONURA_KEYCLOAK_DIRECTORY_CLIENT_ID!.trim();
  const secret = process.env.MONURA_KEYCLOAK_DIRECTORY_CLIENT_SECRET!;
  const raw = await providerJson(`${KEYCLOAK_INTERNAL_URL}/realms/${realm}/protocol/openid-connect/token`, {
    method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
    body: new URLSearchParams({ grant_type: "client_credentials", client_id: clientId, client_secret: secret }).toString()
  });
  if (!raw || typeof raw !== "object" || !("access_token" in raw) || typeof raw.access_token !== "string" ||
      !raw.access_token || raw.access_token.length > 65536 || /[\r\n]/.test(raw.access_token)) throw new DirectoryUnavailableError();
  return providerJson(`${KEYCLOAK_INTERNAL_URL}/admin/realms/${realm}/users${suffix}`, {
    method: "GET", headers: { Authorization: `Bearer ${raw.access_token}`, Accept: "application/json" }
  }, userLookup);
}

function projectUser(value: unknown): DirectoryUser {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new DirectoryUnavailableError();
  const row = value as Record<string, unknown>;
  let subject: string;
  try { subject = directorySubject(row.id); } catch { throw new DirectoryUnavailableError(); }
  const text = (key: string) => typeof row[key] === "string" ? row[key].slice(0, 320).trim() : "";
  if (typeof row.enabled !== "boolean" || !text("username")) throw new DirectoryUnavailableError();
  return { subject, username: text("username"), displayName: [text("firstName"), text("lastName")].filter(Boolean).join(" "),
    email: text("email"), enabled: row.enabled };
}

// Call only behind current Core admin authorization. Search does not import identities.
export async function searchDirectoryUsers(search: unknown, first = 0): Promise<DirectorySearch> {
  if (typeof search !== "string" || search.trim().length < 2 || search.trim().length > 100 || /[\u0000-\u001f\u007f]/.test(search)) {
    throw new ValidationError("Enter a search term of 2–100 characters.");
  }
  if (!Number.isInteger(first) || first < 0 || first > 999999) throw new ValidationError("Invalid page offset.");
  const query = new URLSearchParams({ search: search.trim(), first: String(first), max: "21", briefRepresentation: "true" });
  const raw = await directoryGet(`?${query}`);
  if (!Array.isArray(raw) || raw.length > 21) throw new DirectoryUnavailableError();
  return { users: raw.slice(0, 20).map(projectUser), next: raw.length > 20 ? first + 20 : null };
}

export async function resolveDirectoryUser(input: unknown): Promise<DirectoryUser> {
  const subject = directorySubject(input);
  const user = projectUser(await directoryGet(`/${encodeURIComponent(subject)}`, true));
  if (user.subject !== subject) throw new DirectoryUnavailableError();
  if (!user.enabled) throw new ValidationError("The selected Keycloak account is disabled. Enable it in Keycloak before assigning it.");
  return user;
}
