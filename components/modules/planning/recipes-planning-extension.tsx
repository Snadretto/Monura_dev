"use client";
import React, { useEffect, useState } from "react";
import { requestJson } from "@/lib/client/api-client";
import type { ShoppingList } from "@/lib/types";
import { ProcurementRuns, type ProcurementExtensionProps } from "./procurement-runs";
import type { RecipesPlanningSlot } from "@/components/modules/recipes/weekly-planner";

export function RecipesPlanningExtension({ apiClient = requestJson, from, to, revisionKey, disabled, onChanged, procurementExtension }: RecipesPlanningSlot & {
  apiClient?: typeof requestJson;
  procurementExtension?: (props: ProcurementExtensionProps) => React.ReactNode;
}) {
  const [lists, setLists] = useState<ShoppingList[]>([]), [error, setError] = useState("");
  const [loading, setLoading] = useState(true), [reload, setReload] = useState(0);
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    const controller = new AbortController(); setLoading(true); setError("");
    void apiClient<{ lists: ShoppingList[] }>("/api/shopping-lists", { signal: controller.signal })
      .then(payload => { if (!controller.signal.aborted) { setLists(payload.lists); setLoaded(true); } })
      .catch(reason => { if (!controller.signal.aborted) setError((reason as Error).message); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [apiClient,reload]);
  return <section aria-label="Meal shopping integration" data-extension="recipes-planning">
    {loading ? <p role="status">Loading shopping lists…</p> : null}
    {error ? <div role="alert"><p>{error}</p>
      <button className="button button-secondary" type="button" onClick={() => setReload(value => value + 1)}>Retry meal shopping</button></div> : null}
    {loaded ? <ProcurementRuns apiClient={apiClient} from={from} to={to} lists={lists} revisionKey={revisionKey} disabled={disabled || loading || Boolean(error)}
      onChanged={() => { setReload(value => value + 1); onChanged(); }}>{procurementExtension}</ProcurementRuns> : null}
    {!loading && !error && !procurementExtension ? <p>Stock-aware shopping review also requires Pantry. No stock is assumed and no shopping items are generated here.</p> : null}
  </section>;
}
