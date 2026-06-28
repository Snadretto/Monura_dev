import { redirect } from "next/navigation";

import { getServerSession } from "@/lib/server/auth";

export const dynamic = "force-dynamic";

export default async function BudgetPage() {
  const { session } = await getServerSession();
  if (!session) {
    redirect("/login?next=/#budget");
  }
  redirect("/#budget");
}
