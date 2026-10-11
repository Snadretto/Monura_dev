import { NextResponse, type NextRequest } from "next/server";

import { withHouseholdApiTransaction, privateJson } from "@/lib/server/households/http";
import { loadBudgetBackend } from "@/lib/server/module-backend-loader";
import { handleRouteError } from "@/lib/server/http";

export const dynamic = "force-dynamic";

function csvCell(value: unknown): string {
  const text = String(value ?? "");
  return `"${text.replaceAll('"', '""')}"`;
}

export async function GET(request: NextRequest): Promise<NextResponse> {
  try {
    return await withHouseholdApiTransaction(request, "budget", async household => {
      const { buildBudgetExport } = await loadBudgetBackend();
      const data = await buildBudgetExport(household);
      if (request.nextUrl.searchParams.get("format") !== "csv") return privateJson(data);
      const transactions = (data.transactions || []) as Array<Record<string, unknown>>;
      const header = ["date", "amountRappen", "category", "merchant", "paymentMethod", "source", "status", "description"];
      const csv = [header.join(","), ...transactions.map((transaction) => header.map((key) => csvCell(transaction[key])).join(","))].join("\n");
      return new NextResponse(csv, { headers: { "Cache-Control": "private, no-store", Vary: "Cookie", "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": "attachment; filename=monura-budget-transactions.csv" } });
    });
  } catch (error) {
    return handleRouteError(error);
  }
}
