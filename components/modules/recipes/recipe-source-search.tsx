"use client";

import React, { useEffect, useRef, useState } from "react";
import { requestJson } from "@/lib/client/api-client";
import { isBettyBossiRecipeUrl, type RecipeSearchResult, type RecipeSearchResponse } from "@/lib/recipe-search";

export function RecipeSourceSearch({ open, disabled, apiClient, onSelect }: {
  open: boolean; disabled: boolean; apiClient: typeof requestJson; onSelect: (url: string) => void;
}) {
  const [query, setQuery] = useState("");
  const [accepted, setAccepted] = useState(false);
  const [results, setResults] = useState<RecipeSearchResult[]>([]);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const operation = useRef<AbortController | null>(null);
  const errorRef = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (!open) { setResults([]); setMessage(""); setError(""); setAccepted(false); setPending(false); }
    return () => { operation.current?.abort(); };
  }, [open]);
  useEffect(() => { if (error && open) errorRef.current?.focus(); }, [error, open]);

  function changeQuery(value: string) {
    operation.current?.abort(); operation.current = null;
    setPending(false); setQuery(value); setResults([]); setError(""); setMessage("");
  }
  async function search(event: React.FormEvent) {
    event.preventDefault();
    if (!accepted || disabled || pending) return;
    const controller = new AbortController(); operation.current?.abort(); operation.current = controller;
    setPending(true); setResults([]); setMessage(""); setError("");
    try {
      const { search: result } = await apiClient<{ search: RecipeSearchResponse }>("/api/recipes/sources/search", {
        method: "POST", signal: controller.signal,
        body: JSON.stringify({ provider: "betty-bossi", query, terms_accepted: true })
      });
      if (controller.signal.aborted) return;
      if (result.status !== "ok") { setError(result.message || "Recipe search is unavailable. Your URL import remains available."); return; }
      const safe = result.results.filter(row => isBettyBossiRecipeUrl(row.url));
      setResults(safe); setMessage(safe.length ? `${safe.length} Betty Bossi results. Choose a link, then read and review the recipe source below.` : "No indexed Betty Bossi recipes found. Try a different recipe name or use a source URL.");
    } catch (reason) {
      if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : "Could not search. Your URL import remains available.");
    } finally { if (!controller.signal.aborted) setPending(false); }
  }

  return <section aria-label="Search Betty Bossi">
    <h3>Search Betty Bossi</h3>
    <p>Find indexed Betty Bossi recipes here. Search text is sent to Brave Search; no household records are sent. Avoid personal or financial information.</p>
    <p><a href="https://api-dashboard.search.brave.com/documentation/resources/privacy-notice" target="_blank" rel="noopener noreferrer">Search privacy</a> · <a href="https://www.bettybossi.ch/de/magazin/artikel/agb-allgemeine-geschaeftsbedingungen/" target="_blank" rel="noopener noreferrer">Recipe source terms</a></p>
    <form className="recipe-form" onSubmit={event => void search(event)}>
      <fieldset disabled={disabled}>
        <legend>External recipe search</legend>
        <label>Betty Bossi search<input type="search" required maxLength={120} value={query} onChange={event => changeQuery(event.target.value)} placeholder="Schweinebraten" /></label>
        <label><input type="checkbox" required checked={accepted} onChange={event => { operation.current?.abort(); setPending(false); setResults([]); setMessage(""); setAccepted(event.target.checked); }} /> I agree to follow the <a href="https://api-dashboard.search.brave.com/terms-of-service" target="_blank" rel="noopener noreferrer">Brave Search API use restrictions (section 3(b))</a> when using this Monura search.</label>
        <button className="button button-secondary" type="submit" disabled={!accepted || pending}>{pending ? "Searching Betty Bossi…" : "Find Betty Bossi recipes"}</button>
      </fieldset>
    </form>
    {error ? <p role="alert" tabIndex={-1} ref={errorRef}>{error}</p> : null}
    {message ? <p role="status">{message}</p> : null}
    <ul>{results.map(row => <li key={row.url}><strong>{row.title}</strong> · Betty Bossi <a href={row.url} target="_blank" rel="noopener noreferrer">View source</a> <button className="button button-secondary" type="button" disabled={disabled} onClick={() => { onSelect(row.url); setResults([]); setMessage("Recipe link selected. Read the recipe source below; your existing draft is kept until you confirm replacement."); }}>Use recipe link</button></li>)}</ul>
    <p><a href="https://brave.com/search/api/" target="_blank" rel="noopener noreferrer"><img src="/brave-search-logo.svg" width="24" height="24" alt="Brave logo" /> POWERED BY BRAVE</a></p>
  </section>;
}
