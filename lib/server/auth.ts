import { cookies } from "next/headers";
import { NextResponse, type NextRequest } from "next/server";
import { createHash, randomBytes, randomUUID } from "node:crypto";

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
import { AuthenticationError, HouseholdContextError, HouseholdUnavailableError } from "@/lib/server/errors";
import { sanitizeNextPath } from "@/lib/auth-navigation";
import { verifyIdentityToken } from "@/lib/server/oidc";
import { getIdentityAccess, registerAuthenticatedIdentity, type IdentityAccess } from "@/lib/server/households/session-access";
import type { SubjectIdentity } from "@/lib/server/households/identity";
import type { HouseholdSessionSnapshot } from "@/lib/server/households/context";
import type { AuthConfigPayload, HouseholdSessionPayload, UserProfile } from "@/lib/types";

export { sanitizeNextPath } from "@/lib/auth-navigation";
export { buildUserProfile } from "@/lib/server/oidc";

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
  nonce: string;
};

type ActiveSession = {
  user: UserProfile;
  accessToken: string;
  refreshToken: string;
  idToken: string;
  accessExpiresAt: number;
  refreshExpiresAt: number;
  identity: SubjectIdentity;
  householdId: string | null;
  revision: string;
  csrfToken: string;
  nonce: string;
};

export type ServerSession = Readonly<ActiveSession & IdentityAccess>;

type AuthStateStore = {
  version: 2;
  pendingAuths: Map<string, PendingAuthState>;
  activeSessions: Map<string, ActiveSession>;
  refreshes: Map<string, Promise<void>>;
};

const developmentGlobal = globalThis as typeof globalThis & {
  monuraDevelopmentAuthState?: AuthStateStore;
};
const authState: AuthStateStore =
  (process.env.NODE_ENV === "development" && developmentGlobal.monuraDevelopmentAuthState?.version === 2 &&
    developmentGlobal.monuraDevelopmentAuthState) || {
    version: 2,
    pendingAuths: new Map<string, PendingAuthState>(),
    activeSessions: new Map<string, ActiveSession>(),
    refreshes: new Map<string, Promise<void>>()
  };

// Next development recompiles routes independently; keep their login state in the same process.
if (process.env.NODE_ENV === "development") {
  developmentGlobal.monuraDevelopmentAuthState = authState;
}

const { pendingAuths, activeSessions, refreshes } = authState;
const LOGIN_STATE_COOKIE = "monura_login_state";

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

export function buildCodeVerifier(): string {
  return randomBytes(54).toString("base64url");
}

export function buildCodeChallenge(codeVerifier: string): string {
  return createHash("sha256").update(codeVerifier, "ascii").digest("base64url");
}

