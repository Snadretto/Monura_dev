const channelName = "monura-household-context";
const storageKey = "monura-context-notice";
const source = Math.random().toString(36).slice(2);
function openChannel(): BroadcastChannel | null {
  try { return typeof BroadcastChannel !== "undefined" ? new BroadcastChannel(channelName) : null; }
  catch { return null; }
}
// The nonce distinguishes senders; it is not a household or session identifier.
// Notifications contain no identity, household ID/name, token or domain data.
// The server remains authoritative even if another tab misses every message.
export function notifyHouseholdChange(): void {
  const channel = openChannel();
  if (channel) {
    try { channel.postMessage({ type: "changed", source }); } catch { /* Fall back to storage and revalidation. */ }
    channel.close();
  }
  try {
    window.localStorage.setItem(storageKey, `${Date.now()}:${Math.random()}`);
    window.localStorage.removeItem(storageKey);
  } catch { /* Focus/visibility revalidation also works without browser storage. */ }
}
export function subscribeHouseholdChanges(onChange: () => void): () => void {
  const channel = openChannel();
  if (channel) channel.onmessage = event => {
    const notice = event.data;
    // A separate sending channel also delivers to listeners in the same tab.
    if (notice && notice.type === "changed" && typeof notice.source === "string" && notice.source !== source) onChange();
  };
  const onStorage = (event: StorageEvent) => { if (event.key === storageKey && event.newValue) onChange(); };
  window.addEventListener("storage", onStorage);
  return () => { channel?.close(); window.removeEventListener("storage", onStorage); };
}
