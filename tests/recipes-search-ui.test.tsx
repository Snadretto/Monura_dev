// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import React from "react";
import { act, cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { RecipeSourceSearch } from "@/components/modules/recipes/recipe-source-search";
import { RecipeBook } from "@/components/modules/recipes/recipe-book";
import { requestJson } from "@/lib/client/api-client";
import type { RecipeSearchResponse } from "@/lib/recipe-search";

const url = "https://www.bettybossi.ch/de/rezepte/rezept/synthetic-roast-12345678/";
const result: RecipeSearchResponse = { provider: "betty-bossi", engine: "brave", status: "ok", results: [{ title: "Synthetic roast", url }] };
afterEach(() => { cleanup(); vi.restoreAllMocks(); });
async function submit() {
  const user = userEvent.setup();
  await user.type(screen.getByLabelText("Betty Bossi search"), "Schweinebraten");
  await user.click(screen.getByRole("checkbox", { name: /I agree to follow/ }));
  await user.click(screen.getByRole("button", { name: "Find Betty Bossi recipes" }));
}
it("searches only on explicit submission with agreement, safely renders titles, and hands off the selected URL", async () => {
  const api = vi.fn().mockResolvedValue({ search: { ...result, results: [{ title: "<script>unsafe()</script>", url }] } });
  const select = vi.fn();
  render(<RecipeSourceSearch open disabled={false} apiClient={api as typeof requestJson} onSelect={select} />);
  expect(api).not.toHaveBeenCalled(); expect(screen.getByRole("button", { name: "Find Betty Bossi recipes" })).toBeDisabled();
  await submit();
  expect(await screen.findByText("<script>unsafe()</script>")).toBeVisible();
  expect(document.querySelector("script")).toBeNull();
  expect(api.mock.calls[0][0]).toBe("/api/recipes/sources/search");
  expect(JSON.parse(api.mock.calls[0][1].body)).toEqual({ provider: "betty-bossi", query: "Schweinebraten", terms_accepted: true });
  await userEvent.click(screen.getByRole("button", { name: "Use recipe link" }));
  expect(select).toHaveBeenCalledWith(url); expect(screen.queryByText("<script>unsafe()</script>")).not.toBeInTheDocument();
  expect(screen.getByText("POWERED BY BRAVE")).toHaveAttribute("rel", "noopener noreferrer");
});
it.each(["unavailable", "rate_limited", "error", "busy"] as const)("shows isolated %s feedback and keeps URL selection available", async status => {
  const api = vi.fn().mockResolvedValue({ search: { ...result, status, results: [], message: "Synthetic provider problem" } });
  render(<RecipeSourceSearch open disabled={false} apiClient={api as typeof requestJson} onSelect={vi.fn()} />);
  await submit(); expect(await screen.findByRole("alert")).toHaveTextContent("Synthetic provider problem");
  expect(screen.getByLabelText("Betty Bossi search")).toBeEnabled(); expect(screen.getByRole("alert")).toHaveFocus();
});
it("ignores foreign result links even in a malformed client response and explains empty results", async () => {
  const api = vi.fn().mockResolvedValue({ search: { ...result, results: [{ title: "Other source", url: "https://evil.example/" }] } });
  render(<RecipeSourceSearch open disabled={false} apiClient={api as typeof requestJson} onSelect={vi.fn()} />);
  await submit(); expect(await screen.findByRole("status")).toHaveTextContent("No indexed Betty Bossi recipes found");
  expect(screen.queryByRole("link", { name: "View source" })).not.toBeInTheDocument();
});
it("aborts on close/unmount and ignores late results", async () => {
  let finish!: (value: unknown) => void; let signal!: AbortSignal;
  const api = vi.fn((_path,init) => { signal = init.signal; return new Promise(resolve => { finish = resolve; }); });
  const view = render(<RecipeSourceSearch open disabled={false} apiClient={api as typeof requestJson} onSelect={vi.fn()} />);
  await submit(); view.unmount(); expect(signal.aborted).toBe(true);
  await act(async () => finish({ search: result })); expect(screen.queryByText("Synthetic roast")).not.toBeInTheDocument();
});
it("cancels a superseded query and ignores its late response", async () => {
  let finish!: (value: unknown) => void; let signal!: AbortSignal;
  const api = vi.fn((_path,init) => { signal = init.signal; return new Promise(resolve => { finish = resolve; }); });
  render(<RecipeSourceSearch open disabled={false} apiClient={api as typeof requestJson} onSelect={vi.fn()} />);
  await submit(); await userEvent.type(screen.getByLabelText("Betty Bossi search"), " extra"); expect(signal.aborted).toBe(true);
  await act(async () => finish({ search: result })); expect(screen.queryByText("Synthetic roast")).not.toBeInTheDocument();
});
it("hands off to the existing importer while preserving a draft until explicit replacement; search never saves", async () => {
  const calls: string[] = [];
  const api = vi.fn(async (path: string) => {
    calls.push(path);
    if (path.startsWith("/api/recipes?")) return { recipes: [] };
    if (path === "/api/recipes/ingredients") return { ingredients: [] };
    if (path === "/api/recipes/sources/search") return { search: result };
    if (path === "/api/recipes/import") return { preview: { sourceUrl: url, warnings: [], recipes: [{ title: "Existing draft", baseServings: "4", instructions: "Synthetic instructions", attribution: "Synthetic source", warnings: [], ingredients: [] }] } };
    throw new Error(`Unexpected ${path}`);
  });
  render(<RecipeBook apiClient={api as typeof requestJson} />);
  await userEvent.click(screen.getByRole("button", { name: "Search Betty Bossi" }));
  await userEvent.type(screen.getByLabelText("Recipe page URL"), url);
  await userEvent.click(screen.getByRole("button", { name: "Read recipe source" }));
  await screen.findByDisplayValue("Existing draft");
  await submit(); await screen.findByText("Synthetic roast");
  await userEvent.click(screen.getByRole("button", { name: "Use recipe link" }));
  expect(screen.getByLabelText("Recipe title")).toHaveValue("Existing draft");
  expect(screen.getByLabelText("Recipe page URL")).toHaveValue(url);
  const confirm = vi.spyOn(window,"confirm").mockReturnValue(false);
  await userEvent.click(screen.getByRole("button", { name: "Read recipe source" })); expect(confirm).toHaveBeenCalled();
  expect(calls.filter(path => path === "/api/recipes/import")).toHaveLength(1);
  expect(calls).not.toContain("/api/recipes/import/confirm");
  const dialog = within(screen.getByRole("dialog")); await userEvent.click(dialog.getByRole("button", { name: "Close import" }));
  await userEvent.click(screen.getByRole("button", { name: "Resume URL import" }));
  expect(screen.getByLabelText("Recipe title")).toHaveValue("Existing draft");
  expect(screen.queryByText("Synthetic roast")).not.toBeInTheDocument();
});
