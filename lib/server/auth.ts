import { cookies } from "next/headers";
import { NextResponse, type NextRequest } from "next/server";
import { createHash, randomBytes } from "node:crypto";

import {
  AUTH_STATE_TTL_SECONDS,
  COOKIE_SECURE,
  KEYCLOAK_CLIENT_ID,
  KEYCLOAK_INTERNAL_URL,
  KEYCLOAK_REALM,
  KEYCLOAK_REDIRECT_URI,
  KEYCLOAK_URL,
  SESSION_COOKIE_NAME,
  SESSION_REFRESH_SKEW_SECONDS
} from "@/lib/server/config";
import { AuthenticationError } from "@/lib/server/errors";
import type { AuthConfigPayload, UserProfile } from "@/lib/types";

type TokenPayload = {
  access_token?: string;
  refresh_token?: string;
  id_token?: string;
  expires_in?: number;
  refresh_expires_in?: number;
};

type PendingAuthState = {
  codeVerifier: string;
  nextPath: string;
  createdAt: number;
};

type ActiveSession = {
  user: UserProfile;
  accessToken: string;
  refreshToken: string;
  idToken: string;
  accessExpiresAt: number;
  refreshExpiresAt: number;
};

type AuthStateStore = {
  pendingAuths: Map<string, PendingAuthState>;
  activeSessions: Map<string, ActiveSession>;
};

const developmentGlobal = globalThis as typeof globalThis & {
  monuraDevelopmentAuthState?: AuthStateStore;
};
const authState: AuthStateStore =
  (process.env.NODE_ENV === "development" && developmentGlobal.monuraDevelopmentAuthState) || {
    pendingAuths: new Map<string, PendingAuthState>(),
    activeSessions: new Map<string, ActiveSession>()
  };

// Next development recompiles routes independently; keep their login state in the same process.
if (process.env.NODE_ENV === "development") {
  developmentGlobal.monuraDevelopmentAuthState = authState;
}

const { pendingAuths, activeSessions } = authState;

export function currentUnixTimestamp(): number {
  return Math.floor(Date.now() / 1000);
}

export function buildRealmUrl(options: { internal?: boolean } = {}): string {
  const baseUrl = options.internal ? KEYCLOAK_INTERNAL_URL : KEYCLOAK_URL;
  return `${baseUrl}/realms/${KEYCLOAK_REALM}`;
}

export function buildAppUrl(path = "/"): string {
  const redirectUrl = new URL(KEYCLOAK_REDIRECT_URI);
  const pathname = path.startsWith("/") ? path : `/${path}`;
  return `${redirectUrl.protocol}//${redirectUrl.host}${pathname}`;
}

export function sanitizeNextPath(value: string | null | undefined): string {
  const nextPath = (value || "/").trim();
  if (!nextPath.startsWith("/") || nextPath.startsWith("//")) {
    return "/";
  }
  if (nextPath.startsWith("/auth/")) {
    return "/";
  }
  return nextPath;
}

export function buildCodeVerifier(): string {
  return randomBytes(54).toString("base64url");
}

export function buildCodeChallenge(codeVerifier: string): string {
  return createHash("sha256").update(codeVerifier, "ascii").digest("base64url");
}

export function buildAuthorizationUrl(state: string, codeChallenge: string): string {
  const query = new URLSearchParams({
    client_id: KEYCLOAK_CLIENT_ID,
    redirect_uri: KEYCLOAK_REDIRECT_URI,
    response_type: "code",
    scope: "openid profile email",
    state,
    code_challenge: codeChallenge,
    code_challenge_method: "S256"
  });

  return `${buildRealmUrl()}/protocol/openid-connect/auth?${query.toString()}`;
}

export function buildLogoutUrl(idTokenHint?: string | null): string {
  const query = new URLSearchParams({
    client_id: KEYCLOAK_CLIENT_ID,
    post_logout_redirect_uri: buildAppUrl("/login")
  });

  if (idTokenHint) {
    query.set("id_token_hint", idTokenHint);
  }

  return `${buildRealmUrl()}/protocol/openid-connect/logout?${query.toString()}`;
}

