"use client";

import React, { useRef, useState } from "react";
import type { AdminHousehold, AdminHouseholdList, AdminModule, DirectorySearch, DirectoryUser } from "@/lib/administration-types";
import { ApiRequestError, requestJson } from "@/lib/client/api-client";
import { ThemeToggle } from "@/components/theme-provider";
import { AdminUserCreation } from "@/components/admin-user-creation";

const errorMessage = (error: unknown) => error instanceof Error ? error.message : "The request could not be completed.";

function ModuleChoices({ modules, selected, onChange }: { modules: AdminModule[]; selected: string[]; onChange: (ids: string[]) => void }) {
  return <fieldset className="admin-module-choices"><legend>Modules (optional)</legend>
    <p>Select any installed modules, or leave all unchecked. This does not install or globally enable software.</p>
    {modules.map(module => <label key={module.id}><input type="checkbox" checked={selected.includes(module.id)}
      onChange={event => onChange(event.target.checked ? [...selected, module.id] : selected.filter(id => id !== module.id))} />
      {module.label}{!module.globallyEnabled ? " — temporarily disabled on this instance" : ""}{module.runtimeReady === false ? " — not available yet" : ""}</label>)}
    {selected.filter(id => !modules.some(module => module.id === id)).map(id => <label key={id}>
      <input type="checkbox" checked onChange={() => onChange(selected.filter(item => item !== id))} />
      {id} — not installed; remove this assignment before saving
    </label>)}
  </fieldset>;
}

