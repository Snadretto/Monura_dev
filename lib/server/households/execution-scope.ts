import { AsyncLocalStorage } from "node:async_hooks";

const domainWork = new AsyncLocalStorage<boolean>();

export function assertOutsideHouseholdWork(): void {
  if (domainWork.getStore()) {
    throw new Error("Household services cannot open privileged or nested database access.");
  }
}

export function runHouseholdWork<T>(callback: () => Promise<T>): Promise<T> {
  assertOutsideHouseholdWork();
  return domainWork.run(true, callback);
}