async function readJsonResponse(response: Response): Promise<Record<string, unknown>> {
  const payload = await response.json().catch(() => {
    throw new AuthenticationError("Authentication provider returned an invalid response.");
  });

  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    throw new AuthenticationError("Authentication provider returned an unexpected payload.");
  }

  return payload as Record<string, unknown>;
}

async function readErrorDetail(response: Response): Promise<string> {
  const payload = await response.json().catch(() => null);
  if (payload && typeof payload === "object" && !Array.isArray(payload)) {
    const detail = payload.error_description || payload.error;
    if (typeof detail === "string" && detail.trim()) {
      return detail.trim();
    }
  }

  return "Authentication provider request failed.";
}

async function postFormJson(url: string, payload: Record<string, string>): Promise<Record<string, unknown>> {
  const response = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Accept: "application/json"
    },
    body: new URLSearchParams(payload).toString(),
    cache: "no-store"
  }).catch(() => {
    throw new AuthenticationError("Could not reach the authentication provider.");
  });

  if (!response.ok) {
    throw new AuthenticationError(await readErrorDetail(response));
  }

  return readJsonResponse(response);
}

export async function exchangeAuthorizationCode(
  code: string,
  codeVerifier: string
): Promise<Record<string, unknown>> {
  return postFormJson(`${buildRealmUrl({ internal: true })}/protocol/openid-connect/token`, {
    grant_type: "authorization_code",
    client_id: KEYCLOAK_CLIENT_ID,
    code,
    redirect_uri: KEYCLOAK_REDIRECT_URI,
    code_verifier: codeVerifier
  });
}

export async function refreshTokens(refreshToken: string): Promise<Record<string, unknown>> {
  return postFormJson(`${buildRealmUrl({ internal: true })}/protocol/openid-connect/token`, {
    grant_type: "refresh_token",
    client_id: KEYCLOAK_CLIENT_ID,
    refresh_token: refreshToken
  });
}

export function decodeJwtClaims(token: string): Record<string, unknown> {
  const parts = token.split(".");
  if (parts.length < 2) {
    throw new AuthenticationError("Authentication token payload is invalid.");
  }

  try {
    const payload = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf-8"));
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
      throw new Error("Invalid payload");
    }
    return payload as Record<string, unknown>;
  } catch {
    throw new AuthenticationError("Authentication token payload is invalid.");
  }
}

export function buildUserProfile(tokenPayload: Record<string, unknown>): UserProfile {
  const tokenValue = String(tokenPayload.id_token || tokenPayload.access_token || "").trim();
  if (!tokenValue) {
    throw new AuthenticationError("Authentication token payload is missing.");
  }

  const payload = decodeJwtClaims(tokenValue);
  const preferredUsername = String(
    payload.preferred_username || payload.email || payload.sub || "user"
  ).trim();
  const fullName = String(payload.name || "").trim();
  const displayName =
    fullName ||
    [String(payload.given_name || "").trim(), String(payload.family_name || "").trim()]
      .filter(Boolean)
      .join(" ") ||
    preferredUsername;

  return {
    username: preferredUsername,
    displayName,
    email: String(payload.email || "").trim()
  };
}

function cleanupAuthState(): void {
  const now = currentUnixTimestamp();

  for (const [state, details] of pendingAuths.entries()) {
    if (details.createdAt + AUTH_STATE_TTL_SECONDS < now) {
      pendingAuths.delete(state);
    }
  }

  for (const [sessionId, session] of activeSessions.entries()) {
    if (session.refreshExpiresAt <= now) {
      activeSessions.delete(sessionId);
    }
  }
}

export function storePendingAuth(state: string, codeVerifier: string, nextPath: string): void {
  cleanupAuthState();
  pendingAuths.set(state, {
    codeVerifier,
    nextPath: sanitizeNextPath(nextPath),
    createdAt: currentUnixTimestamp()
  });
}

export function popPendingAuth(state: string): PendingAuthState | null {
  cleanupAuthState();
  const pendingAuth = pendingAuths.get(state) || null;
  if (pendingAuth) {
    pendingAuths.delete(state);
  }
  return pendingAuth;
}

