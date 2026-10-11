import { redirect } from "next/navigation";

import { HouseholdWorkspace } from "@/components/household-workspace";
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
  const payload = sessionPayload(session);
  try {
    await getAuthorizedHouseholdManifest(session.identity, session.householdId);
    return <HouseholdWorkspace initialSession={payload} />;
  } catch (error) {
    if (error instanceof HouseholdUnavailableError) redirect("/households");
    throw error;
  }
}
