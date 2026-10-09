import { withHouseholdOperation, type HouseholdContext } from "@/lib/server/households/context";

import { ValidationError } from "@/lib/server/errors";
import { VEHICLE_OCR_TIMEOUT_MS, VEHICLE_OCR_TOKEN, VEHICLE_OCR_URL } from "@/lib/server/config";
import type { VehicleDocument } from "@/lib/types";

const MAX_OCR_TEXT_LENGTH = 100_000;

export type VehicleOcrAdapterResult = { text: string; confidence: number };

function configuredUrl(): URL | null {
  if (!VEHICLE_OCR_URL) return null;
  try {
    const url = new URL(VEHICLE_OCR_URL);
    if (url.protocol !== "http:" && url.protocol !== "https:") throw new Error("Unsupported protocol");
    return url;
  } catch {
    throw new Error("MONURA_VEHICLE_OCR_URL must be a valid HTTP(S) URL.");
  }
}

export function isVehicleOcrAdapterConfigured(): boolean {
  return Boolean(VEHICLE_OCR_URL);
}

export async function extractVehicleOcrText(context: HouseholdContext,
  document: VehicleDocument,
  bytes: Buffer
): Promise<VehicleOcrAdapterResult> {
  return withHouseholdOperation(context, "vehicles", async () => {
    const url = configuredUrl();
    if (!url) {
      throw new ValidationError("No OCR adapter is configured. Paste recognized text to create a review draft.");
    }
    const body = new FormData();
    body.set("file", new Blob([new Uint8Array(bytes)], { type: document.mimeType }), document.fileName);
    body.set("document_type", document.documentType);
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), Math.max(1000, VEHICLE_OCR_TIMEOUT_MS));
    try {
      let response: Response;
      try {
        response = await fetch(url, {
          method: "POST", body, signal: controller.signal,
          headers: VEHICLE_OCR_TOKEN ? { Authorization: `Bearer ${VEHICLE_OCR_TOKEN}` } : undefined
        });
      } catch (error) {
        if (controller.signal.aborted) throw new Error("The configured OCR adapter timed out.");
        throw new Error(`The configured OCR adapter could not be reached: ${error instanceof Error ? error.message : "request failed"}`);
      }
      if (!response.ok) throw new Error(`The configured OCR adapter returned HTTP ${response.status}.`);
      const payload = await response.json() as { text?: unknown; confidence?: unknown };
      const text = String(payload.text ?? "").trim();
      if (!text) throw new Error("The configured OCR adapter returned no text.");
      if (text.length > MAX_OCR_TEXT_LENGTH) throw new Error(`OCR text must not exceed ${MAX_OCR_TEXT_LENGTH} characters.`);
      const confidence = payload.confidence == null ? 0.5 : Number(payload.confidence);
      return { text, confidence: Number.isFinite(confidence) ? Math.min(1, Math.max(0, confidence)) : 0.5 };
    } finally {
      clearTimeout(timeout);
    }
  });
}
