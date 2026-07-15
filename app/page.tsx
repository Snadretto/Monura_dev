import { redirect } from "next/navigation";

import { MonuraApp } from "@/components/monura-app";
import { getServerSession } from "@/lib/server/auth";
import { getEffectiveModuleManifest } from "@/lib/server/module-config";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  const { session } = await getServerSession();
  if (!session) {
    redirect("/login?next=/");
  }

  const manifest = getEffectiveModuleManifest();

  return <MonuraApp initialUser={session.user} initialManifest={manifest} />;
}
