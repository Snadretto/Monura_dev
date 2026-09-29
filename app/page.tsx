import { redirect } from "next/navigation";

import { HouseholdAccess } from "@/components/household-access";
import { getServerSession, sessionPayload } from "@/lib/server/auth";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  const { session } = await getServerSession();
  if (!session) {
    redirect("/login?next=/");
  }

  if (!session.householdId) redirect("/households");
  // #59–#62 reconnect the module shell only after its services and client request
  // lifetimes are household-bound. Never render global module clients here.
  return <HouseholdAccess initialSession={sessionPayload(session)} workspace />;
}
