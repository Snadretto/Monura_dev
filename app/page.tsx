import { redirect } from "next/navigation";

import { HouseholdAccess } from "@/components/household-access";
import { getServerSession, sessionPayload } from "@/lib/server/auth";
import { getAuthorizedHouseholdManifest } from "@/lib/server/households/session-access";
import { HouseholdUnavailableError } from "@/lib/server/errors";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  const { session } = await getServerSession();
  if (!session) {
    redirect("/login?next=/");
  }

  if (!session.householdId) redirect("/households");
  // #59–#62 reconnect the module shell only after its services and client request
  // lifetimes are household-bound. Never render global module clients here.
  try {
    const manifest = await getAuthorizedHouseholdManifest(session.identity, session.householdId);
    return <HouseholdAccess initialSession={sessionPayload(session)} workspace noModules={manifest.enabledModuleIds.length === 0} />;
  } catch (error) {
    if (error instanceof HouseholdUnavailableError) redirect("/households");
    throw error;
  }
}