function HouseholdEditor({ household, modules, csrfToken, directoryConfigured, reload }: {
  household: AdminHousehold; modules: AdminModule[]; csrfToken: string; directoryConfigured: boolean; reload: () => Promise<void>;
}) {
  const [name, setName] = useState(household.name);
  const [moduleIds, setModuleIds] = useState(household.moduleIds);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const saving = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const [stale, setStale] = useState(false);
  const [search, setSearch] = useState("");
  const [searched, setSearched] = useState("");
  const [results, setResults] = useState<DirectorySearch | null>(null);
  const [selectedUser, setSelectedUser] = useState<DirectoryUser | null>(null);
  const target = `/api/admin/households/${household.id}`;

  async function mutate(url: string, method: string, body: Record<string, unknown>) {
    if (saving.current || stale) return;
    saving.current = true; setBusy(true); setError(null);
    try {
      await requestJson(url, { method, redirect: "error", headers: { "X-Monura-CSRF": csrfToken },
        body: JSON.stringify({ ...body, revision: household.revision, reason }) });
      // Never retry writes, and never refresh a revision underneath an old draft.
      setStale(true);
      await reload();
    } catch (caught) {
      setError(errorMessage(caught));
      if (caught instanceof ApiRequestError && caught.status === 409) setStale(true);
    } finally { saving.current = false; setBusy(false); }
  }

  async function searchUsers(first = 0, term = search) {
    if (saving.current) return;
    saving.current = true; setBusy(true); setError(null); setSelectedUser(null); setResults(null);
    try {
      setResults(await requestJson<DirectorySearch>(`/api/admin/directory/users?${new URLSearchParams({ search: term, first: String(first) })}`));
      setSearched(term);
    } catch (caught) { setError(errorMessage(caught)); }
    finally { saving.current = false; setBusy(false); }
  }

  return <section className="admin-panel" aria-labelledby="household-editor-heading">
    <h2 id="household-editor-heading">Manage {household.name}</h2>
    <p>{household.active ? "Active household" : "Inactive household"} · Administration does not open its module data.</p>
    {error ? <p role="alert">{error}</p> : null}
    {stale ? <p role="status">Reload this household and review the current state before another change.</p> : null}
    <button className="button" disabled={busy} onClick={() => void reload().catch(caught => setError(errorMessage(caught)))}>Reload household (discard changes)</button>
    <fieldset disabled={busy || stale} className="admin-fields">
      <label>Reason for administrative change<input value={reason} maxLength={400} onChange={event => setReason(event.target.value)} placeholder="Do not enter passwords or sensitive content" aria-describedby="admin-reason-hint" /></label>
      <p id="admin-reason-hint">A reason is required before saving an administrative change.</p>
      <form onSubmit={event => { event.preventDefault(); void mutate(target, "PATCH", { name }); }}>
        <label>Household name<input required maxLength={100} value={name} onChange={event => setName(event.target.value)} /></label>
        <button className="button" disabled={!reason.trim()} type="submit">Rename household</button>
      </form>
      <h3>Assigned modules</h3>
      <p>{household.moduleIds.length ? household.moduleIds.map(id => modules.find(module => module.id === id)?.label ?? `${id} (not installed)`).join(", ") : "No modules assigned. Members can open Home."}</p>
      <form onSubmit={event => {
        event.preventDefault();
        if (window.confirm(`Save module assignments for ${household.name}? Removing a module withdraws access and preserves its stored data.`)) {
          void mutate(`${target}/modules`, "PUT", { moduleIds });
        }
      }}>
        <ModuleChoices modules={modules} selected={moduleIds} onChange={setModuleIds} />
        <p>Removed modules keep their data for later reassignment. Other households are unaffected.</p>
        <button className="button" disabled={!reason.trim()} type="submit">Save module assignments</button>
      </form>
      <h3>Household availability</h3>
      <p>Deactivation withdraws household access. Memberships, module assignments and stored data are preserved for reactivation.</p>
      <button className="button" disabled={!reason.trim()} onClick={() => {
        if (window.confirm(household.active
          ? `Deactivate ${household.name}? Members will lose household access. Stored data and memberships are preserved.`
          : `Reactivate ${household.name}? Existing members regain access to its assigned, available modules.`)) {
          void mutate(`${target}/activation`, "PATCH", { active: !household.active });
        }
      }}>{household.active ? "Deactivate household" : "Reactivate household"}</button>
      <h3>Members</h3>
      <p>Removing access here leaves the Keycloak account, other households and all stored module data unchanged.</p>
      {!household.members.length ? <p>No members assigned.</p> : <ul className="admin-record-list">
        {household.members.map(member => <li key={member.identityId}>
          <span>Keycloak user ID: <code>{member.subject}</code>{member.self ? " (you)" : ""}{!member.identityActive ? " — inactive local identity" : ""}<small>{member.issuer}</small></span>
          <button className="button" disabled={!reason.trim()} onClick={() => {
            if (window.confirm(`Remove this user's access to ${household.name}? Their account and other households are unchanged.`)) {
              void mutate(`${target}/memberships/${member.identityId}`, "DELETE", {});
            }
          }}>Remove access{member.self ? " for yourself" : ""}</button>
        </li>)}
      </ul>}
      <h3>Add an existing Keycloak user</h3>
      <p>Search does not grant access. Review the exact user ID, then explicitly assign the selected account. It does not need a previous Monura login.</p>
      {!directoryConfigured ? <p role="status">User directory access is not configured. Ask the installation operator to configure read-only Keycloak access. Existing memberships can still be removed.</p> : null}
      <form onSubmit={event => { event.preventDefault(); void searchUsers(); }}>
        <label>Search users<input minLength={2} maxLength={100} required value={search} onChange={event => { setSearch(event.target.value); setResults(null); setSelectedUser(null); }} /></label>
        <button className="button" disabled={!directoryConfigured || !household.active} type="submit">Search Keycloak</button>
      </form>
      {results ? <><ul className="admin-record-list">{results.users.map(user => <li key={user.subject}>
        <label><input type="radio" name={`directory-user-${household.id}`} checked={selectedUser?.subject === user.subject} disabled={!user.enabled}
          onChange={() => setSelectedUser(user)} /> {user.username}{user.displayName ? ` · ${user.displayName}` : ""} {user.email}
          <small>Keycloak user ID: {user.subject}{!user.enabled ? " — disabled in Keycloak" : ""}</small></label>
      </li>)}</ul>{!results.users.length ? <p>No matching users.</p> : null}
      {results.next !== null ? <button className="button" onClick={() => void searchUsers(results.next!, searched)}>Next user results</button> : null}</> : null}
      {selectedUser ? <label>Reason for assigning this user<input required maxLength={400} value={reason}
        onChange={event => setReason(event.target.value)} placeholder="For example: household access requested" aria-describedby="assignment-reason-hint" /></label> : null}
      {selectedUser && !reason.trim() ? <p id="assignment-reason-hint" role="status">Enter a reason above to enable assignment.</p> : null}
      <button className="button button-primary" disabled={!selectedUser || !household.active || !reason.trim()} onClick={() => {
        if (selectedUser && window.confirm(`Assign ${selectedUser.username} (${selectedUser.subject}) to ${household.name}? This grants household access.`)) {
          void mutate(`${target}/memberships`, "POST", { subject: selectedUser.subject });
        }
      }}>Assign selected user</button>
    </fieldset>
    {busy ? <p role="status">Working…</p> : null}
  </section>;
}

