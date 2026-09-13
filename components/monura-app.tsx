"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";

import { ModuleHost } from "@/components/modules/module-host";
import type { PantrySection } from "@/components/modules/pantry/pantry-app";
import { requestJson } from "@/lib/client/api-client";
import {
  getModuleSummaries,
  normalizeModuleId,
  type ShellModuleId
} from "@/lib/client/shell-navigation";
import type { EffectiveModuleManifest, ModuleId } from "@/lib/modules";
import type { SessionPayload, UserProfile } from "@/lib/types";

type MonuraAppProps = {
  initialUser: UserProfile;
  initialManifest: EffectiveModuleManifest;
};

function readStoredTheme(): "light" | "dark" | null {
  try {
    const value = window.localStorage.getItem("monura-theme");
    return value === "light" || value === "dark" ? value : null;
  } catch {
    return null;
  }
}

function getPreferredTheme(): "light" | "dark" {
  const storedTheme = readStoredTheme();
  if (storedTheme) {
    return storedTheme;
  }
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

function storeTheme(theme: "light" | "dark"): void {
  try {
    window.localStorage.setItem("monura-theme", theme);
  } catch {
    return;
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "Core metadata could not be refreshed.";
}

export function MonuraApp({ initialUser, initialManifest }: MonuraAppProps) {
  const [manifest, setManifest] = useState(initialManifest);
  const [session, setSession] = useState<SessionPayload>({
    authenticated: true,
    user: initialUser,
    logoutUrl: "/auth/logout"
  });
  const [activeModule, setActiveModuleState] = useState<ShellModuleId | null>(null);
  const [manifestReady, setManifestReady] = useState(false);
  const [navigationReady, setNavigationReady] = useState(false);
  const [pantrySection, setPantrySection] = useState<PantrySection>("inventory");
  const [pantryOpenItemRequest, setPantryOpenItemRequest] = useState<number | null>(null);
  const [theme, setTheme] = useState<"light" | "dark">("light");
  const [launcherOpen, setLauncherOpen] = useState(false);
  const [coreError, setCoreError] = useState<string | null>(null);

  const launcherButtonRef = useRef<HTMLButtonElement | null>(null);
  const launcherPanelRef = useRef<HTMLElement | null>(null);
  const profileRef = useRef<HTMLDetailsElement | null>(null);
  const nextPantryOpenItemRequestRef = useRef(0);
  const manifestKey = manifest.enabledModuleIds.join(",");
  const pantryEnabled = manifest.capabilities.includes("pantry.inventory");
  const extensionEnabled = manifest.extensions.some(
    (extension) => extension.id === "pantry-planning"
  );
  const modules = useMemo(
    () => getModuleSummaries(manifest.modules, extensionEnabled),
    [extensionEnabled, manifest.modules]
  );

  function replaceHash(moduleId: ShellModuleId): void {
    window.history.replaceState(
      null,
      "",
      `${window.location.pathname}${window.location.search}#${moduleId}`
    );
  }

  function setActiveModule(moduleId: string, options: { updateHash?: boolean } = {}): void {
    const requestedModuleId = String(moduleId || "").trim().toLowerCase();
    const normalizedModuleId = normalizeModuleId(moduleId, manifest.enabledModuleIds);
    if (normalizedModuleId === "pantry") {
      if (requestedModuleId === "zones") {
        setPantrySection("zones");
      } else if (requestedModuleId === "pantry" || requestedModuleId === "alerts") {
        setPantrySection("inventory");
      }
    }
    setActiveModuleState(normalizedModuleId);
    setLauncherOpen(false);
    if (options.updateHash !== false) {
      replaceHash(normalizedModuleId);
    }
  }

  function openPantrySection(section: PantrySection): void {
    setPantrySection(section);
    setActiveModuleState("pantry");
    setLauncherOpen(false);
    replaceHash("pantry");
  }

  function requestPantryItemEditor(): void {
    setPantrySection("inventory");
    nextPantryOpenItemRequestRef.current += 1;
    setPantryOpenItemRequest(nextPantryOpenItemRequestRef.current);
    setActiveModuleState("pantry");
    setLauncherOpen(false);
    replaceHash("pantry");
  }

  function acknowledgePantryOpenItemRequest(token: number): void {
    setPantryOpenItemRequest((current) => (current === token ? null : current));
  }

  useEffect(() => {
    setTheme(getPreferredTheme());
  }, []);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    storeTheme(theme);
  }, [theme]);

  useEffect(() => {
    if (!manifestReady) {
      return;
    }

    const synchronizeHash = () => {
      const requestedModuleId = window.location.hash.slice(1) || "home";
      const normalizedModuleId = normalizeModuleId(
        requestedModuleId,
        manifest.enabledModuleIds
      );
      if (normalizedModuleId === "pantry") {
        setPantrySection(
          requestedModuleId.toLowerCase() === "zones" ? "zones" : "inventory"
        );
      }
      setActiveModuleState(normalizedModuleId);
      setLauncherOpen(false);
      replaceHash(normalizedModuleId);
      setNavigationReady(true);
    };

    synchronizeHash();
    window.addEventListener("hashchange", synchronizeHash);
    return () => window.removeEventListener("hashchange", synchronizeHash);
  }, [manifestKey, manifestReady]);

  useEffect(() => {
    const controller = new AbortController();

    async function refreshSession(): Promise<string | null> {
      try {
        const payload = await requestJson<SessionPayload>("/api/session", {
          signal: controller.signal
        });
        if (!controller.signal.aborted) {
          setSession(payload);
        }
        return null;
      } catch (error) {
        return controller.signal.aborted ? null : errorMessage(error);
      }
    }

    async function refreshManifest(): Promise<string | null> {
      try {
        const payload = await requestJson<EffectiveModuleManifest>("/api/modules", {
          signal: controller.signal
        });
        if (!controller.signal.aborted) {
          setManifest(payload);
        }
        return null;
      } catch (error) {
        return controller.signal.aborted ? null : errorMessage(error);
      } finally {
        if (!controller.signal.aborted) {
          setManifestReady(true);
        }
      }
    }

    async function refreshCoreMetadata(): Promise<void> {
      const failures = (await Promise.all([refreshSession(), refreshManifest()])).filter(
        (message): message is string => Boolean(message)
      );
      if (!controller.signal.aborted) {
        setCoreError(failures.length ? failures.join(" ") : null);
      }
    }

    void refreshCoreMetadata();
    return () => controller.abort();
  }, []);

  useEffect(() => {
    const handleDocumentClick = (event: MouseEvent) => {
      const target = event.target as Node;
      if (profileRef.current?.open && !profileRef.current.contains(target)) {
        profileRef.current.open = false;
      }
      if (
        launcherOpen &&
        launcherPanelRef.current &&
        launcherButtonRef.current &&
        !launcherPanelRef.current.contains(target) &&
        !launcherButtonRef.current.contains(target)
      ) {
        setLauncherOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        if (launcherOpen) launcherButtonRef.current?.focus();
        if (profileRef.current?.open) {
          profileRef.current.open = false;
          profileRef.current.querySelector("summary")?.focus();
        }
        setLauncherOpen(false);
      }
    };

    document.addEventListener("click", handleDocumentClick);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("click", handleDocumentClick);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [launcherOpen]);

  useEffect(() => {
    if (launcherOpen) launcherPanelRef.current?.querySelector<HTMLButtonElement>("button")?.focus();
  }, [launcherOpen]);

  const activeSummary = modules.find((module) => module.id === activeModule);

  return (
    <>
      <main className="page-shell" data-shell-ready={navigationReady}>
        <a className="skip-link" href="#workspace">Skip to workspace</a>
        <header className="topbar">
          <div className="topbar-start">
            <button
              ref={launcherButtonRef}
              className="launcher-button"
              id="launcher-button"
              type="button"
              aria-label="Open module launcher"
              aria-expanded={launcherOpen}
              aria-controls="module-launcher"
              onClick={(event) => {
                event.stopPropagation();
                setLauncherOpen((current) => !current);
              }}
            >
              <span className="launcher-grid-icon" aria-hidden="true">
                {Array.from({ length: 9 }).map((_, index) => (
                  <span key={index}></span>
                ))}
              </span>
            </button>

            <div className="brand-lockup">
              <span className="brand-mark">
                <img
                  className="brand-mark-image brand-mark-image-dark"
                  src="/assets/monura_icon_dark.svg"
                  alt="Monura logo"
                />
                <img
                  className="brand-mark-image brand-mark-image-light"
                  src="/assets/monura_icon_light.svg"
                  alt="Monura logo"
                />
              </span>
              <div className="brand-copy">
                <p className="eyebrow">Monura</p>
                <p className="brand-caption">
                  {activeSummary?.label || "Home"}
                </p>
              </div>
            </div>
          </div>

          <nav className="module-pills" aria-label="Modules">
            {modules.map((module) => (
              <button
                className={`module-pill${module.id === activeModule ? " is-active" : ""}`}
                key={module.id}
                type="button"
                aria-current={module.id === activeModule ? "page" : undefined}
                onClick={() => setActiveModule(module.id)}
              >
                {module.label}
              </button>
            ))}
          </nav>

          <div className="topbar-actions">
            {pantryEnabled && activeModule === "pantry" ? (
              <button className="button button-outline shell-pantry-action" type="button" onClick={requestPantryItemEditor}>Add pantry item</button>
            ) : null}
            <details className="profile-menu" ref={profileRef}>
              <summary aria-label="Account and appearance"><span className="profile-avatar" aria-hidden="true">{(session.user.displayName || session.user.username).slice(0, 1).toUpperCase()}</span><span className="profile-label">Account</span><span aria-hidden="true">⌄</span></summary>
              <div className="profile-popover">
            <div className="session-summary" aria-live="polite">
              <span>Signed in</span>
              <strong>{session.user.displayName || session.user.username}</strong>
            </div>
            <a className="button button-outline" href={session.logoutUrl}>
              Sign out
            </a>
            <button
              className="theme-toggle"
              type="button"
              aria-label={`Switch to ${theme === "dark" ? "light" : "dark"} mode`}
              aria-pressed={theme === "dark"}
              title={`Switch to ${theme === "dark" ? "light" : "dark"} mode`}
              onClick={() => setTheme((current) => (current === "dark" ? "light" : "dark"))}
            >
              <span>{theme === "dark" ? "Dark mode" : "Light mode"}</span>
            </button>
              </div>
            </details>
          </div>
        </header>

        {coreError ? (
          <article className="empty-state shell-status" role="status">
            <strong>Core metadata refresh failed.</strong>
            <p>{coreError} The secure server-rendered module manifest remains active.</p>
          </article>
        ) : null}

        <section
          ref={launcherPanelRef}
          id="module-launcher"
          className={`launcher-panel${launcherOpen ? "" : " hidden"}`}
          aria-label="Module launcher"
        >
          <div className="panel-heading">
            <div>
              <p className="panel-kicker">Module switcher</p>
              <h2>Open a workspace</h2>
            </div>
            <span className="panel-badge">{modules.length} destinations</span>
          </div>
          <div className="launcher-grid">
            {modules.map((module) => (
              <article
                className={`launcher-card${module.id === activeModule ? " is-active" : ""}`}
                key={module.id}
              >
                <div className="module-card-top">
                  <span className="module-symbol">{module.symbol}</span>
                  <span className="panel-badge">{module.badge}</span>
                </div>
                <div>
                  <span className="module-label">{module.caption}</span>
                  <h3>{module.label}</h3>
                  <p>{module.description}</p>
                </div>
                <div className="module-card-meta">
                  {module.meta.map((entry) => (
                    <span key={entry}>{entry}</span>
                  ))}
                </div>
                <button
                  className="module-jump"
                  type="button"
                  onClick={() => setActiveModule(module.id)}
                >
                  {module.id === activeModule
                    ? "Current module"
                    : module.id === "home"
                      ? "Go home"
                      : "Open module"}
                </button>
              </article>
            ))}
          </div>
        </section>

        <div id="workspace" tabIndex={-1}>
        {!navigationReady ? (
          <section className="module-view" data-module-loading="navigation">
            <article className="empty-state" aria-live="polite">
              <strong>Opening Monura...</strong>
              <p>The enabled workspace is being resolved.</p>
            </article>
          </section>
        ) : activeModule === "home" ? (
          <section className="module-view" data-module="home">
            <header className="workspace-welcome">
              <p className="eyebrow">Your household, organised</p>
              <h1>Welcome to Monura</h1>
              <p>Choose a workspace to get started.</p>
            </header>
            <section className="module-card-grid" aria-label="Available modules">
              {modules
                .filter((module) => module.id !== "home")
                .map((module) => (
                  <article className="module-card" key={module.id}>
                    <div className="module-card-top">
                      <span className="module-symbol">{module.symbol}</span>
                    </div>
                    <div>
                      <span className="module-label">{module.caption}</span>
                      <h2>{module.label}</h2>
                      <p>{module.description}</p>
                    </div>
                    <button
                      className="module-jump"
                      type="button"
                      onClick={() => setActiveModule(module.id)}
                    >
                      Open module
                    </button>
                  </article>
                ))}
            </section>
          </section>
        ) : activeModule ? (
          <ModuleHost
            activeModule={activeModule as ModuleId}
            initialUser={session.user}
            manifest={manifest}
            pantrySection={pantrySection}
            pantryOpenItemRequest={pantryOpenItemRequest}
            onPantryOpenItemRequestHandled={acknowledgePantryOpenItemRequest}
            onPantrySectionChange={openPantrySection}
          />
        ) : null}
        </div>
      </main>
    </>
  );
}
