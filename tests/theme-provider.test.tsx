// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import React, { StrictMode } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ThemeProvider, ThemeToggle } from "@/components/theme-provider";

beforeEach(() => {
  localStorage.clear();
  delete document.documentElement.dataset.theme;
  vi.stubGlobal("matchMedia", vi.fn(() => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() })));
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); localStorage.clear(); delete document.documentElement.dataset.theme; });

it("retains the saved dark choice when Strict Mode replays initialization", () => {
  localStorage.setItem("monura-theme", "dark");
  const write = vi.spyOn(Storage.prototype, "setItem");
  render(<StrictMode><ThemeProvider><ThemeToggle /></ThemeProvider></StrictMode>);
  expect(document.documentElement).toHaveAttribute("data-theme", "dark");
  expect(screen.getByRole("button", { name: "Switch to light mode" })).toHaveAttribute("aria-pressed", "true");
  expect(localStorage.getItem("monura-theme")).toBe("dark");
  expect(write).not.toHaveBeenCalled();
});

it("applies the system preference to Core pages without storing a default", () => {
  vi.stubGlobal("matchMedia", vi.fn(() => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() })));
  render(<StrictMode><ThemeProvider><main>Core administration</main></ThemeProvider></StrictMode>);
  expect(document.documentElement).toHaveAttribute("data-theme", "dark");
  expect(localStorage.getItem("monura-theme")).toBeNull();
});

it("keeps a manual choice across a full remount", () => {
  const view = render(<ThemeProvider><ThemeToggle /></ThemeProvider>);
  fireEvent.click(screen.getByRole("button", { name: "Switch to dark mode" }));
  expect(localStorage.getItem("monura-theme")).toBe("dark");
  view.unmount();
  render(<StrictMode><ThemeProvider><ThemeToggle /></ThemeProvider></StrictMode>);
  expect(document.documentElement).toHaveAttribute("data-theme", "dark");
});

it("synchronizes another tab's appearance choice", () => {
  render(<ThemeProvider><ThemeToggle /></ThemeProvider>);
  localStorage.setItem("monura-theme", "dark");
  fireEvent(window, new StorageEvent("storage", { key: "monura-theme", newValue: "dark" }));
  expect(document.documentElement).toHaveAttribute("data-theme", "dark");
});

it("still changes appearance when browser storage is unavailable", () => {
  vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => { throw new Error("Storage unavailable"); });
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("Storage unavailable"); });
  render(<ThemeProvider><ThemeToggle /></ThemeProvider>);
  fireEvent.click(screen.getByRole("button", { name: "Switch to dark mode" }));
  expect(document.documentElement).toHaveAttribute("data-theme", "dark");
});
