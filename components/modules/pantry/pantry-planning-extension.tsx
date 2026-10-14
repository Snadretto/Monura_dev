"use client";

import React, { useEffect, useRef, useState } from "react";

import { requestJson } from "@/lib/client/api-client";
import {
  buildExpiryDetail,
  buildRestockDetail,
  comparePriorityItems,
  formatBestBefore,
  formatQuantity,
  quantityStep,
  statusLabel,
  statusTone
} from "@/lib/client/pantry-helpers";
import type { PantryItem } from "@/lib/types";

function EmptyState({ title, detail }: { title: string; detail: string }) {
  return (
    <article className="empty-state">
      <strong>{title}</strong>
      <p>{detail}</p>
    </article>
  );
}

function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === "AbortError";
}

function errorMessage(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}

export function PantryPlanningExtension({ apiClient = requestJson }: { apiClient?: typeof requestJson }) {
  const [items, setItems] = useState<PantryItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [adjustingItemId, setAdjustingItemId] = useState<number | null>(null);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  const lifecycleControllerRef = useRef<AbortController | null>(null);
  const toastTimeoutRef = useRef<number | null>(null);

  const restockItems = items
    .filter((item) => item.isLowStock || item.quantity === 0)
    .sort(comparePriorityItems);
  const expiryItems = items
    .filter((item) => item.expiryState === "expired" || item.expiryState === "expiring")
    .sort(comparePriorityItems);

  function notify(message: string): void {
    setToastMessage(message);
    if (toastTimeoutRef.current !== null) {
      window.clearTimeout(toastTimeoutRef.current);
    }
    toastTimeoutRef.current = window.setTimeout(() => {
      setToastMessage(null);
      toastTimeoutRef.current = null;
    }, 2_800);
  }

  async function loadItems(signal?: AbortSignal): Promise<void> {
    const payload = await apiClient<{ items: PantryItem[] }>("/api/items", { signal });
    if (!signal?.aborted) setItems(payload.items);
  }

  function startLoad(): void {
    lifecycleControllerRef.current?.abort();
    const controller = new AbortController();
    lifecycleControllerRef.current = controller;
    setLoading(true);
    setLoadError(null);

    void loadItems(controller.signal)
      .catch((error: unknown) => {
        if (!controller.signal.aborted && lifecycleControllerRef.current === controller) {
          setLoadError(errorMessage(error, "Could not load Pantry guidance."));
        }
      })
      .finally(() => {
        if (!controller.signal.aborted && lifecycleControllerRef.current === controller) {
          setLoading(false);
        }
      });
  }

  useEffect(() => {
    startLoad();

    return () => {
      lifecycleControllerRef.current?.abort();
      lifecycleControllerRef.current = null;
      if (toastTimeoutRef.current !== null) {
        window.clearTimeout(toastTimeoutRef.current);
      }
    };
  }, []);

  async function restockItem(item: PantryItem): Promise<void> {
    if (adjustingItemId !== null) return;

    const signal = lifecycleControllerRef.current?.signal;
    const delta = quantityStep(item.unit);
    setAdjustingItemId(item.id);
    try {
      await apiClient<{ item: PantryItem }>(`/api/items/${item.id}/adjust`, {
        method: "POST",
        body: JSON.stringify({ delta, expected_unit: item.unit }),
        signal
      });
      await loadItems(signal);
      if (!signal?.aborted) {
        notify(`${item.name} restocked by ${formatQuantity(delta, item.unit)}.`);
      }
    } catch (error) {
      if (!isAbortError(error) && !signal?.aborted) {
        notify(errorMessage(error, "The item could not be restocked."));
      }
    } finally {
      if (!signal?.aborted) setAdjustingItemId(null);
    }
  }

  return (
    <div className="module-two-column planning-columns" data-extension="pantry-planning">
      {loading ? (
        <section className="inventory-panel">
          <EmptyState
            title="Loading Pantry guidance..."
            detail="Checking reserve and expiry pressure."
          />
        </section>
      ) : loadError ? (
        <section className="inventory-panel">
          <div className="planning-list">
            <EmptyState title="Could not load Pantry guidance." detail={loadError} />
            <div className="item-actions">
              <button className="button button-secondary" type="button" onClick={startLoad}>
                Retry
              </button>
            </div>
          </div>
        </section>
      ) : (
        <>
          <section className="inventory-panel">
            <div className="panel-heading inventory-heading">
              <div>
                <p className="panel-kicker">Restock next</p>
                <h2>Reserve pressure</h2>
              </div>
              <span className="panel-badge">
                {restockItems.length} item{restockItems.length === 1 ? "" : "s"}
              </span>
            </div>
            <div className="planning-list">
              {restockItems.length ? (
                restockItems.slice(0, 8).map((item) => {
                  const step = quantityStep(item.unit);
                  return (
                    <article className="planning-card" data-tone={statusTone(item)} key={item.id}>
                      <div className="planning-card-header">
                        <strong>{item.name}</strong>
                        <span className="mini-chip calm">Restock</span>
                      </div>
                      <p>{buildRestockDetail(item)}</p>
                      <div className="planning-meta">
                        <span>{item.storageZone}</span>
                        <span>{formatQuantity(item.quantity, item.unit)}</span>
                      </div>
                      <div className="item-actions">
                        <button
                          className="action-chip"
                          type="button"
                          disabled={adjustingItemId !== null}
                          onClick={() => void restockItem(item)}
                        >
                          {adjustingItemId === item.id
                            ? "Restocking..."
                            : `Restock +${formatQuantity(step, item.unit)}`}
                        </button>
                      </div>
                    </article>
                  );
                })
              ) : (
                <EmptyState
                  title="No restock pressure."
                  detail="Reserve targets are currently covered."
                />
              )}
            </div>
          </section>

          <aside className="alert-panel">
            <div className="panel-heading">
              <div>
                <p className="panel-kicker">Use soon</p>
                <h2>Expiry timeline</h2>
              </div>
              <span className="panel-badge">
                {expiryItems.length} item{expiryItems.length === 1 ? "" : "s"}
              </span>
            </div>
            <div className="planning-list">
              {expiryItems.length ? (
                expiryItems.slice(0, 8).map((item) => (
                  <article className="planning-card" data-tone={statusTone(item)} key={item.id}>
                    <div className="planning-card-header">
                      <strong>{item.name}</strong>
                      <span className={`mini-chip ${statusTone(item)}`}>{statusLabel(item)}</span>
                    </div>
                    <p>{buildExpiryDetail(item)}</p>
                    <div className="planning-meta">
                      <span>{item.storageZone}</span>
                      <span>{formatBestBefore(item)}</span>
                    </div>
                  </article>
                ))
              ) : (
                <EmptyState title="No expiry pressure." detail="Nothing is expiring soon." />
              )}
            </div>
          </aside>
        </>
      )}

      {toastMessage ? (
        <div className="toast" role="status" aria-live="polite">
          {toastMessage}
        </div>
      ) : null}
    </div>
  );
}

export default PantryPlanningExtension;
