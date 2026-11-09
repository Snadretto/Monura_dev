import { test, expect } from "@playwright/test";
import { api, household } from "./recipes-helpers";

test("all 50 Swiss choices import explicitly and preserve an archived copy on exact replay", async ({page,browser}) => {
  const h = await household(browser,page,["recipes"],"Swiss Recipes only");
  try {
    const catalog = (await (await api(page.request,"/api/recipes/starter-recipes")).json()).catalog;
    expect(catalog.recipes).toHaveLength(50);
    expect(await (await api(page.request,"/api/planning/starter-recipes")).json()).toEqual({catalog});
    expect((await (await api(page.request,"/api/recipes")).json()).recipes).toEqual([]);
    const payload={catalog_version:1,template_ids:[catalog.recipes[0].id],resolutions:[]};
    const first = await api(page.request,"/api/recipes/starter-recipes","POST",payload); expect(first.status()).toBe(200);
    const result=(await first.json()).result; expect(result.added).toBe(1);
    expect((await api(page.request,`/api/recipes/${result.recipeIds[0]}`,"PATCH",{expected_revision:1,archived:true})).status()).toBe(200);
    const archived=(await (await api(page.request,`/api/recipes/${result.recipeIds[0]}`)).json()).recipe;
    const replay=await api(page.request,"/api/planning/starter-recipes","POST",payload); expect(replay.status()).toBe(200);
    expect((await replay.json()).result).toMatchObject({added:0,skipped:1});
    expect((await (await api(page.request,`/api/recipes/${result.recipeIds[0]}`)).json()).recipe).toEqual(archived);
    await page.goto("/#recipes"); await page.getByLabel("Show recipes").selectOption("true");
    await expect(page.getByRole("heading",{name:archived.title,exact:true})).toBeVisible();
    expect((await api(page.request,"/api/shopping-lists")).status()).toBe(404);
  } finally { await h.close(); }
});
