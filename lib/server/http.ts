import { NextResponse, type NextRequest } from "next/server";

import {
  AuthenticationError,
  AdministrationConflictError,
  DirectoryUnavailableError,
  UserProvisioningError,
  AuthorizationError,
  HouseholdContextError,
  HouseholdUnavailableError,
  ModuleUnavailableError,
  PlanningConflictError,
  PantrySnapshotUnavailableError,
  ValidationError
} from "@/lib/server/errors";

export async function readJsonBody(request: NextRequest): Promise<Record<string, unknown>> {
  const rawBody = await request.text();
  if (!rawBody.trim()) {
    return {};
  }

  let payload: unknown;
  try {
    payload = JSON.parse(rawBody);
  } catch {
    throw new ValidationError("Request body must be valid JSON.");
  }

  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    throw new ValidationError("Request body must be a JSON object.");
  }

  return payload as Record<string, unknown>;
}

export function parsePositiveInteger(rawValue: string, label: string): number {
  const parsed = Number.parseInt(rawValue, 10);
  if (!Number.isInteger(parsed)) {
    throw new ValidationError(`${label} must be an integer.`);
  }
  if (parsed <= 0) {
    throw new ValidationError(`${label} must be positive.`);
  }
  return parsed;
}

export function parseNumber(value: unknown, fieldName: string): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) {
    throw new ValidationError(`${fieldName} must be a number.`);
  }
  return parsed;
}

export function handleRouteError(error: unknown): NextResponse {
  const response = routeErrorResponse(error);
  // Household/session-specific failures must not be reused by shared caches.
  response.headers.set("Cache-Control", "private, no-store");
  response.headers.set("Vary", "Cookie");
  return response;
}

function routeErrorResponse(error: unknown): NextResponse {
  if (error instanceof PantrySnapshotUnavailableError) return NextResponse.json({ error: error.message }, { status: 503 });
  if (error instanceof UserProvisioningError) {
    return NextResponse.json({ error: error.message }, { status: error.status });
  }
  if (error instanceof AuthorizationError) {
    return NextResponse.json({ error: "Forbidden." }, { status: 403 });
  }
  if (error instanceof ModuleUnavailableError || error instanceof HouseholdUnavailableError) {
    return NextResponse.json({ error: "Not found." }, { status: 404 });
  }
  if (error instanceof DirectoryUnavailableError) {
    return NextResponse.json({ error: error.message }, { status: 503 });
  }
  if (error instanceof PlanningConflictError) {
    return NextResponse.json({ error: error.message, code: "planning_conflict" }, { status: 409 });
  }
  if (error instanceof HouseholdContextError || error instanceof AdministrationConflictError) {
    return NextResponse.json({ error: error.message }, { status: 409 });
  }
  if (error instanceof ValidationError) {
    return NextResponse.json({ error: error.message }, { status: 400 });
  }
  if (error instanceof AuthenticationError) {
    return NextResponse.json({ error: error.message }, { status: 401 });
  }

  console.error("Unhandled route error:", error);
  return NextResponse.json({ error: "Internal server error." }, { status: 500 });
}
