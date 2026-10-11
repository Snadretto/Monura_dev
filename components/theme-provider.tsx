"use client";

import React, { createContext, useContext, useEffect, useState } from "react";

type Theme = "light" | "dark";
const ThemeContext = createContext<{ theme: Theme; setTheme: (theme: Theme) => void } | null>(null);

function storedTheme(): Theme | null {
  try {
    const value = window.localStorage.getItem("monura-theme");
    return value === "light" || value === "dark" ? value : null;
  } catch { return null; }
}

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [theme, setThemeState] = useState<Theme | null>(null);

  useEffect(() => {
    const preferred = window.matchMedia("(prefers-color-scheme: dark)");
    const restore = () => setThemeState(storedTheme() ?? (preferred.matches ? "dark" : "light"));
    const storage = (event: StorageEvent) => {
      if (event.key === "monura-theme" || event.key === null) restore();
    };
    restore();
    preferred.addEventListener("change", restore);
    window.addEventListener("storage", storage);
    return () => {
      preferred.removeEventListener("change", restore);
      window.removeEventListener("storage", storage);
    };
  }, []);

  useEffect(() => {
    // The initial render has no resolved preference. Never persist its light
    // fallback over a stored choice when React replays mount effects.
    if (theme) document.documentElement.dataset.theme = theme;
  }, [theme]);

  function setTheme(value: Theme) {
    try { window.localStorage.setItem("monura-theme", value); } catch { /* The current tab still works without storage. */ }
    setThemeState(value);
  }

  return <ThemeContext.Provider value={{ theme: theme ?? "light", setTheme }}>{children}</ThemeContext.Provider>;
}

export function useTheme() {
  const context = useContext(ThemeContext);
  if (!context) throw new Error("Theme controls require ThemeProvider.");
  return context;
}

export function ThemeToggle() {
  const { theme, setTheme } = useTheme();
  return <button className="theme-toggle" type="button"
    aria-label={`Switch to ${theme === "dark" ? "light" : "dark"} mode`}
    aria-pressed={theme === "dark"}
    title={`Switch to ${theme === "dark" ? "light" : "dark"} mode`}
    onClick={() => setTheme(theme === "dark" ? "light" : "dark")}>
    <span>{theme === "dark" ? "Dark mode" : "Light mode"}</span>
  </button>;
}
