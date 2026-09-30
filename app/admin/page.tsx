import { notFound, redirect } from "next/navigation";
import { HouseholdAdministration } from "@/components/household-administration";
import { getServerSession } from "@/lib/server/auth";
import { listHouseholdAdministration } from "@/lib/server/core/household-administration";

export const dynamic = "force-dynamic";

export default async function AdministrationPage() {
  const { session } = await getServerSession();
  if (!session) redirect("/login?next=%2Fadmin");
  if (!session.isInstanceAdmin) notFound();
  // Administration deliberately needs no selected household or membership.
  const initial = await listHouseholdAdministration(session.identity);
  return <HouseholdAdministration initial={initial} csrfToken={session.csrfToken} />;
}
