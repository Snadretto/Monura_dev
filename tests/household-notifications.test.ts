// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { notifyHouseholdChange, subscribeHouseholdChanges } from "@/lib/client/household-notifications";
let unsubscribe: (() => void) | undefined;
afterEach(() => { unsubscribe?.(); vi.restoreAllMocks(); vi.unstubAllGlobals(); localStorage.clear(); });
describe("household tab notifications", () => {
  it("ignores its own broadcast, accepts another tab and closes both channels", () => {
    const channels: FakeChannel[] = [];
    class FakeChannel {
      onmessage: ((event: { data: unknown }) => void) | null = null;
      close = vi.fn();
      constructor(readonly name: string) { channels.push(this); }
      postMessage(data: unknown) { channels.filter(channel => channel !== this).forEach(channel => channel.onmessage?.({ data })); }
    }
    vi.stubGlobal("BroadcastChannel", FakeChannel);
    const changed = vi.fn(); unsubscribe = subscribeHouseholdChanges(changed);
    notifyHouseholdChange();
    expect(changed).not.toHaveBeenCalled();
    channels[0].onmessage?.({ data: { type: "changed", source: "another-tab" } });
    expect(changed).toHaveBeenCalledOnce();
    expect(channels.map(channel => channel.name)).toEqual(["monura-household-context", "monura-household-context"]);
    expect(channels[1].close).toHaveBeenCalledOnce();
    expect(localStorage.getItem("monura-context-notice")).toBeNull();
    unsubscribe(); unsubscribe = undefined;
    expect(channels[0].close).toHaveBeenCalledOnce();
  });
  it("uses ephemeral opaque storage notices if BroadcastChannel is unavailable", () => {
    vi.stubGlobal("BroadcastChannel", undefined);
    const set = vi.spyOn(Storage.prototype, "setItem");
    const changed = vi.fn(); unsubscribe = subscribeHouseholdChanges(changed);
    notifyHouseholdChange();
    expect(set).toHaveBeenCalledWith("monura-context-notice", expect.stringMatching(/^\d+:[\d.]+$/));
    expect(localStorage.length).toBe(0);
    window.dispatchEvent(new StorageEvent("storage", { key: "monura-context-notice", newValue: "opaque" }));
    window.dispatchEvent(new StorageEvent("storage", { key: "monura-context-notice", newValue: null }));
    window.dispatchEvent(new StorageEvent("storage", { key: "monura-theme", newValue: "dark" }));
    expect(changed).toHaveBeenCalledOnce();
  });
  it("keeps selection usable when privacy settings disable channels and storage", () => {
    vi.stubGlobal("BroadcastChannel", class { constructor() { throw new Error("Unavailable"); } });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("Unavailable"); });
    unsubscribe = subscribeHouseholdChanges(vi.fn());
    expect(() => notifyHouseholdChange()).not.toThrow();
  });
});
