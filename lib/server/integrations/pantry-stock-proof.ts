import { HouseholdContextError } from "@/lib/server/errors";
import { householdCoordinationBinding, withHouseholdOperation, type HouseholdContext } from "@/lib/server/households/context";
import type { HouseholdCoordinationLease } from "@/lib/server/households/coordination";
import type { PantryStandardItem, PantryStockPositionInput } from "@/lib/types";

export type RawStockPosition = PantryStockPositionInput;
export type AuthorizedPantryStock = Readonly<{ readAt: string; catalog: readonly Readonly<PantryStandardItem>[]; positions: readonly RawStockPosition[] }>;
type Scope = Pick<HouseholdContext, "householdId" | "identityId" | "revision">;
const proofs = new WeakMap<object, Scope & { lease?: HouseholdCoordinationLease }>();

// Only an admitted Pantry operation can mint this in-process proof. JSON round trips
// deliberately lose provenance; browser-supplied quantities are never a stock read.
export async function attestPantryStock(context: HouseholdContext, value: AuthorizedPantryStock): Promise<AuthorizedPantryStock> {
  return withHouseholdOperation(context, "pantry", async () => {
    const stock = Object.freeze({ readAt: value.readAt, catalog: Object.freeze(value.catalog.map(item => Object.freeze({ ...item }))), positions: Object.freeze(value.positions.map(item => Object.freeze({ ...item }))) });
    proofs.set(stock, { householdId: context.householdId, identityId: context.identityId, revision: context.revision, lease: householdCoordinationBinding(context) });
    return stock;
  });
}

export function assertPantryStockProof(context: HouseholdContext, stock: AuthorizedPantryStock): void {
  const proof = stock && proofs.get(stock);
  if (!proof || proof.householdId !== context.householdId || proof.identityId !== context.identityId || proof.revision !== context.revision || proof.lease !== householdCoordinationBinding(context)) throw new HouseholdContextError();
}
