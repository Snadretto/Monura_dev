"use client";

import React, { useRef, useState } from "react";
import type { DirectoryUser } from "@/lib/administration-types";
import { requestJson } from "@/lib/client/api-client";

export function AdminUserCreation({ configured, csrfToken }: { configured: boolean; csrfToken: string }) {
  const [username, setUsername] = useState("");
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const saving = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<DirectoryUser | null>(null);

  async function create(event: React.FormEvent) {
    event.preventDefault();
    if (saving.current || !configured) return;
    setError(null); setCreated(null);
    if (password !== confirmation) { setError("The temporary passwords do not match."); return; }
    saving.current = true; setBusy(true);
    try {
      const user = await requestJson<DirectoryUser>("/api/admin/users", { method: "POST", redirect: "error", credentials: "same-origin",
        headers: { "X-Monura-CSRF": csrfToken },
        body: JSON.stringify({ username, firstName, lastName, email, temporaryPassword: password, reason }) });
      setCreated(user);
      setUsername(""); setFirstName(""); setLastName(""); setEmail(""); setReason("");
    } catch (caught) { setError(caught instanceof Error ? caught.message : "The account could not be created."); }
    finally {
      // Never retain the submitted credential in a failed draft or retry a write.
      setPassword(""); setConfirmation(""); saving.current = false; setBusy(false);
    }
  }

  return <section className="admin-panel" aria-labelledby="create-user-heading">
    <h2 id="create-user-heading">Create user</h2>
    <p>Create a login account here. Share its temporary password securely; the user must choose a new password on first login.</p>
    <p>Creating an account grants no household access or administration rights. Afterwards, open a household and assign the new user.</p>
    {!configured ? <p role="status">User creation is not configured. Ask the installation operator to enable account creation for this instance.</p> : null}
    {error ? <p role="alert">{error}</p> : null}
    {created ? <p role="status">Created {created.username}. Open a household, search for {created.username}, and confirm their assignment.</p> : null}
    <form onSubmit={event => void create(event)} autoComplete="off">
      <fieldset disabled={busy || !configured} className="admin-fields">
        <label>New username<input required maxLength={255} autoComplete="off" value={username} onChange={event => setUsername(event.target.value)} /></label>
        <label>First name<input required maxLength={100} autoComplete="off" value={firstName} onChange={event => setFirstName(event.target.value)} /></label>
        <label>Last name<input required maxLength={100} autoComplete="off" value={lastName} onChange={event => setLastName(event.target.value)} /></label>
        <label>Email address<input type="email" required maxLength={320} autoComplete="off" value={email} onChange={event => setEmail(event.target.value)} /></label>
        <label>Temporary password<input type="password" required minLength={8} maxLength={1024} autoComplete="new-password" value={password} onChange={event => setPassword(event.target.value)} /></label>
        <label>Confirm temporary password<input type="password" required minLength={8} maxLength={1024} autoComplete="new-password" value={confirmation} onChange={event => setConfirmation(event.target.value)} /></label>
        <label>Reason for account creation<input required maxLength={400} value={reason} onChange={event => setReason(event.target.value)} placeholder="Do not enter passwords or sensitive content" /></label>
        <button className="button button-primary" type="submit">Create user account</button>
      </fieldset>
    </form>
    {busy ? <p role="status">Creating account…</p> : null}
  </section>;
}
