import { redirect } from "next/navigation";

import { MonuraApp } from "@/components/monura-app";
import { getServerSession } from "@/lib/server/auth";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  const { session } = await getServerSession();
  if (!session) {
    redirect("/login?next=/");
  }

  return <MonuraApp initialUser={session.user} />;
}
