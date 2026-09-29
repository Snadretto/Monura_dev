import { redirect } from "next/navigation";
import { HouseholdAccess } from "@/components/household-access";
import { getServerSession, sanitizeNextPath, sessionPayload } from "@/lib/server/auth";

export const dynamic = "force-dynamic";

export default async function HouseholdsPage({ searchParams }: {
  searchParams: Promise<{ next?: string | string[] }>;
}) {
  const params = await searchParams;
  const next = sanitizeNextPath(typeof params.next === "string" ? params.next : "/");
  const { session } = await getServerSession();
  if (!session) redirect(`/login?next=${encodeURIComponent(next)}`);
  return <HouseholdAccess initialSession={sessionPayload(session)} nextPath={next} />;
}
