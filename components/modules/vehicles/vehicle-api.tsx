"use client";

import React, { createContext, useContext, useEffect, useMemo, useRef, useState } from "react";
import { requestJson, type ModuleApiClient } from "@/lib/client/api-client";

const VehicleApi = createContext<ModuleApiClient>(requestJson);
export const VehicleApiProvider = VehicleApi.Provider;

// Each panel cancels its own work on unmount. The provider captures the household
// revision at module mount; uploads, OCR and downloads share that same client.
export function useVehicleApi(): ModuleApiClient {
  const client = useContext(VehicleApi);
  const lifecycle = useRef<AbortController | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    lifecycle.current = controller;
    return () => controller.abort();
  }, [client]);
  return useMemo(() => {
    function optionsWithLifetime(options: RequestInit): RequestInit {
      const signal = lifecycle.current?.signal;
      if (!signal || signal.aborted) throw new DOMException("Request cancelled.", "AbortError");
      return { ...options, signal: options.signal ? AbortSignal.any([signal, options.signal]) : signal };
    }
    const api = async <T,>(url: string, options: RequestInit = {}): Promise<T> => {
      const bound = optionsWithLifetime(options);
      const result = await client<T>(url, bound);
      bound.signal?.throwIfAborted();
      return result;
    };
    return Object.assign(api, { download: async (url: string, options: RequestInit = {}) => {
      const bound = optionsWithLifetime(options);
      if (!client.download) throw new Error("Select a household before downloading documents.");
      const blob = await client.download(url, bound);
      bound.signal?.throwIfAborted();
      return blob;
    } });
  }, [client]);
}

export function VehicleDocumentDownload({ vehicleId, documentId, filename = "document", className, children }: {
  vehicleId: number; documentId: number; filename?: string; className?: string; children: React.ReactNode;
}) {
  const client = useVehicleApi();
  const [error, setError] = useState<string | null>(null);
  const url = `/api/vehicles/${vehicleId}/documents/${documentId}/file`;
  return <>
    <a className={className} href={url} onClick={async event => {
      event.preventDefault();
      setError(null);
      try {
        const blob = await client.download!(url);
        const objectUrl = URL.createObjectURL(blob);
        try {
          const link = document.createElement("a");
          link.href = objectUrl;
          link.download = filename.replace(/[\\/\u0000-\u001f]/g, "_");
          link.click();
        } finally { URL.revokeObjectURL(objectUrl); }
      } catch (reason) {
        if (reason instanceof Error && reason.name !== "AbortError") setError(reason.message);
      }
    }}>{children}</a>
    {error ? <span role="alert">{error}</span> : null}
  </>;
}
