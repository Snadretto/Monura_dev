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
