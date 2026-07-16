export class ApiRequestError extends Error {
  readonly status: number;
  readonly payload: unknown;

  constructor(status: number, message: string, payload: unknown = null) {
    super(message);
    this.name = "ApiRequestError";
    this.status = status;
    this.payload = payload;
  }
}

type ParsedResponse = {
  payload: unknown;
  malformed: boolean;
};

async function readJsonResponse(response: Response): Promise<ParsedResponse> {
  const body = await response.text();
  if (!body.trim()) {
    return { payload: null, malformed: false };
  }

  try {
    return { payload: JSON.parse(body), malformed: false };
  } catch {
    return { payload: null, malformed: true };
  }
}

function serverErrorMessage(payload: unknown): string | null {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return null;
  }

  const record = payload as Record<string, unknown>;
  for (const key of ["error", "message"] as const) {
    const value = record[key];
    if (typeof value === "string" && value.trim()) {
      return value.trim();
    }
  }
  return null;
}

function redirectToLogin(): void {
  if (typeof window === "undefined") {
    return;
  }

  const nextPath = `${window.location.pathname || "/"}${window.location.search}${window.location.hash}`;
  window.location.assign(`/login?next=${encodeURIComponent(nextPath)}`);
}

export async function requestJson<T>(
  url: string,
  options: RequestInit = {}
): Promise<T> {
  const headers = new Headers(options.headers);
  if (typeof options.body === "string" && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  const response = await fetch(url, {
    ...options,
    cache: "no-store",
    headers
  });

  if (response.status === 401) {
    redirectToLogin();
  }

  const parsed = await readJsonResponse(response);
  if (!response.ok) {
    const message =
      serverErrorMessage(parsed.payload) ||
      (parsed.malformed ? "The server returned an invalid JSON error response." : null) ||
      response.statusText ||
      `Request failed with HTTP status ${response.status}.`;
    throw new ApiRequestError(response.status, message, parsed.payload);
  }

  if (parsed.malformed) {
    throw new ApiRequestError(
      response.status,
      "The server returned an invalid JSON response."
    );
  }

  return parsed.payload as T;
}
