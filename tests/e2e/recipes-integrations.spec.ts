import { test, expect } from "@playwright/test";
import { api, household, shoppingList } from "./recipes-helpers";
import { writeFile } from "node:fs/promises";
import path from "node:path";

for (const modules of [["recipes"],["planning"],["recipes","pantry"],["recipes","planning"],["pantry","planning"],["pantry","planning","recipes"]]) {
  test(`actual module matrix ${modules.join("+")} mounts only authorized owning requests`, async ({page,browser}) => {
    const h = await household(browser,page,modules,"Matrix");
    try {
      const calls: string[] = [];
      page.on("request",r=>{const p=new URL(r.url()).pathname;if(p.startsWith("/api/"))calls.push(p);});
      if (modules.includes("recipes")) {
        await page.goto("/#recipes"); await expect(page.getByRole("tab",{name:"Recipe book",exact:true})).toBeVisible();
        await page.getByRole("tab",{name:"Week plan",exact:true}).click();
        await expect(page.getByRole("heading",{name:"Plan meals for your household"})).toBeVisible();
        await expect(page.getByRole("heading",{name:"Household procurement run"})).toHaveCount(modules.includes("planning") ? 1 : 0);
        await expect(page.getByRole("heading",{name:"Ingredient stock links"})).toHaveCount(modules.includes("pantry") ? 1 : 0);
      } else {
        await page.goto("/#planning"); await expect(page.locator('[data-module="planning"]')).toBeVisible();
        await expect(page.getByRole("tab",{name:"Recipe book",exact:true})).toHaveCount(0);
      }
      expect(calls.some(p=>p.endsWith("/preview")||p.endsWith("/confirm"))).toBe(false);
      if (!modules.includes("planning")) expect(calls.some(p=>/^\/api\/(shopping-|planning\/)/.test(p))).toBe(false);
      if (!modules.includes("pantry")) expect(calls.some(p=>/^\/api\/(items|zones|overview|pantry-standard-items|recipes\/pantry-stock)/.test(p))).toBe(false);
      if (!modules.includes("recipes")) expect(calls.some(p=>p.startsWith("/api/recipes"))).toBe(false);
      expect((await api(page.request,"/api/recipes/pantry-stock?scheduled_on=2026-11-09")).status()).toBe(modules.includes("recipes")&&modules.includes("pantry") ? 200 : 404);
      expect((await api(page.request,"/api/shopping-lists")).status()).toBe(modules.includes("planning") ? 200 : 404);
    } finally { await h.close(); }
  });
}

test("real meals, stable stock identity and explicit shopping confirmation persist across reload", async ({page,browser},info) => {
  const h = await household(browser,page,["pantry","planning","recipes"],"Real procurement");
  try {
    const ingredient = (await (await api(page.request,"/api/recipes/ingredients","POST",{name:"Rice",unit:"g"})).json()).ingredient;
    const recipe = (await (await api(page.request,"/api/recipes","POST",{title:"Real rice meal",base_servings:"1",ingredients:[{ingredient_id:ingredient.id,quantity:"100",unit:"g"}]})).json()).recipe;
    const standard = (await (await api(page.request,"/api/pantry-standard-items","POST",{name:"Explicit stock rice",unit:"g",category:"Pantry"})).json()).item;
    expect((await api(page.request,"/api/zones","POST",{name:"Shelf"})).status()).toBe(201);
    expect((await api(page.request,"/api/items","POST",{standard_item_id:standard.id,storage_zone:"Shelf",quantity:25,minimum_quantity:0})).status()).toBe(201);
    expect((await api(page.request,`/api/planning/ingredients/${ingredient.id}/pantry-link`,"PUT",{expected_revision:1,standard_item_id:standard.id,reference_id:standard.referenceId})).status()).toBe(200);
    const list = (await (await api(page.request,"/api/shopping-lists","POST",{name:"Real weekly target"})).json()).list;
    await page.goto("/#recipes"); await page.getByRole("tab",{name:"Week plan",exact:true}).click();
    await page.getByRole("button",{name:"Plan a meal",exact:true}).click();
    let editor = page.getByRole("dialog"); await editor.getByRole("combobox",{name:"Recipe",exact:true}).selectOption(recipe.id);
    await editor.getByRole("button",{name:"Save meal",exact:true}).click(); await expect(editor).toHaveCount(0);
    await page.getByRole("button",{name:"Start procurement run"}).click(); editor=page.getByRole("dialog");
    await editor.getByRole("combobox",{name:"Target shopping list"}).selectOption(String(list.id));
    await editor.getByRole("button",{name:"Save procurement run"}).click(); await expect(page.getByText("Active run",{exact:true})).toBeVisible();
    expect((await shoppingList(page.request,list.id)).items).toEqual([]);
    await page.getByRole("button",{name:"Preview shopping needs"}).click(); editor=page.getByRole("dialog");
    await expect(editor.getByText("Target shopping list: Real weekly target",{exact:true})).toBeVisible();
    await expect(editor.getByRole("button",{name:"Confirm shopping update"})).toBeEnabled();
    expect((await shoppingList(page.request,list.id)).items).toEqual([]);
    await info.attach("real-three-owner-review",{body:await page.screenshot(),contentType:"image/png"});
    const confirming=page.waitForResponse(response=>response.url().endsWith("/confirm") && response.request().method() === "POST");
    await editor.getByRole("button",{name:"Confirm shopping update"}).click();
    const confirmed=await confirming; expect(confirmed.status()).toBe(200);
    const confirmation=(await confirmed.json()).confirmation;
    await expect(editor.getByText("Shopping list updated",{exact:true})).toBeVisible();
    const items=(await shoppingList(page.request,list.id)).items;
    expect(items).toHaveLength(1); expect(items[0]).toMatchObject({amount:"75",unit:"g",source:"recipe_run"});
    await writeFile(path.join(process.env.MONURA_E2E_ARTIFACTS!,`restore-expected-${info.project.name}.json`),JSON.stringify({household:h.detail,recipe,ingredientId:ingredient.id,standard,items,confirmation,payload:confirmed.request().postDataJSON()}),{mode:0o600});
    await page.keyboard.press("Escape"); await page.goto("/#planning"); await expect(page.getByText(/From meal planning/)).toBeVisible();
    await page.reload(); await expect(page.getByText(/From meal planning/)).toBeVisible();
  } finally { await h.close(); }
});
