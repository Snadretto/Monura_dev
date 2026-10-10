"use client";

import React, { useEffect, useState } from "react";
import { notifyHouseholdChange } from "@/lib/client/household-notifications";
import { ApiRequestError, requestJson } from "@/lib/client/api-client";
import { sanitizeNextPath } from "@/lib/auth-navigation";
import type { HouseholdSessionPayload } from "@/lib/types";

export function HouseholdAccess({ initialSession, nextPath = "/" }: {
  initialSession: HouseholdSessionPayload; nextPath?: string;
}) {
  const [session, setSession] = useState(initialSession);
  const [pending, setPending] = useState(false);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Server-rendered buttons must not accept a click before their handler exists.
  useEffect(() => { setReady(true); }, []);

  async function select(householdId: string) {
    if (pending) return;
    setPending(true); setError(null);
    try {
      await requestJson<HouseholdSessionPayload>("/api/households/select", {
        method: "POST",
        headers: { "X-Monura-Context": session.contextRevision, "X-Monura-CSRF": session.csrfToken },
        body: JSON.stringify({ householdId })
      });
      // Full navigation discards the previous page's state. Never retry old forms
      // with a newly obtained revision or carry drafts to the selected household.
      notifyHouseholdChange();
      window.location.assign(sanitizeNextPath(nextPath));
    } catch (caught) {
      notifyHouseholdChange();
      setError(caught instanceof ApiRequestError && caught.status === 409
        ? "Your household context changed. Review the current selection and choose again."
        : "This household could not be opened. Check your access and try again.");
      try { setSession(await requestJson<HouseholdSessionPayload>("/api/households")); }
      catch { /* Keep the selection closed; requestJson handles an expired login. */ }
      setPending(false);
    }
  }

  const active = session.activeHousehold;
  const empty = session.households.length === 0;
  return <main className="auth-shell auth-compact">
    <section className="auth-form-panel" aria-labelledby="household-heading">
      <p className="eyebrow">Monura</p>
      <h1 id="household-heading">{empty ? "No household assigned" : "Choose your household"}</h1>
      <p className="auth-intro">Signed in as {session.user.displayName || session.user.username}.</p>
      {empty ? <p>Ask an instance administrator to assign you to a household. No household data is available.</p> :
        <>
          <p>Only households with an active membership are shown. Your selection applies to this browser session.</p>
          <ul className="household-choice-list">
            {session.households.map(household => <li key={household.id}>
              <button className="button button-primary auth-submit-link" type="button" disabled={!ready || pending} onClick={() => void select(household.id)}>
                {household.name}{active?.id === household.id ? " (current)" : ""}
              </button>
            </li>)}
          </ul>
        </>}
      {session.isInstanceAdmin ? <div className="auth-login-status"><p>You are an instance administrator. Administration does not grant household data access.</p><a className="button" href="/admin">Administration</a></div> : null}
      {error ? <p role="alert">{error}</p> : null}
      {pending ? <p role="status">Opening household…</p> : null}
      <a className="auth-signout" href={session.logoutUrl}>Sign out</a>
    </section>
  </main>;
}
