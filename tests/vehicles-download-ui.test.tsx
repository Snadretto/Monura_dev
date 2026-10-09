// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import React from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { VehicleApiProvider, VehicleDocumentDownload } from "@/components/modules/vehicles/vehicle-api";
import { createHouseholdApiClient } from "@/lib/client/api-client";
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
describe("Household vehicle downloads", () => {
  it("fetches a private binary with the mounted revision and releases its object URL", async () => {
    const context = { contextRevision: "original-a", csrfToken: "csrf-a" };
    const client = createHouseholdApiClient(context);
    context.contextRevision = "later-b";
    vi.stubGlobal("fetch", vi.fn(async (_url: string, options: RequestInit) => {
      expect(new Headers(options.headers).get("X-Monura-Context")).toBe("original-a");
      expect(options.cache).toBe("no-store"); expect(options.redirect).toBe("error"); expect(options.signal).toBeInstanceOf(AbortSignal);
      return new Response("%PDF-1.7\nprotected");
    }));
    const create = vi.fn(() => "blob:private"), revoke = vi.fn();
    Object.defineProperty(URL,"createObjectURL",{ configurable:true,value:create }); Object.defineProperty(URL,"revokeObjectURL",{ configurable:true,value:revoke });
    const click = vi.spyOn(HTMLAnchorElement.prototype,"click").mockImplementation(() => {});
    render(<VehicleApiProvider value={client}><VehicleDocumentDownload vehicleId={1} documentId={2} filename="invoice.pdf">Download</VehicleDocumentDownload></VehicleApiProvider>);
    fireEvent.click(screen.getByRole("link",{name:"Download"}));
    await waitFor(() => expect(click).toHaveBeenCalledOnce()); expect(create).toHaveBeenCalledOnce(); expect(revoke).toHaveBeenCalledWith("blob:private");
  });
  it("cancels a pending download on household remount and never publishes its late result", async () => {
    let resolve!: (response: Response) => void; const pending = new Promise<Response>(done=>{resolve=done;});
    let signal!: AbortSignal;
    vi.stubGlobal("fetch",vi.fn((_url:string,options:RequestInit)=>{signal=options.signal as AbortSignal;return pending;}));
    const create=vi.fn(); Object.defineProperty(URL,"createObjectURL",{configurable:true,value:create});
    const a=createHouseholdApiClient({contextRevision:"a",csrfToken:"csrf-a"}), b=createHouseholdApiClient({contextRevision:"b",csrfToken:"csrf-b"});
    const view=render(<VehicleApiProvider value={a}><VehicleDocumentDownload key="a" vehicleId={1} documentId={2}>Download A</VehicleDocumentDownload></VehicleApiProvider>);
    fireEvent.click(screen.getByRole("link",{name:"Download A"}));
    view.rerender(<VehicleApiProvider value={b}><VehicleDocumentDownload key="b" vehicleId={3} documentId={4}>Download B</VehicleDocumentDownload></VehicleApiProvider>);
    expect(signal.aborted).toBe(true);
    await act(async()=>{resolve(new Response("late A"));await pending;}); expect(create).not.toHaveBeenCalled(); expect(screen.getByRole("link",{name:"Download B"})).toBeInTheDocument();
  });
});
