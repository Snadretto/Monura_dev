import { HouseholdContextError } from "@/lib/server/errors";
import { householdCoordinationBinding, withHouseholdOperation, type HouseholdContext } from "@/lib/server/households/context";
import type { CoordinationPurpose, HouseholdCoordinationLease } from "@/lib/server/households/coordination";
import type { ModuleId } from "@/lib/modules";

declare const proofBrand: unique symbol;
export type OwnerProof<T extends object> = T & { readonly [proofBrand]: true };
const proofs = new WeakMap<object, { lease: HouseholdCoordinationLease; owner: ModuleId; purpose: CoordinationPurpose; key: string }>();
function freeze<T>(value: T): T {
  if (value && typeof value === "object") { for (const child of Object.values(value)) freeze(child); Object.freeze(value); }
  return value;
}
export async function attestOwnerValue<T extends object>(context: HouseholdContext, owner: ModuleId, purpose: CoordinationPurpose, key: string, value: T): Promise<OwnerProof<T>> {
  return withHouseholdOperation(context, owner, async () => {
    const lease = householdCoordinationBinding(context, purpose)!;
    const proof = freeze(structuredClone(value)) as OwnerProof<T>;
    proofs.set(proof, { lease, owner, purpose, key });
    return proof;
  });
}
export function assertOwnerValue<T extends object>(context: HouseholdContext, owner: ModuleId, purpose: CoordinationPurpose, key: string, value: OwnerProof<T>): T {
  const lease = householdCoordinationBinding(context, purpose), proof = value && proofs.get(value);
  if (!proof || proof.lease !== lease || proof.owner !== owner || proof.purpose !== purpose || proof.key !== key) throw new HouseholdContextError();
  return value;
}
