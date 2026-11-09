import { test, expect } from "@playwright/test";
import { api, household } from "./recipes-helpers";

test("Recipes-only source imports reject private transport and require review before owning save", async ({page,browser}) => {
  const h = await household(browser,page,["recipes"],"Source Recipes only");
  try {
    for (const path of ["/api/recipes/import","/api/planning/recipe-import"]) {
      expect((await api(page.request,path,"POST",{url:"http://127.0.0.1/private"})).status()).toBe(400);
    }
    expect((await (await api(page.request,"/api/recipes")).json()).recipes).toEqual([]);
    // Synthetic user-reviewed source DTO; no external provider or fetch mock.
    const payload={reviewed:false,title:"Reviewed source meal",base_servings:"2",instructions:"Cook and serve.",source_url:"https://www.bettybossi.ch/de/rezept/synthetic-reviewed/",attribution:"Synthetic acceptance fixture",ingredients:[{name:"Source rice",preferred_unit:"g",quantity:"100",unit:"g"}]};
    expect((await api(page.request,"/api/recipes/import/confirm","POST",payload)).status()).toBe(400);
    expect((await (await api(page.request,"/api/recipes")).json()).recipes).toEqual([]);
    const saved=await api(page.request,"/api/planning/recipe-import/confirm","POST",{...payload,reviewed:true});
    expect(saved.status()).toBe(201); const recipe=(await saved.json()).recipe;
    expect((await (await api(page.request,`/api/recipes/${recipe.id}`)).json()).recipe).toEqual(recipe);
    await page.goto("/#recipes"); await expect(page.getByRole("heading",{name:payload.title,exact:true})).toBeVisible();
    expect((await api(page.request,"/api/shopping-lists")).status()).toBe(404);
  } finally { await h.close(); }
});
