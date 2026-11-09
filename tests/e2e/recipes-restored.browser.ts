import { readFile } from "node:fs/promises";
import path from "node:path";
import { test, expect } from "@playwright/test";
import { api, fixture, login, shoppingList } from "./recipes-helpers";

test("restored real realm authenticates again and retains Recipes identities and confirmed Planning history", async ({page,browser},info) => {
  const saved=JSON.parse(await readFile(path.join(process.env.MONURA_E2E_ARTIFACTS!,`restore-expected-${info.project.name}.json`),"utf8"));
  const context=await browser.newContext({baseURL:fixture.baseURL}), admin=await context.newPage();
  try {
    await login(admin,"admin");
    const current=await (await api(admin.request,`/api/admin/households/${saved.household.id}`)).json();
    expect(current.moduleIds).toEqual(["pantry","planning","recipes"]);
    expect((await api(admin.request,`/api/admin/households/${current.id}/activation`,"PATCH",{active:true,revision:current.revision,reason:"Synthetic restored-realm acceptance"})).status()).toBe(200);
    await login(page,"both",current.name);
    expect((await (await api(page.request,`/api/recipes/${saved.recipe.id}`)).json()).recipe).toEqual(saved.recipe);
    const ingredient=(await (await api(page.request,`/api/recipes/ingredients/${saved.ingredientId}`)).json()).ingredient;
    expect(ingredient).toMatchObject({pantryStandardItemId:saved.standard.id,pantryReferenceId:saved.standard.referenceId});
    expect((await shoppingList(page.request,saved.confirmation.shoppingListId)).items).toEqual(saved.items);
    // Immutable receipt scope does not turn a fresh post-restart session into the
    // original preview context. This refusal must make no shopping mutation.
    expect((await api(page.request,`/api/planning/procurement-runs/${saved.confirmation.runId}/confirm`,"POST",saved.payload)).status()).toBe(409);
    expect((await shoppingList(page.request,saved.confirmation.shoppingListId)).items).toEqual(saved.items);
    await page.goto("/#recipes"); await expect(page.getByRole("heading",{name:saved.recipe.title,exact:true})).toBeVisible();
    await info.attach("restored-real-recipes",{body:await page.screenshot(),contentType:"image/png"});
  } finally { await context.close(); }
});
