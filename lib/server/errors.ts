export class ValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ValidationError";
  }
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
