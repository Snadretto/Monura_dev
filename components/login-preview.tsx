"use client";

import { useEffect, useState } from "react";

import type { AuthConfigPayload } from "@/lib/types";

type StatusState = {
  tone: "success" | "warning" | "progress" | "calm";
  kicker: string;
  title: string;
  detail: string;
};

function readNextPath(): string {
  const params = new URLSearchParams(window.location.search);
  const next = params.get("next") || "/";
  if (!next.startsWith("/") || next.startsWith("//") || next.startsWith("/auth/")) {
    return "/";
  }
  return next;
}

function readStoredTheme(): "light" | "dark" | null {
  try {
    const value = window.localStorage.getItem("monura-theme");
    return value === "light" || value === "dark" ? value : null;
  } catch {
    return null;
  }
}

function getPreferredTheme(): "light" | "dark" {
  return readStoredTheme() || (window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
}

function shouldAutoRedirect(): boolean {
  const params = new URLSearchParams(window.location.search);
  return !params.get("error") && !params.get("logout");
}

function describeRedirectState(): StatusState {
  const params = new URLSearchParams(window.location.search);
  const error = params.get("error");
  const logout = params.get("logout");

  if (error) {
    return {
      tone: "warning",
      kicker: "Authentication",
      title: "Keycloak returned an authentication error.",
      detail: `The login flow redirected back with "${error}". Check the realm client and redirect URI configuration.`
    };
  }

  if (logout) {
    return {
      tone: "calm",
      kicker: "Session",
      title: "Signed out of the Monura application session.",
      detail: "Use the login action to start a new Keycloak sign-in flow."
    };
  }

  return {
    tone: "progress",
    kicker: "Redirect",
    title: "Forwarding to the live Keycloak login form.",
    detail: "You will enter your username and password on the next screen. If the redirect does not happen, use the secure login action."
  };
}

export function LoginPreview() {
  const [theme, setTheme] = useState<"light" | "dark">("light");
  const [realmBadge, setRealmBadge] = useState("Realm: monura");
  const [clientBadge, setClientBadge] = useState("Client: monura-web");
  const [primaryAction, setPrimaryAction] = useState({ href: "/auth/login", label: "Continue to secure login" });
  const [secondaryAction, setSecondaryAction] = useState({ href: "/auth/login", label: "Open live login form" });
  const [status, setStatus] = useState<StatusState>({
    tone: "progress",
    kicker: "Redirect",
    title: "Preparing the Keycloak sign-in screen.",
    detail: "Loading the current login configuration."
  });

  useEffect(() => {
    const preferredTheme = getPreferredTheme();
    setTheme(preferredTheme);
    document.documentElement.dataset.theme = preferredTheme;
    setStatus(describeRedirectState());

    async function initialize() {
      try {
        const response = await fetch("/api/auth-config", { cache: "no-store" });
        if (!response.ok) {
          throw new Error("Could not load the Keycloak login configuration.");
        }

        const config = (await response.json()) as AuthConfigPayload;
        const nextPath = readNextPath();
        const loginUrl = new URL(config.loginUrl || "/auth/login", window.location.origin);
        loginUrl.searchParams.set("next", nextPath);

        setRealmBadge(`Realm: ${config.realm || "monura"}`);
        setClientBadge(`Client: ${config.clientId || "monura-web"}`);

        if (config.authenticated && config.user) {
          setPrimaryAction({
            label: "Open protected app",
            href: nextPath
          });
          setSecondaryAction({
            label: "Sign out",
            href: config.logoutUrl || "/auth/logout"
          });
          setStatus({
            tone: "success",
            kicker: "Session",
            title: `Signed in as ${config.user.displayName || config.user.username}.`,
            detail: "The Monura app shell and its enabled modules are protected by the current login session."
          });
          return;
        }

        setPrimaryAction({
          label: "Open Keycloak login",
          href: loginUrl.toString()
        });
        setSecondaryAction({
          label: "Retry secure login",
          href: loginUrl.toString()
        });

        if (shouldAutoRedirect()) {
          window.location.replace(loginUrl.toString());
        }
      } catch (error) {
        setStatus({
          tone: "warning",
          kicker: "Configuration",
          title: "The login preview could not load its Keycloak settings.",
          detail: error instanceof Error ? error.message : "Configuration failed."
        });
      }
    }

    void initialize();
  }, []);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try {
      window.localStorage.setItem("monura-theme", theme);
    } catch {
      return;
    }
  }, [theme]);

  return (
    <>
      <div className="ambient ambient-a"></div>
      <div className="ambient ambient-b"></div>

      <main className="auth-shell">
        <section className="auth-layout">
          <article className="auth-hero-panel">
            <div className="auth-topbar">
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
                  <p className="brand-caption">Secure sign-in</p>
                </div>
              </div>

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

            <div className="auth-hero-copy">
              <p className="eyebrow">Identity</p>
              <h1>Sign in to Monura with the mounted Keycloak login.</h1>
              <p className="hero-text">
                This route now forwards directly into the real Keycloak login form. Monura stays
                locked until that sign-in flow completes and the backend creates an application
                session.
              </p>

              <div className="auth-chip-row">
                <span className="mini-chip fresh">{realmBadge}</span>
                <span className="mini-chip calm">{clientBadge}</span>
              </div>

              <div className="hero-actions">
                <a className="button button-primary" href={primaryAction.href}>
                  {primaryAction.label}
                </a>
                <a className="button button-outline" href="/">
                  Back to Monura
                </a>
              </div>
            </div>

            <article className="auth-status-card" data-tone={status.tone}>
              <p className="panel-kicker">{status.kicker}</p>
              <h2>{status.title}</h2>
              <p>{status.detail}</p>
            </article>
          </article>

          <section className="auth-form-panel">
            <div className="panel-heading">
              <div>
                <p className="panel-kicker">Flow</p>
                <h2>How sign-in works</h2>
              </div>
              <span className="panel-badge">Keycloak theme</span>
            </div>

            <div className="auth-steps">
              <article className="auth-step-card">
                <strong>1. Open Keycloak</strong>
                <p>The button on this page starts the OAuth login flow and opens the live mounted form.</p>
              </article>
              <article className="auth-step-card">
                <strong>2. Enter credentials</strong>
                <p>Use the actual Keycloak screen to enter your username and password.</p>
              </article>
              <article className="auth-step-card">
                <strong>3. Return to Monura</strong>
                <p>After sign-in, Monura creates the session cookie that unlocks the protected app.</p>
              </article>
            </div>

            <a className="button button-primary auth-submit-link" href={secondaryAction.href}>
              {secondaryAction.label}
            </a>

            <p className="auth-panel-note">
              Use the account provided by your Monura administrator.
            </p>
          </section>

          <aside className="auth-side-panel">
            <div className="panel-heading">
              <div>
                <p className="panel-kicker">Setup</p>
                <h2>Local auth wiring</h2>
              </div>
            </div>

            <div className="auth-feature-list">
              <article className="auth-feature-card">
                <strong>Docker service</strong>
                <p>
                  Keycloak runs behind the `keycloak.snadro.ddns.net` hostname with an imported `monura`
                  realm and a mounted theme.
                </p>
              </article>
              <article className="auth-feature-card">
                <strong>Website route</strong>
                <p>The Monura app uses `/login` as the entry route, then forwards into Keycloak.</p>
              </article>
              <article className="auth-feature-card">
                <strong>Redirect target</strong>
                <p>
                  Successful Keycloak redirects land on the callback route, which creates the session
                  that unlocks Monura.
                </p>
              </article>
            </div>
          </aside>
        </section>
      </main>
    </>
  );
}