export function HouseholdAdministration({ initial, csrfToken }: { initial: AdminHouseholdList; csrfToken: string }) {
  const [list, setList] = useState(initial);
  const [first, setFirst] = useState(0);
  const [household, setHousehold] = useState<AdminHousehold | null>(null);
  const [name, setName] = useState("");
  const [moduleIds, setModuleIds] = useState<string[]>([]);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const loadGeneration = useRef(0);
  const selectedId = useRef<string | null>(null);
  const [editorGeneration, setEditorGeneration] = useState(0);

  async function refresh(offset = first) {
    const data = await requestJson<AdminHouseholdList>(`/api/admin/households?first=${offset}`);
    setList(data); setFirst(offset);
  }
  async function open(id: string) {
    selectedId.current = id;
    const generation = ++loadGeneration.current;
    const selected = await requestJson<AdminHousehold>(`/api/admin/households/${id}`);
    if (generation === loadGeneration.current) {
      setHousehold(selected); setEditorGeneration(current => current + 1);
    }
  }
  async function create(event: React.FormEvent) {
    event.preventDefault();
    if (busyRef.current) return;
    busyRef.current = true; setBusy(true); setError(null); setNotice(null);
    try {
      const created = await requestJson<AdminHousehold>("/api/admin/households", { method: "POST", redirect: "error",
        headers: { "X-Monura-CSRF": csrfToken }, body: JSON.stringify({ name, moduleIds, reason }) });
      ++loadGeneration.current; selectedId.current = created.id;
      setHousehold(created); setEditorGeneration(current => current + 1); setName(""); setModuleIds([]); setReason("");
      setNotice(`Created ${created.name}. No users were assigned automatically.`);
      await refresh(0);
    } catch (caught) { setError(errorMessage(caught)); }
    finally { busyRef.current = false; setBusy(false); }
  }

  return <main className="admin-shell">
    <header className="admin-heading"><div><p className="eyebrow">Monura · Core</p><h1>Household administration</h1>
      <p>Manage households, create user accounts, and assign access.</p></div>
      <nav aria-label="Administration navigation"><a className="button" href="/">Home</a><a className="button" href="/households">Household selection</a><ThemeToggle /><a className="button" href="/auth/logout">Sign out</a></nav>
    </header>
    {error ? <p role="alert">{error}</p> : null}{notice ? <p role="status">{notice}</p> : null}
    <AdminUserCreation configured={Boolean(list.userCreationConfigured)} csrfToken={csrfToken} />
    <div className="admin-layout"><section className="admin-panel" aria-labelledby="household-list-heading">
      <h2 id="household-list-heading">Households</h2>
      <button className="button" onClick={() => void refresh().catch(caught => setError(errorMessage(caught)))}>Refresh list</button>
      {!list.households.length ? <p>No households on this page.</p> : <ul className="admin-record-list">{list.households.map(item => <li key={item.id}>
        <button className="button" onClick={() => { setError(null); setHousehold(null); void open(item.id).catch(caught => setError(errorMessage(caught))); }}>
          {item.name}{!item.active ? " — inactive" : ""}</button>
      </li>)}</ul>}
      <div className="admin-actions">{first > 0 ? <button className="button" onClick={() => void refresh(Math.max(0, first - 50)).catch(caught => setError(errorMessage(caught)))}>Previous households</button> : null}
        {list.next !== null ? <button className="button" onClick={() => void refresh(list.next!).catch(caught => setError(errorMessage(caught)))}>Next households</button> : null}</div>
      <h2>Create household</h2><form onSubmit={event => void create(event)}><fieldset disabled={busy} className="admin-fields">
        <label>New household name<input required maxLength={100} value={name} onChange={event => setName(event.target.value)} /></label>
        <ModuleChoices modules={list.modules} selected={moduleIds} onChange={setModuleIds} />
        <label>Reason for creation<input required maxLength={400} value={reason} onChange={event => setReason(event.target.value)} /></label>
        <button className="button button-primary" type="submit">Create household</button>
      </fieldset></form>
    </section>
    {household ? <HouseholdEditor key={`${household.id}:${editorGeneration}`} household={household} modules={list.modules}
      csrfToken={csrfToken} directoryConfigured={list.directoryConfigured} reload={async () => {
        if (selectedId.current === household.id) await open(household.id);
        await refresh();
      }} />
      : <section className="admin-panel"><h2>Select a household</h2><p>Open a household to manage its metadata and members. Opening it does not grant you access to its module data.</p></section>}
    </div>
  </main>;
}
