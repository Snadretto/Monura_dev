import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { HouseholdContext } from "@/lib/server/households/context";
const mocks = vi.hoisted(() => ({ fetch: vi.fn(), operation: vi.fn((_context, _module, work: () => Promise<unknown>) => work()) }));
vi.mock("@/lib/server/households/context", () => ({ withHouseholdOperation: mocks.operation }));
vi.mock("@/lib/server/recipe-sources/brave-search", async importOriginal => {
  const original = await importOriginal<typeof import("@/lib/server/recipe-sources/brave-search")>();
  return { ...original, fetchBettyBossiSearch: mocks.fetch };
});
const context = {} as HouseholdContext;
const input = { provider: "betty-bossi", query: "Schweinebraten", terms_accepted: true };
let search: typeof import("@/lib/server/modules/recipes/source-search-service").searchRecipeSource;
beforeEach(async () => {
  vi.resetModules(); vi.clearAllMocks(); vi.useFakeTimers(); vi.setSystemTime(new Date("2026-12-06T12:00:00Z"));
  vi.stubEnv("MONURA_RECIPE_SEARCH_ENABLED", "true"); vi.stubEnv("MONURA_RECIPE_SEARCH_BRAVE_API_KEY", "synthetic-key"); vi.stubEnv("MONURA_RECIPE_SEARCH_MONTHLY_LIMIT", "500");
  search = (await import("@/lib/server/modules/recipes/source-search-service")).searchRecipeSource;
  mocks.fetch.mockResolvedValue([]);
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); });
it("uses the owning operation and forwards only explicit search text/key/signal", async () => {
  const signal = new AbortController().signal;
  expect(await search(context, input, signal)).toMatchObject({ provider: "betty-bossi", engine: "brave", status: "ok", results: [] });
  expect(mocks.operation).toHaveBeenCalledWith(context, "recipes", expect.any(Function));
  expect(mocks.fetch).toHaveBeenCalledWith("Schweinebraten", "synthetic-key", signal);
});
it.each([{ ...input, pantry: ["Eggs"] }, { ...input, household_id: "private" }, { ...input, provider: "migusto" },
  { ...input, terms_accepted: false }, { ...input, query: "site:evil.example" }, { ...input, query: "" }, { ...input, query: "x".repeat(121) }])("rejects unapproved input before the provider call %j", async payload => {
  await expect(search(context, payload)).rejects.toThrow(); expect(mocks.fetch).not.toHaveBeenCalled();
});
it.each([["MONURA_RECIPE_SEARCH_ENABLED", "false"], ["MONURA_RECIPE_SEARCH_BRAVE_API_KEY", ""], ["MONURA_RECIPE_SEARCH_BRAVE_API_KEY", "invalid\nheader"],
  ["MONURA_RECIPE_SEARCH_MONTHLY_LIMIT", "0"], ["MONURA_RECIPE_SEARCH_MONTHLY_LIMIT", "1.5"]])("isolates missing or invalid configuration %s", async (key,value) => {
  vi.stubEnv(key,value); expect((await search(context,input)).status).toBe("unavailable"); expect(mocks.fetch).not.toHaveBeenCalled();
});
it("enforces local request spacing and the monthly per-process budget, then resets next UTC month", async () => {
  vi.stubEnv("MONURA_RECIPE_SEARCH_MONTHLY_LIMIT", "2");
  expect((await search(context,input)).status).toBe("ok");
  expect((await search(context,input)).status).toBe("busy");
  vi.advanceTimersByTime(1001); expect((await search(context,input)).status).toBe("ok");
  vi.advanceTimersByTime(1001); expect((await search(context,input)).status).toBe("rate_limited");
  vi.setSystemTime(new Date("2027-01-01T00:00:00Z")); expect((await search(context,input)).status).toBe("ok");
  expect(mocks.fetch).toHaveBeenCalledTimes(3);
});
it("admits at most two concurrent calls and releases slots after failure", async () => {
  let finish!: () => void;
  mocks.fetch.mockImplementation(() => new Promise(resolve => { finish = () => resolve([]); }));
  const first = search(context,input); const finishFirst = finish;
  vi.advanceTimersByTime(1001); const second = search(context,input);
  vi.advanceTimersByTime(1001); expect((await search(context,input)).status).toBe("busy");
  finishFirst(); finish(); await Promise.all([first,second]);
  mocks.fetch.mockRejectedValue(new Error("secret-provider-body"));
  const result = await search(context,input); expect(result.status).toBe("error"); expect(JSON.stringify(result)).not.toContain("secret");
  vi.advanceTimersByTime(1001); mocks.fetch.mockResolvedValue([]); expect((await search(context,input)).status).toBe("ok");
});
it("honors upstream rate-limit cooldown without retries", async () => {
  const { RecipeSearchProviderError } = await import("@/lib/server/recipe-sources/brave-search");
  mocks.fetch.mockRejectedValueOnce(new RecipeSearchProviderError("rate_limited",60_000));
  expect((await search(context,input)).status).toBe("rate_limited");
  vi.advanceTimersByTime(2000); expect((await search(context,input)).status).toBe("busy");
  vi.advanceTimersByTime(60_000); expect((await search(context,input)).status).toBe("ok");
  expect(mocks.fetch).toHaveBeenCalledTimes(2);
});
it("does not start cancelled work", async () => {
  await expect(search(context,input,AbortSignal.abort(new Error("cancelled")))).rejects.toThrow("cancelled"); expect(mocks.fetch).not.toHaveBeenCalled();
});