export function createSession(tokenPayload: TokenPayload, user: UserProfile): string {
  const sessionId = randomBytes(24).toString("base64url");
  const now = currentUnixTimestamp();

  activeSessions.set(sessionId, {
    user,
    accessToken: String(tokenPayload.access_token || ""),
    refreshToken: String(tokenPayload.refresh_token || ""),
    idToken: String(tokenPayload.id_token || ""),
    accessExpiresAt: now + Math.max(Number(tokenPayload.expires_in || 0), 1),
    refreshExpiresAt: now + Math.max(Number(tokenPayload.refresh_expires_in || 0), 1)
  });

  return sessionId;
}

function updateSession(
  sessionId: string,
  tokenPayload: TokenPayload,
  existingSession: ActiveSession
): ActiveSession {
  const now = currentUnixTimestamp();
  const refreshedSession: ActiveSession = {
    ...existingSession,
    accessToken: String(tokenPayload.access_token || existingSession.accessToken || ""),
    refreshToken: String(tokenPayload.refresh_token || existingSession.refreshToken || ""),
    idToken: String(tokenPayload.id_token || existingSession.idToken || ""),
    accessExpiresAt: now + Math.max(Number(tokenPayload.expires_in || 0), 1),
    refreshExpiresAt: now + Math.max(Number(tokenPayload.refresh_expires_in || 0), 1)
  };

  activeSessions.set(sessionId, refreshedSession);
  return refreshedSession;
}

export function removeSession(sessionId: string | null | undefined): void {
  if (!sessionId) {
    return;
  }
  activeSessions.delete(sessionId);
}

export async function getActiveSession(
  sessionId: string | null | undefined
): Promise<{ sessionId: string | null; session: ActiveSession | null }> {
  cleanupAuthState();

  if (!sessionId) {
    return { sessionId: null, session: null };
  }

  const session = activeSessions.get(sessionId) || null;
  if (!session) {
    return { sessionId, session: null };
  }

  const now = currentUnixTimestamp();
  if (session.accessExpiresAt > now + SESSION_REFRESH_SKEW_SECONDS) {
    return { sessionId, session };
  }

  if (!session.refreshToken || session.refreshExpiresAt <= now) {
    removeSession(sessionId);
    return { sessionId, session: null };
  }

  try {
    const refreshedTokens = (await refreshTokens(session.refreshToken)) as TokenPayload;
    return {
      sessionId,
      session: updateSession(sessionId, refreshedTokens, session)
    };
  } catch {
    removeSession(sessionId);
    return { sessionId, session: null };
  }
}

function applySessionCookie(response: NextResponse, sessionId: string): void {
  response.cookies.set({
    name: SESSION_COOKIE_NAME,
    value: sessionId,
    httpOnly: true,
    sameSite: "lax",
    secure: COOKIE_SECURE,
    path: "/"
  });
}

function clearSessionCookie(response: NextResponse): void {
  response.cookies.set({
    name: SESSION_COOKIE_NAME,
    value: "",
    httpOnly: true,
    sameSite: "lax",
    secure: COOKIE_SECURE,
    path: "/",
    expires: new Date(0),
    maxAge: 0
  });
}

export function buildAuthConfig(
  session?: Pick<ActiveSession, "user"> | null
): AuthConfigPayload {
  const enabled = Boolean(
    KEYCLOAK_URL && KEYCLOAK_REALM && KEYCLOAK_CLIENT_ID && KEYCLOAK_REDIRECT_URI
  );

  return {
    enabled,
    authenticated: Boolean(session),
    keycloakUrl: KEYCLOAK_URL,
    realm: KEYCLOAK_REALM,
    clientId: KEYCLOAK_CLIENT_ID,
    redirectUri: KEYCLOAK_REDIRECT_URI,
    realmUrl: enabled ? buildRealmUrl() : "",
    loginUrl: "/auth/login",
    logoutUrl: "/auth/logout",
    appUrl: "/",
    user: session?.user || null
  };
}

