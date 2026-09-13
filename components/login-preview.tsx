"use client";

import { useEffect, useState } from "react";
import type { AuthConfigPayload } from "@/lib/types";

function readNextPath(): string {
  const next = new URLSearchParams(window.location.search).get("next") || "/";
  if (!next.startsWith("/") || next.startsWith("//") || next.startsWith("/auth/")) return "/";
  return next;
}

export function LoginPreview() {
  const [theme, setTheme] = useState<"light" | "dark">("light");
  const [action, setAction] = useState({ href: "/auth/login", label: "Sign in" });
  const [signedIn, setSignedIn] = useState(false);
  const [status, setStatus] = useState({ title: "Getting ready…", detail: "Opening the sign-in page.", error: false });

  useEffect(() => {
    let preferred: "light" | "dark" = window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
    try {
      const stored = window.localStorage.getItem("monura-theme");
      if (stored === "light" || stored === "dark") preferred = stored;
    } catch { /* The interface also works without local storage. */ }
    setTheme(preferred);
    const controller = new AbortController();
    const params = new URLSearchParams(window.location.search);
    if (params.get("error")) setStatus({ title: "Sign-in was not completed.", detail: "Please try again. If the problem continues, contact your Monura administrator.", error: true });
    else if (params.get("logout")) setStatus({ title: "You are signed out.", detail: "Sign in again whenever you are ready.", error: false });

    async function initialize() {
      try {
        const response = await fetch("/api/auth-config", { cache: "no-store", signal: controller.signal });
        if (!response.ok) throw new Error("Configuration unavailable");
        const config = await response.json() as AuthConfigPayload;
        if (controller.signal.aborted) return;
        const next = readNextPath();
        if (config.authenticated && config.user) {
          setSignedIn(true);
          setAction({ href: next, label: "Open Monura" });
          setStatus({ title: `Welcome back, ${config.user.displayName || config.user.username}.`, detail: "Your workspace is ready.", error: false });
          return;
        }
        const loginUrl = new URL(config.loginUrl || "/auth/login", window.location.origin);
        loginUrl.searchParams.set("next", next);
        setAction({ href: loginUrl.toString(), label: "Sign in" });
        if (!params.get("error") && !params.get("logout")) window.location.replace(loginUrl.toString());
      } catch {
        if (!controller.signal.aborted) setStatus({ title: "Sign-in is temporarily unavailable.", detail: "Please try again shortly. If the problem continues, contact your Monura administrator.", error: true });
      }
    }
    void initialize();
    return () => controller.abort();
  }, []);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try { window.localStorage.setItem("monura-theme", theme); } catch { /* Optional preference. */ }
  }, [theme]);

  return <main className="auth-shell auth-compact">
    <section className="auth-form-panel" aria-labelledby="login-heading">
      <div className="auth-topbar">
        <div className="brand-lockup">
          <span className="brand-mark">
            <img className="brand-mark-image brand-mark-image-dark" src="/assets/monura_icon_dark.svg" alt="Monura logo" />
            <img className="brand-mark-image brand-mark-image-light" src="/assets/monura_icon_light.svg" alt="Monura logo" />
          </span>
          <p className="eyebrow">Monura</p>
        </div>
        <button className="theme-toggle" type="button" aria-label={`Switch to ${theme === "dark" ? "light" : "dark"} mode`} aria-pressed={theme === "dark"} onClick={() => setTheme(theme === "dark" ? "light" : "dark")}>
          {theme === "dark" ? "Light mode" : "Dark mode"}
        </button>
      </div>
      <h1 id="login-heading">Welcome to Monura</h1>
      <p className="auth-intro">Your household, organised.</p>
      <div className="auth-login-status" role={status.error ? "alert" : "status"}>
        <h2>{status.title}</h2><p>{status.detail}</p>
      </div>
      <a className="button button-primary auth-submit-link" href={action.href}>{action.label}</a>
      {signedIn ? <a className="auth-signout" href="/auth/logout">Sign out</a> : null}
    </section>
  </main>;
}
