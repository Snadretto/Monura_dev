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

async function requestResponse(
  url: string,
  options: RequestInit = {}
): Promise<Response> {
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

  if (!response.ok) {
    const parsed = await readJsonResponse(response);
    const message =
      serverErrorMessage(parsed.payload) ||
      (parsed.malformed ? "The server returned an invalid JSON error response." : null) ||
      response.statusText ||
      `Request failed with HTTP status ${response.status}.`;
    throw new ApiRequestError(response.status, message, parsed.payload);
  }

  return response;
}

export async function requestJson<T>(url: string, options: RequestInit = {}): Promise<T> {
  const response = await requestResponse(url, options);
  const parsed = await readJsonResponse(response);

  if (parsed.malformed) {
    throw new ApiRequestError(
      response.status,
      "The server returned an invalid JSON response."
    );
  }

  return parsed.payload as T;
}

export type ModuleApiClient = typeof requestJson & {
  download?: (url: string, options?: RequestInit) => Promise<Blob>;
};

// Bind at page/module mount, not in a global mutable "current household" variable.
// A new household requires a new client and discarded drafts (integration #62).
export function createHouseholdApiClient(
  context: Readonly<{ contextRevision: string; csrfToken: string }>,
  lifetime?: {
    signal: AbortSignal;
    onContextError?: (error: ApiRequestError) => void;
    onMutationChange?: (delta: number) => void;
  }
) {
  const { contextRevision, csrfToken } = context;
  function boundOptions(url: string, options: RequestInit): RequestInit {
    if (!url.startsWith("/api/") || /[\\\u0000-\u0020]/.test(url)) throw new Error("A local API URL is required.");
    const headers = new Headers(options.headers);
    headers.set("X-Monura-Context", contextRevision);
    if (!["GET", "HEAD"].includes((options.method || "GET").toUpperCase())) headers.set("X-Monura-CSRF", csrfToken);
    return { ...options, headers, credentials: "same-origin", redirect: "error" };
  }
  async function run<T>(options: RequestInit, read: (options: RequestInit) => Promise<T>): Promise<T> {
    const controller = new AbortController();
    const signals = [lifetime?.signal, options.signal].filter((signal): signal is AbortSignal => Boolean(signal));
    const abort = () => controller.abort();
    for (const signal of signals) {
      signal.addEventListener("abort", abort, { once: true });
      if (signal.aborted) controller.abort();
    }
    const mutation = !["GET", "HEAD"].includes((options.method || "GET").toUpperCase());
    let started = false;
    try {
      controller.signal.throwIfAborted();
      const bound = { ...options, signal: controller.signal };
      if (mutation) { started = true; lifetime?.onMutationChange?.(1); }
      const result = await read(bound);
      // Some adapters ignore cancellation. Never expose a late old-context result.
      controller.signal.throwIfAborted();
      return result;
    } catch (error) {
      if (!controller.signal.aborted && error instanceof ApiRequestError && [403, 404, 409].includes(error.status)) {
        const payload = error.payload;
        const planningConflict = error.status === 409 && payload !== null && typeof payload === "object" &&
          !Array.isArray(payload) && (payload as Record<string, unknown>).code === "planning_conflict";
        // A record revision/validation conflict is recoverable within the editor.
        // Untagged/context conflicts and all access failures still dispose it.
        if (!planningConflict) lifetime?.onContextError?.(error);
      }
      throw error;
    } finally {
      if (started) lifetime?.onMutationChange?.(-1);
      for (const signal of signals) signal.removeEventListener("abort", abort);
    }
  }
  return Object.assign(
    <T>(url: string, options: RequestInit = {}): Promise<T> => run(boundOptions(url, options), bound => requestJson<T>(url, bound)),
    { download: async (url: string, options: RequestInit = {}): Promise<Blob> =>
      run(boundOptions(url, options), async bound => (await requestResponse(url, bound)).blob()) }
  );
}
