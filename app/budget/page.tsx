import { notFound, redirect } from "next/navigation";

import { getServerSession } from "@/lib/server/auth";
import { isModuleEnabled } from "@/lib/server/module-config";

export const dynamic = "force-dynamic";

export default async function BudgetPage() {
  const { session } = await getServerSession();
  if (!session) {
    redirect("/login?next=%2F%23budget");
  }
  if (!session.householdId) redirect("/households?next=%2F%23budget");
  if (!isModuleEnabled("budget")) {
    notFound();
  }
  redirect("/#budget");
}