export async function getRequestSession(request: NextRequest): Promise<{
  sessionId: string | null;
  session: ActiveSession | null;
}> {
  return getActiveSession(request.cookies.get(SESSION_COOKIE_NAME)?.value);
}

export async function getServerSession(): Promise<{
  sessionId: string | null;
  session: ActiveSession | null;
}> {
  const cookieStore = await cookies();
  return getActiveSession(cookieStore.get(SESSION_COOKIE_NAME)?.value);
}

export async function requireApiSession(request: NextRequest): Promise<
  | { sessionId: string; session: ActiveSession }
  | { response: NextResponse }
> {
  const { sessionId, session } = await getRequestSession(request);
  if (sessionId && !session) {
    const response = NextResponse.json(
      { error: "Authentication required.", loginUrl: "/login" },
      { status: 401 }
    );
    clearSessionCookie(response);
    return { response };
  }

  if (!sessionId || !session) {
    return {
      response: NextResponse.json(
        { error: "Authentication required.", loginUrl: "/login" },
        { status: 401 }
      )
    };
  }

  return {
    sessionId,
    session
  };
}

export async function handleLogin(request: NextRequest): Promise<NextResponse> {
  const nextPath = sanitizeNextPath(request.nextUrl.searchParams.get("next"));
  const { session } = await getRequestSession(request);
  if (session) {
    return NextResponse.redirect(buildAppUrl(nextPath));
  }

  const state = randomBytes(18).toString("base64url");
  const codeVerifier = buildCodeVerifier();
  const codeChallenge = buildCodeChallenge(codeVerifier);
  storePendingAuth(state, codeVerifier, nextPath);

  return NextResponse.redirect(buildAuthorizationUrl(state, codeChallenge));
}

function buildLoginRedirect(params: Record<string, string>): NextResponse {
  const url = new URL(buildAppUrl("/login"));
  for (const [key, value] of Object.entries(params)) {
    url.searchParams.set(key, value);
  }
  return NextResponse.redirect(url);
}

export async function handleCallback(request: NextRequest): Promise<NextResponse> {
  const error = request.nextUrl.searchParams.get("error")?.trim();
  if (error) {
    return buildLoginRedirect({ error: error.replace(/\s+/g, "_") });
  }

  const code = request.nextUrl.searchParams.get("code")?.trim();
  const state = request.nextUrl.searchParams.get("state")?.trim();
  if (!code || !state) {
    return buildLoginRedirect({ error: "missing_callback_parameters" });
  }

  const pendingAuth = popPendingAuth(state);
  if (!pendingAuth) {
    return buildLoginRedirect({ error: "invalid_or_expired_login_state" });
  }

  try {
    const tokenPayload = (await exchangeAuthorizationCode(
      code,
      pendingAuth.codeVerifier
    )) as TokenPayload;
    const userProfile = buildUserProfile(tokenPayload);
    const sessionId = createSession(tokenPayload, userProfile);
    const response = NextResponse.redirect(buildAppUrl(pendingAuth.nextPath));
    applySessionCookie(response, sessionId);
    return response;
  } catch (error) {
    const message =
      error instanceof AuthenticationError
        ? error.message.replace(/\s+/g, "_")
        : "authentication_failed";
    return buildLoginRedirect({ error: message });
  }
}

export async function handleLogout(request: NextRequest): Promise<NextResponse> {
  const sessionId = request.cookies.get(SESSION_COOKIE_NAME)?.value;
  const { session } = await getActiveSession(sessionId);
  removeSession(sessionId);

  const logoutLocation = session ? buildLogoutUrl(session.idToken) : buildAppUrl("/login?logout=1");
  const response =
    typeof logoutLocation === "string"
      ? NextResponse.redirect(logoutLocation)
      : NextResponse.redirect(logoutLocation);
  clearSessionCookie(response);
  return response;
}

export function attachSessionCookie(response: NextResponse, sessionId: string): NextResponse {
  applySessionCookie(response, sessionId);
  return response;
}

export function attachExpiredSessionCookie(response: NextResponse): NextResponse {
  clearSessionCookie(response);
  return response;
}
