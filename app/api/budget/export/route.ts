import { NextResponse, type NextRequest } from "next/server";

import { requireModuleApiSession } from "@/lib/server/module-guard";
import { loadBudgetBackend } from "@/lib/server/module-backend-loader";
import { handleRouteError } from "@/lib/server/http";

export const dynamic = "force-dynamic";

function csvCell(value: unknown): string {
  const text = String(value ?? "");
  return `"${text.replaceAll('"', '""')}"`;
}

export async function GET(request: NextRequest): Promise<NextResponse> {
  try {
    const auth = await requireModuleApiSession(request, "budget");
    if ("response" in auth) return auth.response;
    const { buildBudgetExport } = await loadBudgetBackend();
    const data = await buildBudgetExport();
    if (request.nextUrl.searchParams.get("format") !== "csv") return NextResponse.json(data);
    const transactions = (data.transactions || []) as Array<Record<string, unknown>>;
    const header = ["date", "amountRappen", "category", "merchant", "paymentMethod", "source", "status", "description"];
    const csv = [header.join(","), ...transactions.map((transaction) => header.map((key) => csvCell(transaction[key])).join(","))].join("\n");
    return new NextResponse(csv, { headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": "attachment; filename=monura-budget-transactions.csv" } });
  } catch (error) {
    return handleRouteError(error);
  }
}