export function buildAuthorizationUrl(state: string, codeChallenge: string, nonce: string): string {
  const query = new URLSearchParams({
    client_id: KEYCLOAK_CLIENT_ID,
    redirect_uri: KEYCLOAK_REDIRECT_URI,
    response_type: "code",
    scope: "openid profile email",
    state,
    nonce,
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
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(10000)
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

function cleanupAuthState(): void {
  const now = currentUnixTimestamp();

  for (const [state, details] of pendingAuths.entries()) {
    if (details.createdAt + AUTH_STATE_TTL_SECONDS <= now) {
      pendingAuths.delete(state);
    }
  }

  for (const [sessionId, session] of activeSessions.entries()) {
    if (session.refreshExpiresAt <= now) {
      activeSessions.delete(sessionId);
    }
  }
}

export function storePendingAuth(state: string, codeVerifier: string, nextPath: string, nonce = randomBytes(24).toString("base64url")): void {
  cleanupAuthState();
  pendingAuths.set(state, {
    codeVerifier,
    nextPath: sanitizeNextPath(nextPath),
    createdAt: currentUnixTimestamp(), nonce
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

function tokenLifetime(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
    throw new AuthenticationError("Authentication token lifetime is invalid.");
  }
  return value;
}

// Server-only boundary: caller must have verified this identity (never browser JSON).
export async function createSession(
  tokenPayload: TokenPayload, user: UserProfile, identity: SubjectIdentity, nonce: string
): Promise<string> {
  const lifetime = tokenLifetime(tokenPayload.expires_in);
  if (typeof tokenPayload.access_token !== "string" || !tokenPayload.access_token || !nonce) {
    throw new AuthenticationError("Authentication token payload is missing.");
  }
  const refreshLifetime = tokenPayload.refresh_token && tokenPayload.refresh_expires_in
    ? tokenLifetime(tokenPayload.refresh_expires_in) : lifetime;
  const access = await registerAuthenticatedIdentity(identity);
  const sessionId = randomBytes(24).toString("base64url");
  const now = currentUnixTimestamp();

  activeSessions.set(sessionId, {
    user: Object.freeze({ ...user }), identity: Object.freeze({ ...identity }), nonce,
    householdId: access.households.length === 1 ? access.households[0].id : null,
    revision: randomUUID(), csrfToken: randomBytes(32).toString("base64url"),
    accessToken: String(tokenPayload.access_token || ""),
    refreshToken: String(tokenPayload.refresh_token || ""),
    idToken: String(tokenPayload.id_token || ""),
    accessExpiresAt: now + lifetime,
    refreshExpiresAt: now + refreshLifetime
  });

  return sessionId;
}

async function refreshSession(sessionId: string, original: ActiveSession): Promise<void> {
  try {
    const tokens = (await refreshTokens(original.refreshToken)) as TokenPayload;
    const lifetime = tokenLifetime(tokens.expires_in);
    if (typeof tokens.access_token !== "string" || !tokens.access_token) throw new AuthenticationError("Authentication required.");
    const verified = tokens.id_token === undefined ? null :
      await verifyIdentityToken(tokens.id_token, tokens.access_token, original.nonce, original.identity);
    const current = activeSessions.get(sessionId);
    // Logout/expiry during refresh must never resurrect the old session.
    if (!current || current.refreshExpiresAt <= currentUnixTimestamp()) return;
    const now = currentUnixTimestamp();
    activeSessions.set(sessionId, {
      ...current, // Preserve a concurrent selection and its revision, never the old snapshot.
      user: verified ? Object.freeze({ ...verified.user }) : current.user,
      accessToken: tokens.access_token,
      refreshToken: typeof tokens.refresh_token === "string" ? tokens.refresh_token : current.refreshToken,
      idToken: typeof tokens.id_token === "string" ? tokens.id_token : current.idToken,
      accessExpiresAt: now + lifetime,
      refreshExpiresAt: tokens.refresh_expires_in === undefined ? current.refreshExpiresAt :
        now + tokenLifetime(tokens.refresh_expires_in)
    });
  } catch {
    removeSession(sessionId);
  }
}

export function removeSession(sessionId: string | null | undefined): void {
  if (!sessionId) {
    return;
  }
  activeSessions.delete(sessionId);
}

export async function getActiveSession(
  sessionId: string | null | undefined
): Promise<{ sessionId: string | null; session: ServerSession | null }> {
  cleanupAuthState();

  if (!sessionId) {
    return { sessionId: null, session: null };
  }

  let session = activeSessions.get(sessionId) || null;
  if (!session) {
    return { sessionId, session: null };
  }

  const now = currentUnixTimestamp();
  if (session.accessExpiresAt <= now + SESSION_REFRESH_SKEW_SECONDS) {
    if (!session.refreshToken || session.refreshExpiresAt <= now) {
      if (session.accessExpiresAt <= now) removeSession(sessionId);
    } else {
      let refresh = refreshes.get(sessionId);
      if (!refresh) {
        refresh = refreshSession(sessionId, session);
        refreshes.set(sessionId, refresh);
        void refresh.finally(() => { if (refreshes.get(sessionId) === refresh) refreshes.delete(sessionId); });
      }
      await refresh;
    }
  }
  session = activeSessions.get(sessionId) || null;
  if (!session) return { sessionId, session: null };
  const access = await getIdentityAccess(session.identity);
  if (!access) { removeSession(sessionId); return { sessionId, session: null }; }
  // Re-read after I/O: a switch or logout must not be overwritten by stale state.
  session = activeSessions.get(sessionId) || null;
  if (!session || session.refreshExpiresAt <= currentUnixTimestamp() || session.accessExpiresAt <= currentUnixTimestamp()) {
    removeSession(sessionId);
    return { sessionId, session: null };
  }
  if (session.householdId && !access.households.some(household => household.id === session!.householdId)) {
    session = { ...session, householdId: null, revision: randomUUID() };
    activeSessions.set(sessionId, session);
  }
  return { sessionId, session: Object.freeze({ ...session, ...access }) };
}

export function sessionPayload(session: ServerSession): HouseholdSessionPayload {
  return {
    authenticated: true, user: session.user, logoutUrl: "/auth/logout",
    households: session.households,
    activeHousehold: session.households.find(household => household.id === session.householdId) ?? null,
    contextRevision: session.revision, csrfToken: session.csrfToken, isInstanceAdmin: session.isInstanceAdmin
  };
}

// Synchronous admission point: capture once, before any domain I/O. A later
// switch cannot retarget this snapshot. Old requests submitted afterwards fail.
export function captureHouseholdSession(sessionId: string, expectedRevision: unknown): HouseholdSessionSnapshot {
  const session = activeSessions.get(sessionId);
  if (!session || session.refreshExpiresAt <= currentUnixTimestamp() || session.accessExpiresAt <= currentUnixTimestamp()) {
    throw new AuthenticationError("Authentication required.");
  }
  if (!session.householdId || typeof expectedRevision !== "string" || session.revision !== expectedRevision) {
    throw new HouseholdContextError();
  }
  return Object.freeze({ identity: session.identity, householdId: session.householdId, revision: session.revision });
}

export async function selectSessionHousehold(sessionId: string, householdId: unknown, expectedRevision: unknown) {
  const { session } = await getActiveSession(sessionId);
  if (!session) throw new AuthenticationError("Authentication required.");
  const current = activeSessions.get(sessionId);
  if (!current) throw new AuthenticationError("Authentication required.");
  if (typeof expectedRevision !== "string" || current.revision !== expectedRevision) throw new HouseholdContextError();
  if (typeof householdId !== "string" || !session.households.some(household => household.id === householdId)) {
    throw new HouseholdUnavailableError();
  }
  // No await between compare and replacement; concurrent selections are CAS,
  // not last-writer-wins. A revoked grant is rechecked before any domain work.
  if (current.householdId !== householdId) {
    activeSessions.set(sessionId, { ...current, householdId, revision: randomUUID() });
  }
  const selected = await getActiveSession(sessionId);
  if (!selected.session) throw new AuthenticationError("Authentication required.");
  return sessionPayload(selected.session);
}

export function householdDestination(session: Pick<ServerSession, "householdId">, nextPath: string): string {
  const next = sanitizeNextPath(nextPath);
  return session.householdId ? next : `/households?next=${encodeURIComponent(next)}`;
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
  session: ServerSession | null;
}> {
  return getActiveSession(request.cookies.get(SESSION_COOKIE_NAME)?.value);
}

export async function getServerSession(): Promise<{
  sessionId: string | null;
  session: ServerSession | null;
}> {
  const cookieStore = await cookies();
  return getActiveSession(cookieStore.get(SESSION_COOKIE_NAME)?.value);
}

export async function requireApiSession(request: NextRequest): Promise<
  | { sessionId: string; session: ServerSession }
  | { response: NextResponse }
> {
  const { sessionId, session } = await getRequestSession(request);
  if (sessionId && !session) {
    const response = NextResponse.json(
      { error: "Authentication required.", loginUrl: "/login" },
      { status: 401, headers: { "Cache-Control": "private, no-store", Vary: "Cookie" } }
    );
    clearSessionCookie(response);
    return { response };
  }

  if (!sessionId || !session) {
    return {
      response: NextResponse.json(
        { error: "Authentication required.", loginUrl: "/login" },
        { status: 401, headers: { "Cache-Control": "private, no-store", Vary: "Cookie" } }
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
    return NextResponse.redirect(buildAppUrl(householdDestination(session, nextPath)));
  }

  const state = randomBytes(18).toString("base64url");
  const codeVerifier = buildCodeVerifier();
  const codeChallenge = buildCodeChallenge(codeVerifier);
  const nonce = randomBytes(24).toString("base64url");
  storePendingAuth(state, codeVerifier, nextPath, nonce);

  const response = NextResponse.redirect(buildAuthorizationUrl(state, codeChallenge, nonce));
  response.cookies.set({ name: LOGIN_STATE_COOKIE, value: state, httpOnly: true,
    sameSite: "lax", secure: COOKIE_SECURE, path: "/auth", maxAge: AUTH_STATE_TTL_SECONDS });
  return response;
}

function buildLoginRedirect(params: Record<string, string>): NextResponse {
  const url = new URL(buildAppUrl("/login"));
  for (const [key, value] of Object.entries(params)) {
    url.searchParams.set(key, value);
  }
  return clearLoginStateCookie(NextResponse.redirect(url));
}

function clearLoginStateCookie(response: NextResponse): NextResponse {
  response.cookies.set({ name: LOGIN_STATE_COOKIE, value: "", httpOnly: true, sameSite: "lax",
    secure: COOKIE_SECURE, path: "/auth", expires: new Date(0), maxAge: 0 });
  return response;
}

export async function handleCallback(request: NextRequest): Promise<NextResponse> {
  const code = request.nextUrl.searchParams.get("code")?.trim();
  const state = request.nextUrl.searchParams.get("state")?.trim();
  if (!state || request.cookies.get(LOGIN_STATE_COOKIE)?.value !== state) {
    return buildLoginRedirect({ error: "invalid_or_expired_login_state" });
  }

  const pendingAuth = popPendingAuth(state);
  if (!pendingAuth) {
    return buildLoginRedirect({ error: "invalid_or_expired_login_state" });
  }
  if (!code || request.nextUrl.searchParams.has("error")) {
    return buildLoginRedirect({ error: "authentication_failed" });
  }

  let createdSessionId: string | undefined;
  try {
    const tokenPayload = (await exchangeAuthorizationCode(
      code,
      pendingAuth.codeVerifier
    )) as TokenPayload;
    const verified = await verifyIdentityToken(tokenPayload.id_token, tokenPayload.access_token || "", pendingAuth.nonce);
    const sessionId = await createSession(tokenPayload, verified.user, verified.identity, pendingAuth.nonce);
    createdSessionId = sessionId;
    const { session } = await getActiveSession(sessionId);
    if (!session) throw new AuthenticationError("Authentication required.");
    removeSession(request.cookies.get(SESSION_COOKIE_NAME)?.value);
    const response = clearLoginStateCookie(NextResponse.redirect(buildAppUrl(householdDestination(session, pendingAuth.nextPath))));
    applySessionCookie(response, sessionId);
    return response;
  } catch {
    removeSession(createdSessionId);
    return buildLoginRedirect({ error: "authentication_failed" });
  }
}

export async function handleLogout(request: NextRequest): Promise<NextResponse> {
  const sessionId = request.cookies.get(SESSION_COOKIE_NAME)?.value;
  // Invalidate synchronously. Do not wait for provider refresh or database I/O.
  const session = sessionId ? activeSessions.get(sessionId) : null;
  removeSession(sessionId);

  const logoutLocation = session ? buildLogoutUrl(session.idToken) : buildAppUrl("/login?logout=1");
  const response = NextResponse.redirect(logoutLocation);
  clearSessionCookie(response);
  clearLoginStateCookie(response);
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
