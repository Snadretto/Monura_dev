import type { NextResponse, NextRequest } from "next/server";

import { handleRouteError, parsePositiveInteger } from "@/lib/server/http";
import { loadVehiclesBackend } from "@/lib/server/module-backend-loader";
import { withHouseholdApiTransaction, privateJson } from "@/lib/server/households/http";

export const dynamic = "force-dynamic";
type RouteContext = { params: Promise<{ id: string }> };

export async function GET(request: NextRequest, context: RouteContext): Promise<NextResponse> {
  try {
    return await withHouseholdApiTransaction(request, "vehicles", async household => {
      const { getVehicleDocuments } = await loadVehiclesBackend();
      const { id } = await context.params;
      const documents = await getVehicleDocuments(household, parsePositiveInteger(id, "Vehicle id"));
      return documents
        ? privateJson({ documents })
        : privateJson({ error: "Vehicle not found." }, 404);
    });
  } catch (error) {
    return handleRouteError(error);
  }
}

export async function POST(request: NextRequest, context: RouteContext): Promise<NextResponse> {
  try {
    return await withHouseholdApiTransaction(request, "vehicles", async household => {
      const { createVehicleDocument } = await loadVehiclesBackend();
      const { id } = await context.params;
      const form = await request.formData();
      const file = form.get("file");
      const documents = await createVehicleDocument(household,
        parsePositiveInteger(id, "Vehicle id"),
        {
          document_type: form.get("document_type"),
          title: form.get("title"),
          notes: form.get("notes")
        },
        file as File
      );
      return documents
        ? privateJson({ documents }, 201)
        : privateJson({ error: "Vehicle not found." }, 404);
    });
  } catch (error) {
    return handleRouteError(error);
  }
}
