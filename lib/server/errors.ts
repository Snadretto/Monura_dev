export class ValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ValidationError";
  }
}

export class PlanningConflictError extends Error {
  constructor(message = "This Planning record changed. Reload it and review your changes before saving again.") {
    super(message);
    this.name = "PlanningConflictError";
  }
}

export class PantrySnapshotUnavailableError extends Error {
  constructor() { super("Pantry stock is temporarily unavailable. Try again; no stock has been assumed."); this.name = "PantrySnapshotUnavailableError"; }
}

export class AuthenticationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AuthenticationError";
  }
}

export class ModuleUnavailableError extends Error {
  constructor() {
    super("Not found.");
    this.name = "ModuleUnavailableError";
  }
}

export class HouseholdUnavailableError extends Error {
  constructor() {
    super("Not found.");
    this.name = "HouseholdUnavailableError";
  }
}

export class HouseholdContextError extends Error {
  constructor() {
    super("Household context is missing or has changed. Reload and select a household.");
    this.name = "HouseholdContextError";
  }
}

export class AuthorizationError extends Error {
  constructor() {
    super("Forbidden.");
    this.name = "AuthorizationError";
  }
}

export class AdministrationConflictError extends Error {
  constructor() {
    super("This household changed. Reload its administration details and review your changes before saving again.");
    this.name = "AdministrationConflictError";
  }
}

export class UserProvisioningError extends Error {
  constructor(message: string, readonly status: 400 | 409 | 503 = 503) {
    super(message);
    this.name = "UserProvisioningError";
  }
}

export class DirectoryUnavailableError extends Error {
  constructor() {
    super("The user directory is unavailable or not configured. Ask the installation operator to check its read-only access.");
    this.name = "DirectoryUnavailableError";
  }
}
